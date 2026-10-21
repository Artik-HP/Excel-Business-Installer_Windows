param([string]$Work = "$env:LOCALAPPDATA\Temp\storeflow-pass5-installtest-20261021")
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
Set-Location -LiteralPath $root
if (Test-Path -LiteralPath $Work) { throw "Refusing to reuse installer test directory: $Work" }
$logs = Join-Path $PSScriptRoot '..\logs\install'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$summary = [ordered]@{}
function Step([string]$Name, [scriptblock]$Body) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  & $Body *> (Join-Path $logs "$Name.log")
  $code=$LASTEXITCODE
  $summary[$Name]=@{exit=$code;seconds=[int]$sw.Elapsed.TotalSeconds}
  $summary | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 (Join-Path $logs 'summary.json')
  Write-Output "$Name exit=$code elapsed=$([int]$sw.Elapsed.TotalSeconds)s"
  if($code -ne 0){throw "Installer gate failed: $Name"}
}
Remove-Item Env:\STOREFLOW_BUILD_OUT -ErrorAction SilentlyContinue
foreach($variant in @(@{folder='v1';version='0.4.2'},@{folder='v2';version='0.4.3'})) {
  $env:STOREFLOW_BUILD_OUT_TEST=Join-Path $Work $variant.folder
  $env:STOREFLOW_TEST_VERSION=$variant.version
  Step ("build-"+$variant.folder) { npx.cmd electron-builder --config audit-evidence/20261021-pass5-audit/probes/install/electron-builder.install-test.cjs --win nsis msi --x64 }
}
Remove-Item Env:\STOREFLOW_TEST_VERSION -ErrorAction SilentlyContinue
$p1=Join-Path $Work 'v1\StoreFlow-InstallTest-0.4.2.exe'
$p2=Join-Path $Work 'v2\StoreFlow-InstallTest-0.4.3.exe'
$nsis=Join-Path $PSScriptRoot 'install\install-test.ps1'
$msi=Join-Path $PSScriptRoot 'install\install-test-msi.ps1'
Step 'nsis-default' { powershell.exe -NoProfile -ExecutionPolicy Bypass -File $nsis -Installer $p1 -InstallDir "$Work\app-default" -TestData "$Work\data-default" -Variant default -UpgradeInstaller $p2 }
Step 'nsis-no-desktop' { powershell.exe -NoProfile -ExecutionPolicy Bypass -File $nsis -Installer $p1 -InstallDir "$Work\app-nodesktop" -TestData "$Work\data-nodesktop" -Variant nodesktop }
$m1=(Get-ChildItem -LiteralPath "$Work\v1" -Filter '*.msi' | Select-Object -First 1).FullName
$m2=(Get-ChildItem -LiteralPath "$Work\v2" -Filter '*.msi' | Select-Object -First 1).FullName
Step 'msi-upgrade' { powershell.exe -NoProfile -ExecutionPolicy Bypass -File $msi -Msi $m1 -InstallDir "$Work\app-msi" -LogDir "$Work\msi-logs" -UpgradeMsi $m2 }
foreach($check in @('nsis-default','nsis-no-desktop','msi-upgrade')) {
  $result=Get-Content -LiteralPath (Join-Path $logs "$check.log") -Raw | ConvertFrom-Json
  if(-not $result.allOk){throw "Installer checks failed: $check"}
}
Write-Output 'NSIS/MSI test-identity installation, upgrade, uninstall and shortcuts: all checks passed'
