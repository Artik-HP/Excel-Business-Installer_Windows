<#
.SYNOPSIS
  Проверяет целостность пакета уровня Б: SHA-256 каждого файла по SHA256SUMS.txt, лишние файлы, метки «из Интернета»,
  работу встроенного Node.js. Ничего не устанавливает и не меняет.

.EXAMPLE
  .\kit\00-Check-Package.ps1
#>
. (Join-Path $PSScriptRoot 'common.ps1')
$sums = Read-Sums
$bad = 0
Write-Host "Пакет: $SF"
Write-Host ("Система: {0}, пользователь {1}, свободно на системном диске {2:N1} ГБ" -f (Get-CimInstance Win32_OperatingSystem).Caption, $env:USERNAME, ((Get-PSDrive -Name $env:SystemDrive.TrimEnd(':')).Free / 1GB))
if ($SF.Length -gt 14) { Write-Host 'ВНИМАНИЕ: путь пакета длиннее ожидаемого (C:\sf5). Длинные пути ломают часть проверок (MAX_PATH 260); перенесите папку в C:\sf5.' }
Write-Host ''
foreach ($rel in ($sums.Keys | Sort-Object)) {
  $path = Join-Path $SF $rel
  if (-not (Test-Path -LiteralPath $path)) { Write-Host "ОТСУТСТВУЕТ  $rel"; $bad++; continue }
  $actual = Get-Sha $path
  if ($actual -ne $sums[$rel]) {
    Write-Host "НЕ СОВПАЛ    $rel"
    Write-Host "   ожидался $($sums[$rel])"
    Write-Host "   получен  $actual"
    $bad++
  } else { Write-Host ('ОК           {0}  {1}' -f $actual.Substring(0, 12), $rel) }
}

$known = @($sums.Keys) + 'SHA256SUMS.txt'
$resultsPrefix = 'results\'
$extra = @(Get-ChildItem -LiteralPath $SF -Recurse -File -Force | ForEach-Object { $_.FullName.Substring($SF.Length + 1) } |
  Where-Object { ($known -notcontains $_) -and -not $_.StartsWith($resultsPrefix) -and -not ($_ -like 'sf5-results-*.zip') })
Write-Host ''
if ($extra.Count) { Write-Host "ЛИШНИЕ файлы (их нет в SHA256SUMS.txt): $($extra -join ', ')"; $bad++ } else { Write-Host 'Лишних файлов нет.' }

$motw = @($sums.Keys | Where-Object { Get-Item -LiteralPath (Join-Path $SF $_) -Stream Zone.Identifier -ErrorAction SilentlyContinue })
if ($motw.Count) {
  Write-Host "У $($motw.Count) файлов есть метка «из Интернета» (Mark of the Web): SmartScreen может блокировать EXE."
  Write-Host '   Это не ошибка пакета. Снять метку (решение за вами): Get-ChildItem -Recurse C:\sf5 | Unblock-File'
} else { Write-Host 'Меток «из Интернета» нет.' }

Write-Host ''
try {
  $nodeVersion = (& $SFNode --version)
  $sqlite = (& $SFNode -e "const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(':memory:'); console.log(d.prepare('select sqlite_version() v').get().v)")
  Write-Host "Встроенный Node.js $nodeVersion, SQLite $sqlite — работает."
} catch {
  Write-Host "ОШИБКА: встроенный Node.js не запускается: $($_.Exception.Message)"
  $bad++
}
Write-Host ''
if ($bad) { Write-Host "ИТОГ: ОШИБКА ($bad). Пакет не использовать, скопировать заново."; exit 1 }
Write-Host "ИТОГ: ОК — файлов проверено $($sums.Count), расхождений нет."
