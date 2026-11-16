$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
Set-Location -LiteralPath $root
$built=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'build-win-result.json') -Raw | ConvertFrom-Json
$strict=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'strict-package.json') -Raw | ConvertFrom-Json
if($built.exitCode -ne 0 -or -not $strict.ok) {throw 'Package is not accepted'}
$stage=Join-Path $root 'local-work/stages/20261023-early-close'
$env:TEMP=Join-Path $stage 'temp-packaged'
$env:TMP=$env:TEMP
New-Item -ItemType Directory -Path $env:TEMP -Force | Out-Null
$env:STOREFLOW_PACKAGED_EXE=Join-Path $stage 'artifacts-final/win-unpacked/StoreFlow Business Manager.exe'
$env:STOREFLOW_SCREENSHOT_DIR=Join-Path $stage 'screenshots-packaged'
$env:PLAYWRIGHT_JSON_OUTPUT_NAME=Join-Path $PSScriptRoot 'ui-packaged.json'
Remove-Item Env:STOREFLOW_UPDATE_SCREENSHOTS -ErrorAction SilentlyContinue
npx playwright test --workers=1 --output="$stage/ui-packaged" --reporter=list,json *> (Join-Path $PSScriptRoot 'ui-packaged.txt')
$uiExit=$LASTEXITCODE
@{exitCode=$uiExit;exe=$env:STOREFLOW_PACKAGED_EXE;workers=1;finished=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'ui-packaged-result.json') -Encoding utf8
if($uiExit -ne 0) {Get-Content -LiteralPath (Join-Path $PSScriptRoot 'ui-packaged.txt') -Tail 80;exit $uiExit}
& (Join-Path $PSScriptRoot 'native-close.ps1') *> (Join-Path $PSScriptRoot 'native-close.txt')
if(-not $?) {Get-Content -LiteralPath (Join-Path $PSScriptRoot 'native-close.txt') -Tail 50;exit 1}
& .\SELECT_STOREFLOW_BUILD.ps1 -Bundle 'local-work/stages/20261023-early-close/artifacts-final' -Manifest 'local-work/stages/20261023-early-close/artifacts.json' -Check *> (Join-Path $PSScriptRoot 'selection-check.txt')
if(-not $?) {Get-Content -LiteralPath (Join-Path $PSScriptRoot 'selection-check.txt') -Tail 50;exit 1}
node scripts/storeflow-source-snapshot.cjs --check local-work/archives/20261023-early-close-final *> (Join-Path $PSScriptRoot 'source-recheck.txt')
if($LASTEXITCODE -ne 0) {Get-Content -LiteralPath (Join-Path $PSScriptRoot 'source-recheck.txt');exit 1}
node (Join-Path $PSScriptRoot 'boundary.cjs') *> (Join-Path $PSScriptRoot 'boundary-final.txt')
if($LASTEXITCODE -ne 0) {Get-Content -LiteralPath (Join-Path $PSScriptRoot 'boundary-final.txt');exit 1}
Get-Content -LiteralPath (Join-Path $PSScriptRoot 'ui-packaged.txt') -Tail 8
Get-Content -LiteralPath (Join-Path $PSScriptRoot 'native-close.txt')
