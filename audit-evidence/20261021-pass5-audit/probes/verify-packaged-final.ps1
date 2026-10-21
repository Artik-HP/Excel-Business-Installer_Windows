param([string]$Out = "$env:LOCALAPPDATA\Temp\storeflow-pass5-final-20261021")
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
Set-Location -LiteralPath $root
$logs = Join-Path $PSScriptRoot '..\logs\package-verified'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
node audit-evidence/20261021-pass5-audit/probes/fingerprint.cjs (Join-Path $logs 'sources-before.json')
$env:STOREFLOW_PACKAGED_EXE = Join-Path $Out 'win-unpacked\StoreFlow Business Manager.exe'
try {
  npx.cmd --no-install playwright test --reporter=line *> (Join-Path $logs 'ui-packaged.log')
  $uiExit = $LASTEXITCODE
} finally { Remove-Item Env:\STOREFLOW_PACKAGED_EXE -ErrorAction SilentlyContinue }
node audit-evidence/20261021-pass5-audit/probes/fingerprint.cjs (Join-Path $logs 'sources-after.json')
$before = Get-Content -LiteralPath (Join-Path $logs 'sources-before.json') -Raw | ConvertFrom-Json
$after = Get-Content -LiteralPath (Join-Path $logs 'sources-after.json') -Raw | ConvertFrom-Json
$summary = [ordered]@{ uiExit=$uiExit; sourceFingerprint=$after.sha256; sourcesUnchanged=($before.sha256 -eq $after.sha256) }
$summary | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $logs 'summary.json')
if($uiExit -ne 0 -or $before.sha256 -ne $after.sha256) { throw 'Packaged final verification failed' }
node scripts/verify-package.mjs $Out *> (Join-Path $logs 'verify-package.log')
if($LASTEXITCODE -ne 0){throw 'Package/source comparison failed'}
$msi=(Get-ChildItem -LiteralPath $Out -Filter '*.msi' | Select-Object -First 1).FullName
& (Join-Path $PSScriptRoot 'install\msi-inspect.ps1') -Msi $msi | Set-Content -Encoding UTF8 (Join-Path $logs 'msi-structure.json')
Get-ChildItem -LiteralPath $Out -File | Where-Object { $_.Extension -in '.exe','.msi' } | ForEach-Object { [pscustomobject]@{ name=$_.Name; bytes=$_.Length; sha256=(Get-FileHash -LiteralPath $_.FullName).Hash; signature=(Get-AuthenticodeSignature -LiteralPath $_.FullName).Status.ToString() } } | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $logs 'artifacts.json')
Write-Output 'Full packaged UI and package/source verification passed'
