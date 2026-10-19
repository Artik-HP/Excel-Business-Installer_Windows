# Second run of the NSIS installer mechanics check (same test installers built by post-run.ps1, corrected script):
# the first run (install-test-*-run1.json) compared the uninstall entry name exactly, but electron-builder names the entry
# "<productName> <version>", so 4 registry checks failed falsely. Nothing is rebuilt here.
param([string]$Work = "$env:LOCALAPPDATA\Temp\storeflow-installtest-20261019")
$ErrorActionPreference = 'Continue'
$ev = $PSScriptRoot
$v1 = Join-Path $Work 'v1\StoreFlow-InstallTest-0.4.2.exe'
$v2 = Join-Path $Work 'v2\StoreFlow-InstallTest-0.4.3.exe'
$realDb = Join-Path $env:APPDATA 'storeflow-desktop\storeflow.sqlite'
$before = if (Test-Path -LiteralPath $realDb) { (Get-FileHash -LiteralPath $realDb -Algorithm SHA256).Hash } else { 'absent' }
"[$([DateTime]::Now.ToString('HH:mm:ss'))] start default+upgrade"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$ev\install-test.ps1" -Installer $v1 -InstallDir "$Work\app-default" -TestData "$Work\data-default" -Variant default -UpgradeInstaller $v2 > "$ev\install-test-default.json"
"[$([DateTime]::Now.ToString('HH:mm:ss'))] default+upgrade exit=$LASTEXITCODE"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$ev\install-test.ps1" -Installer $v1 -InstallDir "$Work\app-nodesktop" -TestData "$Work\data-nodesktop" -Variant nodesktop > "$ev\install-test-nodesktop.json"
"[$([DateTime]::Now.ToString('HH:mm:ss'))] nodesktop exit=$LASTEXITCODE"
$after = if (Test-Path -LiteralPath $realDb) { (Get-FileHash -LiteralPath $realDb -Algorithm SHA256).Hash } else { 'absent' }
"real database unchanged: $($before -eq $after) ($after)"
"RERUN DONE"
