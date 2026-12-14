<#
.SYNOPSIS
  Приёмка собранных установщиков StoreFlow на этом компьютере одним запуском.

.DESCRIPTION
  Проходит настоящий мастер (флажок «Создать ярлык на рабочем столе» включён и выключен), проверяет
  ярлыки, запись в реестре «Установка и удаление» (версия, издатель) и свойства EXE, делает дымовой
  запуск установленной программы, удаляет её через мастер удаления с ответом «Нет» на вопрос о данных,
  проверяет тихое удаление, обновление поверх старой версии (если указан -Baseline), запуск Portable и
  необязательный MSI. В конце печатает таблицу ОК/ОШИБКА и возвращает код 1, если что-то не прошло.

  Безопасность:
  - Работает только на компьютере, где программа НЕ установлена: чужую установку не удаляет.
  - Установленное приложение запускается только в режиме --smoke с временной базой; рабочая база
    %APPDATA%\storeflow-desktop\storeflow.sqlite только читается (хеш до и после должен совпасть).
  - Ответ «Да» на вопрос об удалении данных не используется никогда.
  - Файлы запускайте из каталога на системном диске (например, в %LOCALAPPDATA%\Temp), а не из папки
    проекта: Windows 11 с «Управлением приложениями» (Smart App Control) может блокировать там
    неподписанные EXE.

.EXAMPLE
  .\scripts\verify-release.ps1 -BuildDir "$env:LOCALAPPDATA\Temp\storeflow-final-build" `
    -Msi "$env:LOCALAPPDATA\Temp\storeflow-msi-build\StoreFlow Business Manager 0.2.0.msi" `
    -Baseline "$env:LOCALAPPDATA\Temp\storeflow-baseline\StoreFlow-Setup-0.1.0.exe"
#>
param(
  [Parameter(Mandatory = $true)][string]$BuildDir,
  [string]$Msi = '',
  [string]$Baseline = '',
  [string]$Version = '',
  [string]$ShotDir = ''
)
$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($Version)) {
  $Version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\package.json') -Raw | ConvertFrom-Json).version
}
$gui = Join-Path $PSScriptRoot 'installer-gui-test.ps1'
$smoke = Join-Path $PSScriptRoot 'smoke.mjs'
$setup = Join-Path $BuildDir "StoreFlow-Setup-$Version.exe"
$portable = Join-Path $BuildDir "StoreFlow-Portable-$Version.exe"
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
$dir = Join-Path $programs 'StoreFlow Business Manager'
$exe = Join-Path $dir 'StoreFlow Business Manager.exe'
$uninstaller = Join-Path $dir 'Uninstall StoreFlow Business Manager.exe'
$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'StoreFlow Business Manager.lnk'
$startRoot = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$startLnk = Join-Path $startRoot 'StoreFlow Business Manager.lnk'
$dataDir = Join-Path $env:APPDATA 'storeflow-desktop'
$realDb = Join-Path $dataDir 'storeflow.sqlite'
$results = New-Object System.Collections.Generic.List[object]

function Check([string]$Name, [bool]$Ok, [string]$Detail = '') {
  $mark = if ($Ok) { 'ОК    ' } else { 'ОШИБКА' }
  $results.Add([pscustomobject]@{ Проверка = $Name; Итог = $mark.Trim(); Подробности = $Detail })
  Write-Host ('{0}  {1}  {2}' -f $mark, $Name, $Detail)
}
function Step([string]$Name, [scriptblock]$Body) {
  Write-Host ''
  Write-Host "== $Name"
  try { & $Body } catch { Check "${Name}: сбой выполнения" $false $_.Exception.Message }
}
function FileHashOrNone([string]$Path) { if (Test-Path $Path) { (Get-FileHash $Path -Algorithm SHA256).Hash } else { '(нет файла)' } }
function ShortcutTarget([string]$Path) { if (Test-Path $Path) { (New-Object -ComObject WScript.Shell).CreateShortcut($Path).TargetPath } else { $null } }
function UninstallEntry {
  $hives = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  Get-ItemProperty $hives -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'StoreFlow*' } | Select-Object -First 1
}
function WaitGone([string]$Path) { for ($i = 0; $i -lt 120 -and (Test-Path $Path); $i++) { Start-Sleep -Milliseconds 500 } }
function WaitHere([string]$Path) { for ($i = 0; $i -lt 120 -and -not (Test-Path $Path); $i++) { Start-Sleep -Milliseconds 500 } }
function SmokeOk([string]$Path) {
  $text = & node $smoke $Path 2>&1 | Out-String
  return ($LASTEXITCODE -eq 0 -and $text -match '"ok":\s*true')
}
function Wizard([hashtable]$Arguments) {
  $text = & $gui @Arguments 2>&1 | Out-String
  $json = [regex]::Match($text, '(?s)\{.*\}').Value
  if (-not $json) { throw "Скрипт мастера не вернул результат: $text" }
  return ($json | ConvertFrom-Json)
}
function ShotArg([string]$Name) { if ($ShotDir) { @{ Screenshot = (Join-Path $ShotDir $Name) } } else { @{} } }
function AllStoreFlowLinks {
  @($desktopLnk) + @(Get-ChildItem $startRoot -Recurse -Filter 'StoreFlow*.lnk' -ErrorAction SilentlyContinue | ForEach-Object FullName) | Where-Object { Test-Path $_ }
}
# Если папка осталась после удаления, показать, что в ней лежит и какие процессы запущены из неё: без этого красный запуск нечем разбирать.
function Show-Leftovers([string]$Name, [string]$Folder) {
  if (-not (Test-Path $Folder)) { return }
  Write-Host "[$Name] папка осталась: $Folder"
  Get-ChildItem -LiteralPath $Folder -Recurse -Force -ErrorAction SilentlyContinue | Select-Object -First 40 |
    ForEach-Object { Write-Host ("  {0}  {1}" -f $_.FullName, $_.Length) }
  $running = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($Folder, [StringComparison]::OrdinalIgnoreCase) })
  if ($running.Count) { $running | ForEach-Object { Write-Host ("  процесс из папки: {0} {1} {2}" -f $_.Id, $_.Name, $_.Path) } }
  else { Write-Host '  процессов из этой папки нет' }
}
function Clean([string]$Name) {
  Show-Leftovers $Name $dir
  Check "${Name}: папка программы удалена" (-not (Test-Path $dir))
  Check "${Name}: ярлыков не осталось" (@(AllStoreFlowLinks).Count -eq 0)
  Check "${Name}: запись в «Установка и удаление» удалена" ($null -eq (UninstallEntry))
}

# --- предварительные условия ---------------------------------------------------------------
if (-not (Test-Path $setup)) { throw "Нет установщика: $setup" }
if (-not (Test-Path $portable)) { throw "Нет Portable: $portable" }
if ((Test-Path $dir) -or (UninstallEntry)) {
  throw 'StoreFlow уже установлена на этом компьютере. Скрипт не удаляет чужую установку: удалите программу вручную или запустите проверку на чистой машине.'
}
if ($ShotDir) { New-Item -ItemType Directory -Force $ShotDir | Out-Null }
$dbBefore = FileHashOrNone $realDb
$dataExisted = Test-Path $dataDir
Write-Host "Рабочая база: $realDb"
Write-Host "Хеш до проверки: $dbBefore"

# --- 1. мастер, флажок включён -----------------------------------------------------------------
Step 'Установка через мастер, флажок ярлыка включён' {
  $args1 = @{ Setup = $setup; Desktop = 'on' } + (ShotArg 'wizard-on.png')
  $r = Wizard $args1
  Check 'мастер завершился успешно' ($r.exitCode -eq 0) "код $($r.exitCode)"
  Check 'страница «Ярлыки» показана' ([bool]$r.sawShortcutPage)
  Check 'флажок по умолчанию включён' ([bool]$r.shortcutDefaultChecked)
  Check 'флажок остался включённым' ([bool]$r.shortcutFinalChecked)
  Check 'установленный EXE существует' (Test-Path $exe)
  Check 'ярлык рабочего стола создан и ведёт на установленный EXE' ((ShortcutTarget $desktopLnk) -eq $exe)
  Check 'ярлык «Пуск» создан и ведёт на установленный EXE' ((ShortcutTarget $startLnk) -eq $exe)
  $info = (Get-Item $exe).VersionInfo
  Check 'версия EXE' ($info.FileVersion -like "$Version*") $info.FileVersion
  Check 'в свойствах EXE указан издатель' (-not [string]::IsNullOrWhiteSpace($info.CompanyName)) $info.CompanyName
  $entry = UninstallEntry
  Check 'запись «Установка и удаление»: версия' ($entry -and $entry.DisplayVersion -eq $Version) $entry.DisplayVersion
  Check 'запись «Установка и удаление»: издатель' ($entry -and -not [string]::IsNullOrWhiteSpace($entry.Publisher)) $entry.Publisher
  $unpacked = Join-Path $BuildDir 'win-unpacked\StoreFlow Business Manager.exe'
  if (Test-Path $unpacked) {
    Check 'установленный EXE совпадает с собранным (SHA-256)' ((FileHashOrNone $exe) -eq (FileHashOrNone $unpacked))
    $asarBuilt = Join-Path $BuildDir 'win-unpacked\resources\app.asar'
    $asarInstalled = Join-Path $dir 'resources\app.asar'
    Check 'установленный app.asar (код программы) совпадает с собранным (SHA-256)' ((FileHashOrNone $asarInstalled) -eq (FileHashOrNone $asarBuilt))
  }
}

# --- 2. дымовой запуск установленной программы ---------------------------------------------------
Step 'Дымовой запуск установленной программы (временная база)' {
  Check 'smoke: окно открылось, сделан снимок, процесс завершился' (SmokeOk $exe)
}

# --- 3. мастер удаления, ответ «Нет» на вопрос о данных -------------------------------------------
Step 'Удаление через мастер, на вопрос о данных ответ «Нет»' {
  $r = Wizard @{ Uninstaller = $uninstaller; DeleteData = 'no' }
  Check 'мастер удаления задал вопрос о данных' ([bool]$r.sawDataPrompt)
  WaitGone $dir
  Clean 'после удаления'
  Check 'данные пользователя сохранены' ((-not $dataExisted) -or (Test-Path $dataDir))
}

# --- 4. мастер, флажок выключен ------------------------------------------------------------------
Step 'Установка через мастер, флажок ярлыка выключен' {
  $args4 = @{ Setup = $setup; Desktop = 'off' } + (ShotArg 'wizard-off.png')
  $r = Wizard $args4
  Check 'флажок по умолчанию включён' ([bool]$r.shortcutDefaultChecked)
  Check 'флажок снят' (-not [bool]$r.shortcutFinalChecked)
  Check 'ярлыка рабочего стола нет' (-not (Test-Path $desktopLnk))
  Check 'ярлык «Пуск» есть и ведёт на установленный EXE' ((ShortcutTarget $startLnk) -eq $exe)
}

# --- 5. тихое удаление ---------------------------------------------------------------------------
Step 'Тихое удаление (/S)' {
  Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait
  WaitGone $dir
  Clean 'после тихого удаления'
  Check 'данные пользователя сохранены' ((-not $dataExisted) -or (Test-Path $dataDir))
}

# --- 6. обновление поверх старой версии ---------------------------------------------------------
if ($Baseline) {
  Step "Обновление поверх старой версии ($([IO.Path]::GetFileName($Baseline)))" {
    Start-Process -FilePath $Baseline -ArgumentList '/S', '/currentuser' -Wait
    WaitHere $exe
    $old = (Get-Item $exe).VersionInfo.FileVersion
    Check 'старая версия установлена' ($old -notlike "$Version*") $old
    $r = Wizard @{ Setup = $setup; Desktop = 'on' }
    Check 'мастер нового установщика завершился успешно' ($r.exitCode -eq 0)
    $new = (Get-Item $exe).VersionInfo.FileVersion
    Check 'версия обновлена' ($new -like "$Version*") "$old -> $new"
    Check 'ярлык рабочего стола ведёт на установленный EXE' ((ShortcutTarget $desktopLnk) -eq $exe)
    Check 'ярлык «Пуск» ведёт на установленный EXE' ((ShortcutTarget $startLnk) -eq $exe)
    $entry = UninstallEntry
    Check 'в «Установка и удаление» одна запись новой версии' ($entry -and $entry.DisplayVersion -eq $Version) $entry.DisplayVersion
    Check 'smoke после обновления' (SmokeOk $exe)
    Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait
    WaitGone $dir
    Clean 'после обновления и удаления'
  }
}

# --- 7. Portable ---------------------------------------------------------------------------------
Step 'Portable: запуск без установки (временная база)' {
  Check 'smoke Portable' (SmokeOk $portable)
  Check 'Portable ничего не установил' (-not (Test-Path $dir))
}

# --- 8. MSI (необязательно) ----------------------------------------------------------------------
if ($Msi) {
  Step 'MSI: тихая установка, запуск, тихое удаление' {
    $logDirectory = if ($ShotDir) { $ShotDir } else { $env:TEMP }
    $log = Join-Path $logDirectory 'storeflow-msi-verify.log'
    $p = Start-Process msiexec -ArgumentList '/i', "`"$Msi`"", '/qn', '/norestart', '/l*v', "`"$log`"" -Wait -PassThru
    Check 'msiexec /i завершился успешно' (@(0, 3010) -contains $p.ExitCode) "код $($p.ExitCode)"
    $found = Get-ChildItem $programs -Recurse -Filter 'StoreFlow Business Manager.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    Check 'EXE установлен' ($null -ne $found) $(if ($found) { $found.DirectoryName })
    if ($found) {
      $info = $found.VersionInfo
      Check 'версия EXE' ($info.FileVersion -like "$Version*") $info.FileVersion
      Check 'smoke после установки MSI' (SmokeOk $found.FullName)
    }
    Check 'ярлык рабочего стола MSI создан (в MSI нет флажка выбора)' ($null -ne (Get-ChildItem ([Environment]::GetFolderPath('Desktop')) -Filter 'StoreFlow*.lnk' -ErrorAction SilentlyContinue))
    Check 'ярлык «Пуск» MSI создан' (@(Get-ChildItem $startRoot -Recurse -Filter 'StoreFlow*.lnk' -ErrorAction SilentlyContinue).Count -gt 0)
    $entry = UninstallEntry
    Check 'запись в «Установка и удаление»' ($null -ne $entry) $(if ($entry) { "$($entry.DisplayName); издатель: $($entry.Publisher)" })
    $p = Start-Process msiexec -ArgumentList '/x', "`"$Msi`"", '/qn', '/norestart' -Wait -PassThru
    Check 'msiexec /x завершился успешно' (@(0, 3010) -contains $p.ExitCode) "код $($p.ExitCode)"
    if ($found) { Show-Leftovers 'MSI' $found.DirectoryName }
    $left = if ($found) { Test-Path $found.DirectoryName } else { $false }
    Check 'папка программы удалена' (-not $left)
    Check 'ярлыков не осталось' (@(Get-ChildItem ([Environment]::GetFolderPath('Desktop')) -Filter 'StoreFlow*.lnk' -ErrorAction SilentlyContinue).Count -eq 0 -and @(Get-ChildItem $startRoot -Recurse -Filter 'StoreFlow*.lnk' -ErrorAction SilentlyContinue).Count -eq 0)
    Check 'запись «Установка и удаление» удалена' ($null -eq (UninstallEntry))
    Check 'данные пользователя сохранены' ((-not $dataExisted) -or (Test-Path $dataDir))
  }
}

# --- итог ----------------------------------------------------------------------------------------
Write-Host ''
$dbAfter = FileHashOrNone $realDb
Check 'рабочая база не изменилась (SHA-256)' ($dbBefore -eq $dbAfter) $dbAfter
Check 'в конце программа не установлена' ((-not (Test-Path $dir)) -and ($null -eq (UninstallEntry)))
$failed = @($results | Where-Object { $_.Итог -ne 'ОК' })
Write-Host ''
Write-Host ("Проверок: {0}, ошибок: {1}" -f $results.Count, $failed.Count)
if ($failed.Count) { $failed | Format-Table -AutoSize | Out-String | Write-Host; exit 1 }
exit 0
