param(
  [Parameter(Mandatory = $true)][string]$Installer,
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [Parameter(Mandatory = $true)][string]$TestData,
  [ValidateSet('default', 'nodesktop')][string]$Variant = 'default',
  [string]$ProductName = 'StoreFlow Remediation Test',
  # Newer installer of the same test identity: run over the first one (upgrade in place) before uninstalling.
  [string]$UpgradeInstaller = '',
  [int]$HoldExecutableSeconds = 8
)
# Installer mechanics check with a TEST IDENTITY (own appId, product name, folder, registry key, shortcut names).
# It never touches the user's installed copy or the working data folder; the real database hash is compared before/after.

function Remove-OwnedSmoke([string]$Directory) {
  $full = [IO.Path]::GetFullPath($Directory)
  $tempRoot = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
  if (-not $full.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path $full -Leaf) -notlike 'storeflow-smoke-*') { throw "Unsafe smoke cleanup: $full" }
  Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction SilentlyContinue
}
$ErrorActionPreference = 'Stop'
$report = [ordered]@{ variant = $Variant; installer = (Split-Path $Installer -Leaf); steps = [ordered]@{} }
function Step($name, $ok, $detail = '') { $report.steps[$name] = [ordered]@{ ok = [bool]$ok; detail = "$detail" } }

$realDb = Join-Path $env:APPDATA 'storeflow-desktop\storeflow.sqlite'
$hashBefore = if (Test-Path -LiteralPath $realDb) { (Get-FileHash -LiteralPath $realDb -Algorithm SHA256).Hash } else { 'absent' }

$uninstallRoot = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
# electron-builder names the entry "<productName> <version>" (nsis.uninstallDisplayName default), so match by prefix.
# The first run of this script compared the name exactly and reported a false "no uninstall key" (see 03-TEST-RESULTS.md).
function Test-OurEntry($p) { $p.DisplayName -and (($p.DisplayName -eq $ProductName) -or ($p.DisplayName -like "$ProductName *")) }
function Find-Key {
  Get-ChildItem $uninstallRoot -ErrorAction SilentlyContinue | ForEach-Object {
    $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
    if (Test-OurEntry $p) { $_.PSPath }
  } | Select-Object -First 1
}
$testAppData = [IO.Path]::GetFullPath((Join-Path $env:APPDATA 'storeflow-remediation-test'))
if ($testAppData -ne [IO.Path]::GetFullPath((Join-Path $env:APPDATA 'storeflow-remediation-test'))) { throw 'Unsafe test profile' }
$InstallDir = [IO.Path]::GetFullPath($InstallDir)
$testTempRoot = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
if (-not $InstallDir.StartsWith($testTempRoot, [StringComparison]::OrdinalIgnoreCase) -or $InstallDir -notmatch 'storeflow-pass5-installtest-') { throw 'Unsafe install path' }
$programs = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$desktop = [Environment]::GetFolderPath('Desktop')
$startLnk = Join-Path $programs "$ProductName.lnk"
$deskLnk = Join-Path $desktop "$ProductName.lnk"

# --- preconditions: the test identity must not exist yet
$pre = (-not (Test-Path -LiteralPath $testAppData)) -and (-not (Test-Path -LiteralPath $InstallDir)) -and (-not (Find-Key)) -and (-not (Test-Path -LiteralPath $startLnk)) -and (-not (Test-Path -LiteralPath $deskLnk))
Step 'preconditions-clean' $pre
if (-not $pre) { $report | ConvertTo-Json -Depth 6; exit 2 }

# From here on a failed check must not abort the script: the test install has to be removed in any case.
$ErrorActionPreference = 'Continue'
# Start-Process -Wait in PowerShell 5.1 waits for the whole process tree (job object), so a program started by the
# installer would block it. Wait for the installer process itself, with a timeout.
function Run-Proc([string]$File, [string[]]$ArgList, [int]$TimeoutSec = 300) {
  $pr = Start-Process -WindowStyle Hidden -FilePath $File -ArgumentList $ArgList -PassThru
  $null = $pr.Handle   # keep the handle so ExitCode is readable after the process ends
  if (-not $pr.WaitForExit($TimeoutSec * 1000)) {
    try { $pr.Kill() } catch { }
    return [pscustomobject]@{ ExitCode = -999; TimedOut = $true }
  }
  return [pscustomobject]@{ ExitCode = $pr.ExitCode; TimedOut = $false }
}
# --- install (silent, current user). NSIS requires /D= to be the LAST argument (no quotes).
$installArgs = @('/S', '/currentuser')
if ($Variant -eq 'nodesktop') { $installArgs += '--no-desktop-shortcut' }
$installArgs += "/D=$InstallDir"
$p = Run-Proc $Installer $installArgs
Step 'installer-exit-code' ($p.ExitCode -eq 0) "exit=$($p.ExitCode) timedOut=$($p.TimedOut)"

$exe = Join-Path $InstallDir "$ProductName.exe"
$uninstaller = Join-Path $InstallDir "Uninstall $ProductName.exe"
Step 'files-installed' ((Test-Path -LiteralPath $exe) -and (Test-Path -LiteralPath (Join-Path $InstallDir 'resources\app.asar')) -and (Test-Path -LiteralPath $uninstaller)) "exe=$(Test-Path -LiteralPath $exe)"
Step 'docs-installed' ((Test-Path -LiteralPath (Join-Path $InstallDir 'README.md')) -and (Test-Path -LiteralPath (Join-Path $InstallDir 'docs')))
$key = Find-Key
if ($key) {
  $props = Get-ItemProperty $key
  Step 'registry-entry' $true "name=$($props.DisplayName); version=$($props.DisplayVersion); publisher=$($props.Publisher); location=$($props.InstallLocation)"
  Step 'registry-uninstall-string' (-not [string]::IsNullOrWhiteSpace($props.UninstallString)) "$($props.UninstallString)"
  Step 'registry-version' (-not [string]::IsNullOrWhiteSpace($props.DisplayVersion)) "$($props.DisplayVersion)"
  # The Uninstall entry has no InstallLocation value (electron-builder keeps it in the application's own key); the
  # uninstall command must point to the uninstaller in the folder chosen at install time.
  Step 'registry-uninstall-string-points-to-install-dir' ((-not [string]::IsNullOrWhiteSpace($props.UninstallString)) -and $props.UninstallString.ToLowerInvariant().Contains($uninstaller.ToLowerInvariant())) "$($props.UninstallString)"
} else { Step 'registry-entry' $false 'no uninstall key' }

$shell = New-Object -ComObject WScript.Shell
$startOk = Test-Path -LiteralPath $startLnk
Step 'start-menu-shortcut' $startOk
if ($startOk) { Step 'start-menu-shortcut-target' ($shell.CreateShortcut($startLnk).TargetPath -ieq $exe) $shell.CreateShortcut($startLnk).TargetPath }
if ($Variant -eq 'default') {
  $deskOk = Test-Path -LiteralPath $deskLnk
  Step 'desktop-shortcut-created' $deskOk
  if ($deskOk) { Step 'desktop-shortcut-target' ($shell.CreateShortcut($deskLnk).TargetPath -ieq $exe) $shell.CreateShortcut($deskLnk).TargetPath }
} else {
  Step 'desktop-shortcut-absent' (-not (Test-Path -LiteralPath $deskLnk))
}

# Stop only processes started from THE TEST INSTALL FOLDER (the installer may launch the app after a silent install).
function Stop-TestInstallProcesses {
  Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($InstallDir.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
Start-Sleep -Seconds 2
Stop-TestInstallProcesses

# --- user data of the TEST identity: a marker file that neither the upgrade nor the silent uninstall may touch
$marker = Join-Path $testAppData 'marker-data.txt'
New-Item -ItemType Directory -Force -Path $testAppData | Out-Null
Set-Content -LiteralPath $marker -Value 'user data marker' -Encoding ASCII
Step 'user-data-marker-created' (Test-Path -LiteralPath $marker)

# --- smoke start of the installed program: --smoke uses its own temporary data folder (never the working one)
New-Item -ItemType Directory -Force -Path $TestData | Out-Null
$smokeOut = Join-Path $TestData 'smoke.out'
$smokeErr = Join-Path $TestData 'smoke.err'
$sp = Start-Process -WindowStyle Hidden -FilePath $exe -ArgumentList '--smoke' -Wait -PassThru -RedirectStandardOutput $smokeOut -RedirectStandardError $smokeErr
$smokeText = if (Test-Path -LiteralPath $smokeOut) { (Get-Content -LiteralPath $smokeOut -Raw) } else { '' }
$smokeOk = $false
$smokeDetail = "exit=$($sp.ExitCode); out=$($smokeText.Trim())"
if ($smokeText -match 'STOREFLOW_SMOKE\s+(.+\.png)') {
  $png = $Matches[1].Trim()
  $json = Join-Path (Split-Path $png -Parent) 'smoke.json'
  if ((Test-Path -LiteralPath $png) -and (Test-Path -LiteralPath $json)) {
    $smokeOk = ($sp.ExitCode -eq 0) -and ((Get-Content -LiteralPath $json -Raw | ConvertFrom-Json).ok -eq $true)
    $smokeDetail += "; screenshot bytes=$((Get-Item -LiteralPath $png).Length)"
    Copy-Item -LiteralPath $png -Destination (Join-Path $TestData 'installed-smoke.png') -Force
    Remove-OwnedSmoke (Split-Path $png -Parent)
  }
}
Step 'installed-app-smoke' $smokeOk $smokeDetail

# --- optional: upgrade in place with a newer installer of the same identity
if ($UpgradeInstaller) {
  $oldVersion = (Get-ItemProperty (Find-Key)).DisplayVersion
  $upg = Run-Proc $UpgradeInstaller @('/S', '/currentuser', "/D=$InstallDir")
  Step 'upgrade-installer-exit-code' ($upg.ExitCode -eq 0) "exit=$($upg.ExitCode) timedOut=$($upg.TimedOut)"
  $keys = @(Get-ChildItem $uninstallRoot -ErrorAction SilentlyContinue | Where-Object { Test-OurEntry (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue) })
  Step 'upgrade-single-registry-entry' ($keys.Count -eq 1) "entries=$($keys.Count)"
  $newVersion = (Get-ItemProperty (Find-Key)).DisplayVersion
  Step 'upgrade-version-changed' ($newVersion -ne $oldVersion) "$oldVersion -> $newVersion"
  Step 'upgrade-files-present' ((Test-Path -LiteralPath $exe) -and (Test-Path -LiteralPath $uninstaller) -and (Test-Path -LiteralPath (Join-Path $InstallDir 'resources\app.asar')))
  Step 'upgrade-user-data-kept' ((Test-Path -LiteralPath $marker) -and ((Get-Content -LiteralPath $marker -Raw).Trim() -eq 'user data marker'))
  Step 'upgrade-start-menu-shortcut-kept' (Test-Path -LiteralPath $startLnk)
  if ($Variant -eq 'default') { Step 'upgrade-desktop-shortcut-kept' (Test-Path -LiteralPath $deskLnk) }
  $sp2 = Start-Process -WindowStyle Hidden -FilePath $exe -ArgumentList '--smoke' -Wait -PassThru -RedirectStandardOutput $smokeOut -RedirectStandardError $smokeErr
  $smokeText2 = if (Test-Path -LiteralPath $smokeOut) { (Get-Content -LiteralPath $smokeOut -Raw) } else { '' }
  $ok2 = $false
  if ($smokeText2 -match 'STOREFLOW_SMOKE\s+(.+\.png)') {
    $png2 = $Matches[1].Trim()
    $ok2 = ($sp2.ExitCode -eq 0) -and (Test-Path -LiteralPath $png2)
    Remove-OwnedSmoke (Split-Path $png2 -Parent)
  }
  Step 'upgrade-app-smoke' $ok2 "exit=$($sp2.ExitCode)"
}

Stop-TestInstallProcesses
# --- uninstall (silent). The uninstaller relaunches itself from %TEMP%, so wait for the folder to disappear.
$readyFile=Join-Path $TestData 'lock-ready.txt'
$locker=Start-Process -WindowStyle Hidden -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"'+(Join-Path $PSScriptRoot 'lock-exe.ps1')+'"'),'-FilePath',('"'+$exe+'"'),'-Ready',('"'+$readyFile+'"'),'-Seconds',$HoldExecutableSeconds) -PassThru
$readyDeadline=(Get-Date).AddSeconds(10)
while(-not (Test-Path -LiteralPath $readyFile) -and (Get-Date) -lt $readyDeadline){Start-Sleep -Milliseconds 100}
if(-not (Test-Path -LiteralPath $readyFile)){throw 'Synthetic lock helper did not start'}
Step 'synthetic-exe-lock-confirmed' ((Get-Content -LiteralPath $readyFile -Raw) -eq 'locked')
$up = Run-Proc $uninstaller @('/S', '/currentuser') 120
$deadline = (Get-Date).AddSeconds(90)
while ((Test-Path -LiteralPath $InstallDir) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
Start-Sleep -Seconds 2
Step 'uninstaller-exit-code' ($up.ExitCode -eq 0) "exit=$($up.ExitCode)"
$leftFiles = if (Test-Path -LiteralPath $InstallDir) { (Get-ChildItem -LiteralPath $InstallDir -Recurse -Force -ErrorAction SilentlyContinue | Measure-Object).Count } else { 0 }
Step 'install-folder-removed' ($leftFiles -eq 0) "left=$leftFiles"
Step 'registry-entry-removed' (-not (Find-Key))
Step 'start-menu-shortcut-removed' (-not (Test-Path -LiteralPath $startLnk))
Step 'desktop-shortcut-removed' (-not (Test-Path -LiteralPath $deskLnk))
Step 'user-data-kept-after-silent-uninstall' ((Test-Path -LiteralPath $marker) -and ((Get-Content -LiteralPath $marker -Raw).Trim() -eq 'user data marker')) 'the data folder of the test identity is not removed by a silent uninstall'

$hashAfter = if (Test-Path -LiteralPath $realDb) { (Get-FileHash -LiteralPath $realDb -Algorithm SHA256).Hash } else { 'absent' }
Step 'real-database-untouched' ($hashBefore -eq $hashAfter) "$hashAfter"

# remove the test identity's own data folder (its name is fixed above, never the working folder)
if ((Split-Path $testAppData -Leaf) -eq 'storeflow-remediation-test' -and (Test-Path -LiteralPath $testAppData)) { Remove-Item -LiteralPath $testAppData -Recurse -Force -ErrorAction SilentlyContinue }
$report.allOk = -not ($report.steps.Values | Where-Object { -not $_.ok })
$report | ConvertTo-Json -Depth 6
