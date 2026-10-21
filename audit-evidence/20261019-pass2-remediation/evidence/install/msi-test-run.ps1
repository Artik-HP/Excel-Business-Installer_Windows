# Build two MSI packages of the TEST IDENTITY (0.4.2 and 0.4.3) and check the per-user silent install, upgrade and uninstall
# with install-test-msi.ps1. The user's own installed copy and its registration are never touched (different UpgradeCode).
param([string]$Work = "$env:LOCALAPPDATA\Temp\storeflow-pass2-msitest-20261019")
$ErrorActionPreference = 'Continue'
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..')).Path
$ev = "audit-evidence\20261019-pass2-remediation\evidence\install"
$cfg = "$ev\electron-builder.install-test-msi.cjs"
New-Item -ItemType Directory -Force -Path $Work | Out-Null
Remove-Item Env:\STOREFLOW_BUILD_OUT -ErrorAction SilentlyContinue
function Stamp($t) { "[$([DateTime]::Now.ToString('HH:mm:ss'))] $t" }
Stamp 'build msi v1 (0.4.2)'
$env:STOREFLOW_BUILD_OUT_TEST = "$Work\v1"
Remove-Item Env:\STOREFLOW_TEST_VERSION -ErrorAction SilentlyContinue
npx electron-builder --config $cfg --win msi --x64 *> "$ev\electron-builder-msi-test-v1.log"
Stamp "build msi v1 exit=$LASTEXITCODE"
Stamp 'build msi v2 (0.4.3)'
$env:STOREFLOW_BUILD_OUT_TEST = "$Work\v2"
$env:STOREFLOW_TEST_VERSION = '0.4.3'
npx electron-builder --config $cfg --win msi --x64 *> "$ev\electron-builder-msi-test-v2.log"
Stamp "build msi v2 exit=$LASTEXITCODE"
Remove-Item Env:\STOREFLOW_TEST_VERSION -ErrorAction SilentlyContinue
$m1 = Get-ChildItem -LiteralPath "$Work\v1" -Filter '*.msi' -ErrorAction SilentlyContinue | Select-Object -First 1
$m2 = Get-ChildItem -LiteralPath "$Work\v2" -Filter '*.msi' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($m1 -and $m2) {
  Stamp "msi test: $($m1.Name) -> $($m2.Name)"
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$ev\install-test-msi.ps1" -Msi $m1.FullName -InstallDir "$Work\app-msi" -LogDir "$Work\logs" -UpgradeMsi $m2.FullName > "$ev\install-test-msi.json"
  Stamp "msi test exit=$LASTEXITCODE"
} else { Stamp 'msi packages were not built' }
"MSI TEST DONE"
