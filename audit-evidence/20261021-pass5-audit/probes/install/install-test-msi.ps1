param(
  [Parameter(Mandatory = $true)][string]$Msi,
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [Parameter(Mandatory = $true)][string]$LogDir,
  [string]$ProductName = 'StoreFlow Remediation Test',
  # Newer MSI of the same test identity (same UpgradeCode, higher version): installed over the first one (major upgrade).
  [string]$UpgradeMsi = ''
)
# MSI mechanics check with a TEST IDENTITY (own UpgradeCode derived from the test appId, own product name, folder,
# registry entry and shortcut names). Per-user silent install (MSIINSTALLPERUSER=1, no elevation), upgrade, uninstall.
# It never touches the user's installed copy or working data; the real database hash is compared before/after.

function Remove-OwnedSmoke([string]$Directory) {
  $full = [IO.Path]::GetFullPath($Directory)
  $tempRoot = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
  if (-not $full.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path $full -Leaf) -notlike 'storeflow-smoke-*') { throw "Unsafe smoke cleanup: $full" }
  Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction SilentlyContinue
}
$ErrorActionPreference = 'Stop'
$report = [ordered]@{ kind = 'msi'; msi = (Split-Path $Msi -Leaf); steps = [ordered]@{} }
function Step($name, $ok, $detail = '') { $report.steps[$name] = [ordered]@{ ok = [bool]$ok; detail = "$detail" } }

$realDb = Join-Path $env:APPDATA 'storeflow-desktop\storeflow.sqlite'
$hashBefore = if (Test-Path -LiteralPath $realDb) { (Get-FileHash -LiteralPath $realDb -Algorithm SHA256).Hash } else { 'absent' }

$roots = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall')
function Find-Keys {
  foreach ($r in $roots) {
    Get-ChildItem $r -ErrorAction SilentlyContinue | ForEach-Object {
      $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
      # exact name for MSI; a "<name> <version>" form is accepted too (as electron-builder's NSIS entry uses)
      if ($p.DisplayName -and (($p.DisplayName -eq $ProductName) -or ($p.DisplayName -like "$ProductName *"))) { [pscustomobject]@{ Path = $_.PSPath; Name = $_.PSChildName; Props = $p } }
    }
  }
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
$exe = Join-Path $InstallDir "$ProductName.exe"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$pre = (-not (Test-Path -LiteralPath $testAppData)) -and (-not (Test-Path -LiteralPath $InstallDir)) -and (-not @(Find-Keys).Count) -and (-not (Test-Path -LiteralPath $startLnk)) -and (-not (Test-Path -LiteralPath $deskLnk))
Step 'preconditions-clean' $pre
if (-not $pre) { $report | ConvertTo-Json -Depth 6; exit 2 }
$ErrorActionPreference = 'Continue'

function Run-Proc([string]$File, [string[]]$ArgList, [int]$TimeoutSec = 600) {
  $pr = Start-Process -WindowStyle Hidden -FilePath $File -ArgumentList $ArgList -PassThru
  $null = $pr.Handle
  if (-not $pr.WaitForExit($TimeoutSec * 1000)) { try { $pr.Kill() } catch { }; return [pscustomobject]@{ ExitCode = -999; TimedOut = $true } }
  return [pscustomobject]@{ ExitCode = $pr.ExitCode; TimedOut = $false }
}
function Stop-TestInstallProcesses {
  Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($InstallDir.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
function Smoke([string]$tag) {
  $o = Join-Path $LogDir "smoke-$tag.out"; $e = Join-Path $LogDir "smoke-$tag.err"
  $sp = Start-Process -WindowStyle Hidden -FilePath $exe -ArgumentList '--smoke' -Wait -PassThru -RedirectStandardOutput $o -RedirectStandardError $e
  $text = if (Test-Path -LiteralPath $o) { Get-Content -LiteralPath $o -Raw } else { '' }
  if ($text -match 'STOREFLOW_SMOKE\s+(.+\.png)') {
    $png = $Matches[1].Trim()
    $json = Join-Path (Split-Path $png -Parent) 'smoke.json'
    $ok = ($sp.ExitCode -eq 0) -and (Test-Path -LiteralPath $png) -and (Test-Path -LiteralPath $json) -and ((Get-Content -LiteralPath $json -Raw | ConvertFrom-Json).ok -eq $true)
    $bytes = if (Test-Path -LiteralPath $png) { (Get-Item -LiteralPath $png).Length } else { 0 }
    if (Test-Path -LiteralPath $png) { Copy-Item -LiteralPath $png -Destination (Join-Path $LogDir "msi-smoke-$tag.png") -Force }
    Remove-OwnedSmoke (Split-Path $png -Parent)
    return [pscustomobject]@{ Ok = $ok; Detail = "exit=$($sp.ExitCode); screenshot bytes=$bytes" }
  }
  return [pscustomobject]@{ Ok = $false; Detail = "exit=$($sp.ExitCode); out=$($text.Trim())" }
}

# --- install: per-user, silent, no elevation
$log1 = Join-Path $LogDir 'msi-install.log'
$p = Run-Proc 'msiexec.exe' @('/i', "`"$Msi`"", '/qn', '/norestart', '/l*v', "`"$log1`"", 'ALLUSERS=2', 'MSIINSTALLPERUSER=1', "APPLICATIONFOLDER=`"$InstallDir`"")
Step 'msi-install-exit-code' ($p.ExitCode -eq 0) "exit=$($p.ExitCode) timedOut=$($p.TimedOut) log=$(Split-Path $log1 -Leaf)"
Step 'files-installed' ((Test-Path -LiteralPath $exe) -and (Test-Path -LiteralPath (Join-Path $InstallDir 'resources\app.asar'))) "exe=$(Test-Path -LiteralPath $exe)"
Step 'docs-installed' ((Test-Path -LiteralPath (Join-Path $InstallDir 'README.md')) -and (Test-Path -LiteralPath (Join-Path $InstallDir 'docs')))
$keys = @(Find-Keys)
if ($keys.Count -ge 1) {
  $k = $keys[0]
  Step 'registry-entry' ($keys.Count -eq 1) "entries=$($keys.Count); key=$($k.Name); version=$($k.Props.DisplayVersion); publisher=$($k.Props.Publisher); hive=$($k.Path.Substring(0, 4))"
} else { Step 'registry-entry' $false 'no uninstall entry' }
$shell = New-Object -ComObject WScript.Shell
Step 'start-menu-shortcut' (Test-Path -LiteralPath $startLnk)
if (Test-Path -LiteralPath $startLnk) { Step 'start-menu-shortcut-target' ($shell.CreateShortcut($startLnk).TargetPath -ieq $exe) $shell.CreateShortcut($startLnk).TargetPath }
Step 'desktop-shortcut' (Test-Path -LiteralPath $deskLnk)
if (Test-Path -LiteralPath $deskLnk) { Step 'desktop-shortcut-target' ($shell.CreateShortcut($deskLnk).TargetPath -ieq $exe) $shell.CreateShortcut($deskLnk).TargetPath }
Stop-TestInstallProcesses

# user data of the TEST identity: a marker that neither the upgrade nor the uninstall may touch
$marker = Join-Path $testAppData 'marker-data.txt'
New-Item -ItemType Directory -Force -Path $testAppData | Out-Null
Set-Content -LiteralPath $marker -Value 'user data marker' -Encoding ASCII
Step 'user-data-marker-created' (Test-Path -LiteralPath $marker)

$s1 = Smoke 'install'
Step 'installed-app-smoke' $s1.Ok $s1.Detail

if ($UpgradeMsi) {
  $oldVersion = if (@(Find-Keys).Count) { @(Find-Keys)[0].Props.DisplayVersion } else { '' }
  $log2 = Join-Path $LogDir 'msi-upgrade.log'
  $u = Run-Proc 'msiexec.exe' @('/i', "`"$UpgradeMsi`"", '/qn', '/norestart', '/l*v', "`"$log2`"", 'ALLUSERS=2', 'MSIINSTALLPERUSER=1', "APPLICATIONFOLDER=`"$InstallDir`"")
  Step 'upgrade-exit-code' ($u.ExitCode -eq 0) "exit=$($u.ExitCode) timedOut=$($u.TimedOut) log=$(Split-Path $log2 -Leaf)"
  $keys2 = @(Find-Keys)
  Step 'upgrade-single-registry-entry' ($keys2.Count -eq 1) "entries=$($keys2.Count)"
  $newVersion = if ($keys2.Count) { $keys2[0].Props.DisplayVersion } else { '' }
  Step 'upgrade-version-changed' ($newVersion -ne $oldVersion -and $newVersion) "$oldVersion -> $newVersion"
  Step 'upgrade-files-present' ((Test-Path -LiteralPath $exe) -and (Test-Path -LiteralPath (Join-Path $InstallDir 'resources\app.asar')))
  Step 'upgrade-shortcuts-kept' ((Test-Path -LiteralPath $startLnk) -and (Test-Path -LiteralPath $deskLnk))
  Step 'upgrade-user-data-kept' ((Test-Path -LiteralPath $marker) -and ((Get-Content -LiteralPath $marker -Raw).Trim() -eq 'user data marker'))
  Stop-TestInstallProcesses
  $s2 = Smoke 'upgrade'
  Step 'upgrade-app-smoke' $s2.Ok $s2.Detail
}

# --- uninstall by the product code of what is installed now
Stop-TestInstallProcesses
$cur = @(Find-Keys)
$code = if ($cur.Count) { $cur[0].Name } else { '' }
$log3 = Join-Path $LogDir 'msi-uninstall.log'
if ($code -match '^\{[0-9A-Fa-f-]{36}\}$') {
  $d = Run-Proc 'msiexec.exe' @('/x', $code, '/qn', '/norestart', '/l*v', "`"$log3`"")
  Step 'msi-uninstall-exit-code' ($d.ExitCode -eq 0) "exit=$($d.ExitCode) timedOut=$($d.TimedOut) code=$code"
} else { Step 'msi-uninstall-exit-code' $false "product code not found in the registry entry name: '$code'" }
$deadline = (Get-Date).AddSeconds(60)
while ((Test-Path -LiteralPath $InstallDir) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
Start-Sleep -Seconds 2
$left = if (Test-Path -LiteralPath $InstallDir) { (Get-ChildItem -LiteralPath $InstallDir -Recurse -Force -ErrorAction SilentlyContinue | Measure-Object).Count } else { 0 }
Step 'install-folder-removed' ($left -eq 0) "left=$left"
Step 'registry-entry-removed' (-not @(Find-Keys).Count)
Step 'start-menu-shortcut-removed' (-not (Test-Path -LiteralPath $startLnk))
Step 'desktop-shortcut-removed' (-not (Test-Path -LiteralPath $deskLnk))
Step 'user-data-kept-after-uninstall' ((Test-Path -LiteralPath $marker) -and ((Get-Content -LiteralPath $marker -Raw).Trim() -eq 'user data marker'))

$hashAfter = if (Test-Path -LiteralPath $realDb) { (Get-FileHash -LiteralPath $realDb -Algorithm SHA256).Hash } else { 'absent' }
Step 'real-database-untouched' ($hashBefore -eq $hashAfter) "$hashAfter"

# remove the test identity's own data folder (fixed name, never the working folder)
if ((Split-Path $testAppData -Leaf) -eq 'storeflow-remediation-test' -and (Test-Path -LiteralPath $testAppData)) { Remove-Item -LiteralPath $testAppData -Recurse -Force -ErrorAction SilentlyContinue }
$report.allOk = -not ($report.steps.Values | Where-Object { -not $_.ok })
$report | ConvertTo-Json -Depth 6
