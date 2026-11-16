$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
Set-Location -LiteralPath $root
$dev=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'ui-dev.json') -Raw | ConvertFrom-Json
if ($dev.stats.expected -ne 175 -or $dev.stats.unexpected -ne 0 -or $dev.stats.skipped -ne 0 -or $dev.errors.Count -ne 0) { throw 'Dev UI is not accepted' }
$stage=Join-Path $root 'local-work/stages/20261023-early-close'
$env:STOREFLOW_BUILD_OUT=Join-Path $stage 'artifacts-final'
if(Test-Path -LiteralPath $env:STOREFLOW_BUILD_OUT) {throw 'Build output already exists'}
$env:STOREFLOW_SIGN='off'
$env:TEMP=Join-Path $stage 'temp-build'
$env:TMP=$env:TEMP
New-Item -ItemType Directory -Path $env:TEMP -Force | Out-Null
$started=[DateTime]::UtcNow.ToString('o')
npm run build:win -- --publish never *> (Join-Path $PSScriptRoot 'build-win.txt')
$buildExit=$LASTEXITCODE
@{started=$started;finished=[DateTime]::UtcNow.ToString('o');exitCode=$buildExit;output=$env:STOREFLOW_BUILD_OUT;signing='off';publish='never'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'build-win-result.json') -Encoding utf8
if($buildExit -ne 0) {Get-Content -LiteralPath (Join-Path $PSScriptRoot 'build-win.txt') -Tail 80;exit $buildExit}
node scripts/verify-package.mjs $env:STOREFLOW_BUILD_OUT (Join-Path $stage 'artifacts.json') --local-no-update *> (Join-Path $PSScriptRoot 'package-verification.txt')
if($LASTEXITCODE -ne 0) {Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package-verification.txt') -Tail 50;exit 1}
node (Join-Path $PSScriptRoot 'strict-package.cjs') *> (Join-Path $PSScriptRoot 'strict-package.txt')
if($LASTEXITCODE -ne 0) {Get-Content -LiteralPath (Join-Path $PSScriptRoot 'strict-package.txt') -Tail 50;exit 1}
Get-Content -LiteralPath (Join-Path $PSScriptRoot 'build-win.txt') -Tail 22
Get-Content -LiteralPath (Join-Path $PSScriptRoot 'strict-package.txt')
