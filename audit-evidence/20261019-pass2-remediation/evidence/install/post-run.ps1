# Post-run checks on the FINAL packages: MSI structure (read-only), portable smoke, installer mechanics on a TEST IDENTITY.
# The test identity has its own appId, product name, package name (=> own %APPDATA% folder), install folder, registry key and
# shortcut names, so the user's installed copy and working data are never touched. Real database hash is checked before/after.
param([string]$Final = "$env:LOCALAPPDATA\Temp\storeflow-pass2-final-20261019",
      [string]$Work = "$env:LOCALAPPDATA\Temp\storeflow-pass2-installtest-20261019")
$ErrorActionPreference = 'Continue'
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..')).Path
$ev = "audit-evidence\20261019-pass2-remediation\evidence\install"
$summary = [ordered]@{}
function Step($name, [scriptblock]$body) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $global:LASTEXITCODE = 0
  & $body
  $summary[$name] = [ordered]@{ exit = $LASTEXITCODE; seconds = [int]$sw.Elapsed.TotalSeconds }
  $summary | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 "$ev\post-run-summary.json"
  "[$([DateTime]::Now.ToString('HH:mm:ss'))] $name exit=$LASTEXITCODE seconds=$([int]$sw.Elapsed.TotalSeconds)"
}
$realDb = Join-Path $env:APPDATA 'storeflow-desktop\storeflow.sqlite'
$before = if (Test-Path -LiteralPath $realDb) { (Get-FileHash -LiteralPath $realDb -Algorithm SHA256).Hash } else { 'absent' }

Step 'msi-inspect' {
  $msi = Get-ChildItem -LiteralPath $Final -Filter '*.msi' | Select-Object -First 1
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$ev\msi-inspect.ps1" -Msi $msi.FullName > "$ev\msi-inspect-final.json"
}
Step 'portable-smoke' {
  $exe = Join-Path $Final 'StoreFlow-Portable-0.4.2.exe'
  $o = "$env:TEMP\sf-portable-smoke.out"; $e = "$env:TEMP\sf-portable-smoke.err"
  $p = Start-Process -FilePath $exe -ArgumentList '--smoke' -Wait -PassThru -RedirectStandardOutput $o -RedirectStandardError $e
  $line = Get-Content $o -ErrorAction SilentlyContinue | Where-Object { $_ -match 'STOREFLOW_SMOKE' } | Select-Object -First 1
  if ($line -match 'STOREFLOW_SMOKE\s+(.+\.png)') {
    $png = $Matches[1].Trim()
    $ok = (Get-Content -LiteralPath (Join-Path (Split-Path $png -Parent) 'smoke.json') -Raw | ConvertFrom-Json).ok
    Copy-Item -LiteralPath $png -Destination "$ev\portable-smoke-final.png" -Force
    Remove-Item -LiteralPath (Split-Path $png -Parent) -Recurse -Force -ErrorAction SilentlyContinue
    "portable smoke ok=$ok exit=$($p.ExitCode)" | Set-Content "$ev\portable-smoke-final.log"
    $global:LASTEXITCODE = if ($ok -eq $true -and $p.ExitCode -eq 0) { 0 } else { 1 }
  } else { "portable smoke failed: exit=$($p.ExitCode)" | Set-Content "$ev\portable-smoke-final.log"; $global:LASTEXITCODE = 1 }
}
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$cfg = "$ev\electron-builder.install-test.cjs"
Remove-Item Env:\STOREFLOW_BUILD_OUT -ErrorAction SilentlyContinue
Step 'build-test-installer-v1' {
  $env:STOREFLOW_BUILD_OUT_TEST = "$Work\v1"
  Remove-Item Env:\STOREFLOW_TEST_VERSION -ErrorAction SilentlyContinue
  npx electron-builder --config $cfg --win nsis --x64 *> "$ev\electron-builder-install-test-v1.log"
}
Step 'build-test-installer-v2' {
  $env:STOREFLOW_BUILD_OUT_TEST = "$Work\v2"
  $env:STOREFLOW_TEST_VERSION = '0.4.3'
  npx electron-builder --config $cfg --win nsis --x64 *> "$ev\electron-builder-install-test-v2.log"
  Remove-Item Env:\STOREFLOW_TEST_VERSION -ErrorAction SilentlyContinue
}
$v1 = Join-Path $Work 'v1\StoreFlow-InstallTest-0.4.2.exe'
$v2 = Join-Path $Work 'v2\StoreFlow-InstallTest-0.4.3.exe'
Step 'install-test-default-with-upgrade' {
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$ev\install-test.ps1" -Installer $v1 -InstallDir "$Work\app-default" -TestData "$Work\data-default" -Variant default -UpgradeInstaller $v2 > "$ev\install-test-default.json"
}
Step 'install-test-no-desktop-shortcut' {
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$ev\install-test.ps1" -Installer $v1 -InstallDir "$Work\app-nodesktop" -TestData "$Work\data-nodesktop" -Variant nodesktop > "$ev\install-test-nodesktop.json"
}
$after = if (Test-Path -LiteralPath $realDb) { (Get-FileHash -LiteralPath $realDb -Algorithm SHA256).Hash } else { 'absent' }
$summary['real-database-hash'] = [ordered]@{ before = $before; after = $after; unchanged = ($before -eq $after) }
$summary | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 "$ev\post-run-summary.json"
"real database unchanged: $($before -eq $after) ($after)"
"POST DONE"
