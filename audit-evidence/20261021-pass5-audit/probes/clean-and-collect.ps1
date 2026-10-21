param([string]$Work="$env:LOCALAPPDATA\Temp\storeflow-clean-pass5-worktree-20261021",[string]$Out="$env:LOCALAPPDATA\Temp\storeflow-pass5-verified-final-20261021")
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
Set-Location -LiteralPath $root
if(Test-Path -LiteralPath $Out){throw "Refusing to overwrite final artifacts: $Out"}
$logs=Join-Path $PSScriptRoot '..\logs\clean'
New-Item -ItemType Directory -Force -Path $logs|Out-Null
node audit-evidence/20261021-pass5-audit/probes/fingerprint.cjs (Join-Path $logs 'root-before.json')
& (Join-Path $PSScriptRoot 'clean-export-ci.ps1') -Mode worktree -Work $Work -Full
node (Join-Path $Work 'audit-evidence\20261021-pass5-audit\probes\fingerprint.cjs') (Join-Path $logs 'export-after.json')
node audit-evidence/20261021-pass5-audit/probes/fingerprint.cjs (Join-Path $logs 'root-after.json')
$before=Get-Content -LiteralPath (Join-Path $logs 'root-before.json') -Raw|ConvertFrom-Json
$export=Get-Content -LiteralPath (Join-Path $logs 'export-after.json') -Raw|ConvertFrom-Json
$after=Get-Content -LiteralPath (Join-Path $logs 'root-after.json') -Raw|ConvertFrom-Json
if($before.sha256 -ne $after.sha256 -or $after.sha256 -ne $export.sha256){throw 'Clean export/current source fingerprint mismatch'}
node (Join-Path $Work 'audit-evidence\20261021-pass5-audit\probes\toolchain.cjs') > (Join-Path $logs 'toolchain-export.json')
$original="$env:LOCALAPPDATA\Temp\storeflow-pass5-final-20261021\win-unpacked"
$clean=Join-Path $Work 'release\win-unpacked'
$msiClean=Join-Path $Work 'release-msi\win-unpacked'
$comparison=@()
foreach($relative in @('resources\app.asar','StoreFlow Business Manager.exe')){
  $a=(Get-FileHash -LiteralPath (Join-Path $original $relative)).Hash
  $b=(Get-FileHash -LiteralPath (Join-Path $clean $relative)).Hash
  $c=(Get-FileHash -LiteralPath (Join-Path $msiClean $relative)).Hash
  $comparison += [pscustomobject]@{file=$relative;original=$a;clean=$b;msi=$c;originalEqualsClean=($a -eq $b);cleanEqualsMsi=($b -eq $c)}
}
$comparison|ConvertTo-Json|Set-Content -Encoding UTF8 (Join-Path $logs 'binary-comparison.json')
Copy-Item -LiteralPath (Join-Path $Work 'release') -Destination $Out -Recurse
$msi=Get-ChildItem -LiteralPath (Join-Path $Work 'release-msi') -Filter '*.msi'|Select-Object -First 1
if(-not $msi){throw 'Clean MSI missing'}
Copy-Item -LiteralPath $msi.FullName -Destination (Join-Path $Out $msi.Name)
node scripts/verify-package.mjs $Out *> (Join-Path $logs 'verify-final-package.json')
if($LASTEXITCODE -ne 0){throw 'Final package differs from current compiled sources'}
node audit-evidence/20261021-pass5-audit/probes/verify-strict-docs.cjs $Out > (Join-Path $logs 'strict-documents.json')
if($LASTEXITCODE -ne 0){throw 'Final documents differ from sources'}
Get-ChildItem -LiteralPath $Out -File|Where-Object {$_.Extension -in '.exe','.msi'}|ForEach-Object{[pscustomobject]@{name=$_.Name;bytes=$_.Length;sha256=(Get-FileHash -LiteralPath $_.FullName).Hash;signature=(Get-AuthenticodeSignature -LiteralPath $_.FullName).Status.ToString()}}|ConvertTo-Json|Set-Content -Encoding UTF8 (Join-Path $logs 'final-artifacts.json')
@{ok=$true;sourceFingerprint=$after.sha256;out=$Out;work=$Work}|ConvertTo-Json|Set-Content -Encoding UTF8 (Join-Path $logs 'collected.json')
Write-Output "Clean export passed; final artifacts: $Out"
