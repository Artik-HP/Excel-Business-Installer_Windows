$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
Set-Location -LiteralPath $root
$stage=Join-Path $root 'local-work/stages/20261024-next-stage'
$accepted=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'ui-targeted-expanded.json') -Raw | ConvertFrom-Json
if($accepted.stats.expected -ne 5 -or $accepted.stats.unexpected -ne 0 -or $accepted.errors.Count -ne 0){throw 'Targeted UI not accepted'}
$env:STOREFLOW_BUILD_OUT=Join-Path $stage 'artifacts-final'
if(Test-Path -LiteralPath $env:STOREFLOW_BUILD_OUT){throw 'Build output already exists'}
$env:STOREFLOW_SIGN='off'
$env:TEMP=Join-Path $stage 'temp-build';$env:TMP=$env:TEMP
New-Item -ItemType Directory -Path $env:TEMP -Force | Out-Null
$started=[DateTime]::UtcNow.ToString('o')
npm run build:win -- --publish never *> (Join-Path $PSScriptRoot 'build-win.txt')
$code=$LASTEXITCODE
@{exitCode=$code;started=$started;finished=[DateTime]::UtcNow.ToString('o');output=$env:STOREFLOW_BUILD_OUT;publish='never';signing='off'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'build-win-result.json') -Encoding utf8
if($code -ne 0){Get-Content -LiteralPath (Join-Path $PSScriptRoot 'build-win.txt') -Tail 80;exit $code}
node scripts/verify-package.mjs $env:STOREFLOW_BUILD_OUT (Join-Path $stage 'artifacts.json') --local-no-update *> (Join-Path $PSScriptRoot 'package-verification.txt')
if($LASTEXITCODE -ne 0){Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package-verification.txt');exit 1}
node (Join-Path $PSScriptRoot 'strict-package.cjs') *> (Join-Path $PSScriptRoot 'strict-package.txt')
if($LASTEXITCODE -ne 0){Get-Content -LiteralPath (Join-Path $PSScriptRoot 'strict-package.txt');exit 1}
Get-Content -LiteralPath (Join-Path $PSScriptRoot 'build-win.txt') -Tail 16
Get-Content -LiteralPath (Join-Path $PSScriptRoot 'strict-package.txt')
