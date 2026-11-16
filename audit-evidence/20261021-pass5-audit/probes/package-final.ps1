param([string]$Out = "$env:LOCALAPPDATA\Temp\storeflow-pass5-final-20261021")
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
Set-Location -LiteralPath $root
$logs = Join-Path $PSScriptRoot '..\logs\package'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
if (Test-Path -LiteralPath $Out) { throw "Refusing to reuse artifact directory: $Out" }
$summary = [ordered]@{}
function Step([string]$Name, [scriptblock]$Body) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  & $Body *> (Join-Path $logs "$Name.log")
  $code = $LASTEXITCODE
  $summary[$Name] = @{ exit = $code; seconds = [int]$sw.Elapsed.TotalSeconds }
  $summary | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 (Join-Path $logs 'summary.json')
  Write-Output "$Name exit=$code elapsed=$([int]$sw.Elapsed.TotalSeconds)s"
  if ($code -ne 0) { throw "Gate failed: $Name" }
}
node audit-evidence/20261021-pass5-audit/probes/fingerprint.cjs (Join-Path $logs 'sources-before.json')
$env:STOREFLOW_BUILD_OUT = $Out
Step 'build-win' { npm.cmd run build:win }
Step 'msi' { npx.cmd electron-builder --config electron-builder.cjs --win msi --x64 }
Step 'verify-package' { node scripts/verify-package.mjs $Out }
$exe = Join-Path $Out 'win-unpacked\StoreFlow Business Manager.exe'
Step 'smoke-unpacked' { node scripts/smoke.mjs $exe }
Step 'smoke-portable' { node scripts/smoke.mjs (Join-Path $Out 'StoreFlow-Portable-0.4.2.exe') }
$env:STOREFLOW_PACKAGED_EXE = $exe
try { Step 'ui-packaged' { npx.cmd playwright test --reporter=line } }
finally { Remove-Item Env:\STOREFLOW_PACKAGED_EXE -ErrorAction SilentlyContinue }
node audit-evidence/20261021-pass5-audit/probes/fingerprint.cjs (Join-Path $logs 'sources-after.json')
$before = Get-Content -LiteralPath (Join-Path $logs 'sources-before.json') -Raw | ConvertFrom-Json
$after = Get-Content -LiteralPath (Join-Path $logs 'sources-after.json') -Raw | ConvertFrom-Json
if ($before.sha256 -ne $after.sha256) { throw 'Sources changed while packaging/testing' }
Get-ChildItem -LiteralPath $Out -File | Where-Object { $_.Extension -in '.exe','.msi','.yml' } | ForEach-Object { [pscustomobject]@{ name=$_.Name; bytes=$_.Length; sha256=(Get-FileHash -LiteralPath $_.FullName).Hash; signature=(Get-AuthenticodeSignature -LiteralPath $_.FullName).Status.ToString() } } | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $logs 'artifacts.json')
Write-Output 'Production packages verified; source fingerprint unchanged'
