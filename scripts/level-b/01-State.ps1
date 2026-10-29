<#
.SYNOPSIS
  Снимок состояния компьютера вокруг StoreFlow: записи «Установка и удаление», каталоги программы, EXE и app.asar
  (версия и SHA-256 с опознаванием известных сборок из expected.json), ярлыки, задания планировщика, автозапуск, процессы, каталог данных.
  Только читает; результат — results\state-<метка>.json и краткая сводка на экране.

.EXAMPLE
  .\kit\01-State.ps1 -Label 00-clean
  .\kit\01-State.ps1 -Label I4-after-upgrade
#>
param([Parameter(Mandatory = $true)][string]$Label)
. (Join-Path $PSScriptRoot 'common.ps1')
Test-Label $Label

$expected = $null
$expectedFile = Join-Path $PSScriptRoot 'expected.json'
if (Test-Path -LiteralPath $expectedFile) { $expected = Get-Content -LiteralPath $expectedFile -Raw -Encoding UTF8 | ConvertFrom-Json }
function Find-Known([string]$Kind, [string]$Sha) {
  if (-not $expected) { return $null }
  foreach ($v in $expected.versions.PSObject.Properties) { if ($v.Value.$Kind -and $v.Value.$Kind -eq $Sha) { return $v.Name } }
  return $null
}
function Try-Sha([string]$Path) { try { Get-Sha $Path } catch { 'недоступен: ' + $_.Exception.Message } }

# --- система -------------------------------------------------------------------------------------
$os = Get-CimInstance Win32_OperatingSystem
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$sac = $null
try { $sac = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -Name VerifiedAndReputablePolicyState -ErrorAction Stop).VerifiedAndReputablePolicyState } catch { $sac = $null }
$system = [ordered]@{
  computer = $env:COMPUTERNAME; user = $env:USERNAME
  isAdmin = ([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  os = $os.Caption; osVersion = $os.Version; osBuild = $os.BuildNumber
  smartAppControl = switch ($sac) { 0 { 'выключено' } 1 { 'включено' } 2 { 'оценка' } default { 'не определено' } }
  systemDriveFreeGB = [math]::Round((Get-PSDrive -Name $env:SystemDrive.TrimEnd(':')).Free / 1GB, 1)
}

# --- «Установка и удаление» ------------------------------------------------------------------------
$hives = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
$entries = @(Get-ItemProperty $hives -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'StoreFlow*' } | ForEach-Object {
    [ordered]@{ key = ($_.PSPath -replace '^.*::', ''); name = $_.DisplayName; version = $_.DisplayVersion; publisher = $_.Publisher
      installLocation = $_.InstallLocation; uninstallString = $_.UninstallString; quietUninstallString = $_.QuietUninstallString }
  })

# --- каталоги программы ----------------------------------------------------------------------------
$parents = @($SFPrograms, $env:ProgramFiles, ${env:ProgramFiles(x86)}) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
$programDirs = @(foreach ($parent in $parents) {
    foreach ($dir in @(Get-ChildItem -LiteralPath $parent -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'StoreFlow*' })) {
      $exes = @(Get-ChildItem -LiteralPath $dir.FullName -File -Filter '*.exe' -ErrorAction SilentlyContinue | ForEach-Object {
          $sha = Try-Sha $_.FullName
          [ordered]@{ name = $_.Name; bytes = $_.Length; fileVersion = $_.VersionInfo.FileVersion; productVersion = $_.VersionInfo.ProductVersion
            company = $_.VersionInfo.CompanyName; sha256 = $sha; knownExeOf = (Find-Known 'exe' $sha) }
        })
      $asarPath = Join-Path $dir.FullName 'resources\app.asar'
      $asar = $null
      if (Test-Path -LiteralPath $asarPath) { $sha = Try-Sha $asarPath; $asar = [ordered]@{ bytes = (Get-Item -LiteralPath $asarPath).Length; sha256 = $sha; knownAsarOf = (Find-Known 'asar' $sha) } }
      [ordered]@{ path = $dir.FullName; files = @(Get-ChildItem -LiteralPath $dir.FullName -Recurse -File -ErrorAction SilentlyContinue).Count; exes = $exes; asar = $asar }
    }
  })

# --- ярлыки, планировщик, автозапуск, процессы -----------------------------------------------------
$shell = New-Object -ComObject WScript.Shell
$linkRoots = @(
  @{ where = 'Рабочий стол'; path = [Environment]::GetFolderPath('Desktop'); recurse = $false },
  @{ where = 'Рабочий стол (общий)'; path = [Environment]::GetFolderPath('CommonDesktopDirectory'); recurse = $false },
  @{ where = 'Пуск'; path = (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'); recurse = $true },
  @{ where = 'Пуск (общий)'; path = (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs'); recurse = $true })
$shortcuts = @(foreach ($r in $linkRoots) {
    if ($r.path -and (Test-Path -LiteralPath $r.path)) {
      foreach ($lnk in @(Get-ChildItem -LiteralPath $r.path -Filter 'StoreFlow*.lnk' -Recurse:$r.recurse -File -ErrorAction SilentlyContinue)) {
        $target = $shell.CreateShortcut($lnk.FullName).TargetPath
        [ordered]@{ where = $r.where; path = $lnk.FullName; target = $target; targetExists = [bool]($target -and (Test-Path -LiteralPath $target)) }
      }
    }
  })
$tasks = @()
try {
  $tasks = @(Get-ScheduledTask -ErrorAction Stop | Where-Object { $_.TaskName -like '*StoreFlow*' -or @($_.Actions | Where-Object { $_.Execute -like '*storeflow*' }).Count } |
      ForEach-Object { [ordered]@{ name = $_.TaskName; path = $_.TaskPath; state = [string]$_.State; actions = @($_.Actions | ForEach-Object { $_.Execute }) } })
} catch { $tasks = @([ordered]@{ error = $_.Exception.Message }) }
$runKey = @()
try {
  $run = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -ErrorAction Stop
  $runKey = @($run.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' -and ([string]$_.Value) -like '*storeflow*' } | ForEach-Object { [ordered]@{ name = $_.Name; value = [string]$_.Value } })
} catch { $runKey = @() }
$processes = @(Get-StoreFlowProcesses | ForEach-Object { [ordered]@{ name = $_.ProcessName; id = $_.Id; path = $(try { $_.Path } catch { $null }) } })

# --- каталог данных ----------------------------------------------------------------------------------
$profiles = @(foreach ($dir in @(Get-ChildItem -LiteralPath $env:APPDATA -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'storeflow*' })) {
    $db = Join-Path $dir.FullName 'storeflow.sqlite'
    $backupsDir = Join-Path $dir.FullName 'backups'
    [ordered]@{
      path = $dir.FullName
      topLevel = @(Get-ChildItem -LiteralPath $dir.FullName -Force -ErrorAction SilentlyContinue | ForEach-Object { [ordered]@{ name = $_.Name; dir = $_.PSIsContainer; bytes = $(if ($_.PSIsContainer) { $null } else { $_.Length }); modified = $_.LastWriteTime.ToString('s') } })
      database = $(if (Test-Path -LiteralPath $db) { [ordered]@{ bytes = (Get-Item -LiteralPath $db).Length; modified = (Get-Item -LiteralPath $db).LastWriteTime.ToString('s'); sha256 = (Try-Sha $db) } } else { $null })
      jsonFiles = @(Get-ChildItem -LiteralPath $dir.FullName -File -Filter '*.json' -ErrorAction SilentlyContinue | ForEach-Object { [ordered]@{ name = $_.Name; bytes = $_.Length; sha256 = (Try-Sha $_.FullName) } })
      backups = @($(if (Test-Path -LiteralPath $backupsDir) { Get-ChildItem -LiteralPath $backupsDir -File -ErrorAction SilentlyContinue | Sort-Object Name | ForEach-Object { [ordered]@{ name = $_.Name; bytes = $_.Length } } }))
    }
  })

$state = [ordered]@{ label = $Label; takenAt = (Get-Date).ToString('o'); system = $system; uninstallEntries = $entries; programDirs = $programDirs
  shortcuts = $shortcuts; scheduledTasks = $tasks; runKeys = $runKey; processes = $processes; dataDirs = $profiles }
$out = Join-Path $SFResults "state-$Label.json"
Write-Utf8 $out ($state | ConvertTo-Json -Depth 8)

# --- сводка --------------------------------------------------------------------------------------------
Write-Host "== Состояние «$Label» ($($system.os), build $($system.osBuild), Smart App Control: $($system.smartAppControl), администратор: $($system.isAdmin))"
if ($entries.Count) { foreach ($e in $entries) { Write-Host ("Установка и удаление: {0} {1} [{2}]" -f $e.name, $e.version, $e.key) } } else { Write-Host 'Установка и удаление: записей StoreFlow нет' }
if ($programDirs.Count) {
  foreach ($d in $programDirs) {
    Write-Host ("Каталог: {0} ({1} файлов)" -f $d.path, $d.files)
    foreach ($x in $d.exes) { Write-Host ("   {0}  версия {1}  SHA {2}…  {3}" -f $x.name, $x.fileVersion, ([string]$x.sha256).Substring(0, [math]::Min(12, ([string]$x.sha256).Length)), $(if ($x.knownExeOf) { "= EXE сборки $($x.knownExeOf)" } else { '(не EXE известной сборки)' })) }
    if ($d.asar) { Write-Host ("   app.asar  SHA {0}…  {1}" -f $d.asar.sha256.Substring(0, [math]::Min(12, $d.asar.sha256.Length)), $(if ($d.asar.knownAsarOf) { "= ASAR сборки $($d.asar.knownAsarOf)" } else { '(не ASAR известной сборки)' })) }
  }
} else { Write-Host 'Каталоги программы: нет' }
if ($shortcuts.Count) { foreach ($s in $shortcuts) { Write-Host ("Ярлык ({0}): {1} -> {2}{3}" -f $s.where, (Split-Path -Leaf $s.path), $s.target, $(if (-not $s.targetExists) { '  [ЦЕЛИ НЕТ]' } else { '' })) } } else { Write-Host 'Ярлыки StoreFlow: нет' }
Write-Host ("Задания планировщика: {0}; автозапуск: {1}; процессы StoreFlow: {2}" -f $tasks.Count, $runKey.Count, $processes.Count)
if ($profiles.Count) { foreach ($p in $profiles) { Write-Host ("Данные: {0}; база {1}; копий в backups: {2}" -f $p.path, $(if ($p.database) { "$($p.database.bytes) Б, SHA $($p.database.sha256.Substring(0, [math]::Min(12, $p.database.sha256.Length)))…" } else { 'нет' }), $p.backups.Count) } } else { Write-Host 'Каталог данных %APPDATA%\storeflow*: нет' }
Write-Host "Сохранено: $out"
