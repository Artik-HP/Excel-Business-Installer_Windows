<#
.SYNOPSIS
  Запускает verify-release.ps1 на одноразовом раннере GitHub с пределом времени и записью места остановки.

.DESCRIPTION
  2 января 2027 пробная установка дважды зависла на раннере. Предел шага (timeout-minutes) не сработал: раннер
  не смог снять зависший шаг, через 75 минут GitHub оборвал всё задание, и журнал пропал вместе с ним.

  Поэтому приёмка идёт отдельным процессом, её вывод пишется в файлы, а этот скрипт только следит:
  - каждые две секунды переносит новые строки в журнал шага, так что последняя строка показывает место остановки;
  - по истечении времени записывает процессы, окна и снимок экрана, снимает зависшее и сам завершает шаг кодом 1.
  Ни одно действие после остановки не ждёт дольше своего предела, поэтому следующий шаг успевает сохранить папку
  -ShotDir (артефакт diagnostics).

  Завершает процессы по имени программы, поэтому работает только в GitHub Actions. На своём компьютере запускайте
  verify-release.ps1 напрямую.
#>
param(
  [Parameter(Mandatory = $true)][string]$BuildDir,
  [Parameter(Mandatory = $true)][string]$Msi,
  [Parameter(Mandatory = $true)][string]$ShotDir,
  [int]$TimeoutSec = 480,
  [string]$Script = (Join-Path $PSScriptRoot 'verify-release.ps1')
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Этот скрипт только для раннера GitHub Actions. Запустите scripts\verify-release.ps1.' }

New-Item -ItemType Directory -Force $ShotDir | Out-Null
$ShotDir = (Resolve-Path -LiteralPath $ShotDir).Path
$outFile = Join-Path $ShotDir 'verify-release.log'
$errFile = Join-Path $ShotDir 'verify-release.err.log'
$stuckFile = Join-Path $ShotDir 'stuck.txt'

# Читает строки, появившиеся после прошлого чтения; файл в это время открыт на запись другим процессом.
$script:position = 0L
function Show-NewOutput {
  if (-not (Test-Path -LiteralPath $outFile)) { return }
  $stream = [IO.File]::Open($outFile, 'Open', 'Read', 'ReadWrite')
  try {
    [void]$stream.Seek($script:position, 'Begin')
    $buffer = New-Object byte[] ($stream.Length - $script:position)
    $read = $stream.Read($buffer, 0, $buffer.Length)
  } finally { $stream.Dispose() }
  # Незаконченную строку оставить до следующего раза: иначе кириллица может разорваться посередине буквы.
  $end = [Array]::LastIndexOf($buffer, [byte]10, [Math]::Max($read - 1, 0)) + 1
  if ($read -eq 0 -or $end -eq 0) { return }
  $script:position += $end
  Write-Host ([Text.Encoding]::UTF8.GetString($buffer, 0, $end).TrimEnd())
}

# Выполняет сбор сведений в отдельном процессе не дольше $Seconds: зависшая программа может подвесить и сам опрос.
function Invoke-Bounded([string]$Name, [int]$Seconds, [string]$Code) {
  try {
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes("[Console]::OutputEncoding = [Text.UTF8Encoding]::new(`$false)`n$Code"))
    $part = Join-Path $ShotDir "stuck-$Name.txt"
    $p = Start-Process pwsh -ArgumentList '-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', $encoded -PassThru -RedirectStandardOutput $part -RedirectStandardError "$part.err"
    if (-not $p.WaitForExit($Seconds * 1000)) { try { $p.Kill() } catch { }; Write-Host "[$Name] не ответил за $Seconds с" }
  } catch { Write-Host "[$Name] $($_.Exception.Message)" }
}

$command = "[Console]::OutputEncoding = [Text.UTF8Encoding]::new(`$false); & '$($Script -replace "'", "''")' -BuildDir '$($BuildDir -replace "'", "''")' -Msi '$($Msi -replace "'", "''")' -ShotDir '$($ShotDir -replace "'", "''")'; exit `$LASTEXITCODE"
$arguments = '-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
$verify = Start-Process pwsh -ArgumentList $arguments -PassThru -RedirectStandardOutput $outFile -RedirectStandardError $errFile
$null = $verify.Handle   # без этого ExitCode у процесса из Start-Process остаётся пустым

$deadline = (Get-Date).AddSeconds($TimeoutSec)
while (-not $verify.WaitForExit(2000)) {
  Show-NewOutput
  if ((Get-Date) -lt $deadline) { continue }

  $last = @(Get-Content -LiteralPath $outFile -Encoding utf8 -ErrorAction SilentlyContinue | Where-Object { $_ }) | Select-Object -Last 1
  Write-Host ''
  Write-Host "::error::Пробная установка зависла: за $TimeoutSec с не закончилась. Последняя строка: $last"
  Set-Content -LiteralPath $stuckFile -Encoding utf8 -Value "Предел: $TimeoutSec с. Последняя строка: $last"

  Invoke-Bounded 'processes' 40 @'
Get-CimInstance Win32_Process -OperationTimeoutSec 30 | Where-Object { $_.Name -match 'StoreFlow|Un_|msiexec|node|pwsh|powershell|schtasks|WerFault|rundll|MsMpEng|smartscreen|consent' } |
  Sort-Object CreationDate | ForEach-Object { '{0:HH:mm:ss} pid={1} родитель={2} {3} | {4}' -f $_.CreationDate, $_.ProcessId, $_.ParentProcessId, $_.Name, $_.CommandLine }
'@
  Invoke-Bounded 'windows' 20 @'
Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { 'pid={0} {1} отвечает={2} окно: {3}' -f $_.Id, $_.Name, $_.Responding, $_.MainWindowTitle }
'@
  Invoke-Bounded 'screen' 20 @"
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
`$area = [System.Windows.Forms.SystemInformation]::VirtualScreen
`$bitmap = New-Object System.Drawing.Bitmap `$area.Width, `$area.Height
[System.Drawing.Graphics]::FromImage(`$bitmap).CopyFromScreen(`$area.Location, [System.Drawing.Point]::Empty, `$area.Size)
`$bitmap.Save('$((Join-Path $ShotDir 'stuck-screen.png') -replace "'", "''")')
"@
  foreach ($part in 'processes', 'windows') {
    Write-Host "== $part"
    Get-Content -LiteralPath (Join-Path $ShotDir "stuck-$part.txt") -Encoding utf8 -ErrorAction SilentlyContinue | Write-Host
  }

  # Снять зависшее, не дожидаясь: процесс, застрявший в ядре, не завершится, но шаг всё равно закончится.
  foreach ($target in @('/PID', "$($verify.Id)", '/T'), @('/IM', 'StoreFlow*'), @('/IM', 'Un_*'), @('/IM', 'msiexec.exe')) {
    try { [void](Start-Process taskkill -ArgumentList (@('/F') + $target) -PassThru -WindowStyle Hidden).WaitForExit(10000) } catch { }
  }
  [Console]::Out.Flush()
  [Environment]::Exit(1)
}

$verify.WaitForExit()
Show-NewOutput
Get-Content -LiteralPath $errFile -Encoding utf8 -ErrorAction SilentlyContinue | Write-Host
exit $verify.ExitCode
