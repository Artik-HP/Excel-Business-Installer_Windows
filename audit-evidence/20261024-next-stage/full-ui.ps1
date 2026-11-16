$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
Set-Location -LiteralPath $root
$stage=Join-Path $root 'local-work/stages/20261024-next-stage'
$build=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'build-win-result.json') -Raw | ConvertFrom-Json
$strict=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'strict-package.json') -Raw | ConvertFrom-Json
if($build.exitCode -ne 0 -or -not $strict.ok){throw 'Package is not accepted'}
foreach($mode in @('dev','packaged')){
  $env:TEMP=Join-Path $stage "temp-ui-$mode";$env:TMP=$env:TEMP
  New-Item -ItemType Directory -Path $env:TEMP -Force | Out-Null
  $env:STOREFLOW_SCREENSHOT_DIR=Join-Path $stage "screenshots-$mode"
  $env:PLAYWRIGHT_JSON_OUTPUT_NAME=Join-Path $PSScriptRoot "ui-$mode.json"
  Remove-Item Env:STOREFLOW_UPDATE_SCREENSHOTS -ErrorAction SilentlyContinue
  if($mode -eq 'packaged'){$env:STOREFLOW_PACKAGED_EXE=Join-Path $stage 'artifacts-final/win-unpacked/StoreFlow Business Manager.exe'}
  else{Remove-Item Env:STOREFLOW_PACKAGED_EXE -ErrorAction SilentlyContinue}
  npx playwright test --workers=1 --output="$stage/ui-$mode" --reporter=list,json *> (Join-Path $PSScriptRoot "ui-$mode.txt")
  $code=$LASTEXITCODE
  @{mode=$mode;exitCode=$code;finished=[DateTime]::UtcNow.ToString('o');workers=1} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $PSScriptRoot "ui-$mode-result.json") -Encoding utf8
  if($code -ne 0){Get-Content -LiteralPath (Join-Path $PSScriptRoot "ui-$mode.txt") -Tail 90;exit $code}
  $result=Get-Content -LiteralPath $env:PLAYWRIGHT_JSON_OUTPUT_NAME -Raw | ConvertFrom-Json
  if($result.stats.unexpected -ne 0 -or $result.stats.flaky -ne 0 -or $result.errors.Count -ne 0){throw 'UI report is not clean'}
}
& (Join-Path $PSScriptRoot 'native-close.ps1') *> (Join-Path $PSScriptRoot 'native-close.txt')
if(-not $?){Get-Content -LiteralPath (Join-Path $PSScriptRoot 'native-close.txt') -Tail 60;exit 1}
& .\SELECT_STOREFLOW_BUILD.ps1 -Bundle 'local-work/stages/20261024-next-stage/artifacts-final' -Manifest 'local-work/stages/20261024-next-stage/artifacts.json' -Check *> (Join-Path $PSScriptRoot 'new-selection-check.txt')
if(-not $?){Get-Content -LiteralPath (Join-Path $PSScriptRoot 'new-selection-check.txt');exit 1}
$running=@(Get-CimInstance Win32_Process -Filter "Name='StoreFlow Business Manager.exe'")
if($running.Count -eq 0){
  & .\SELECT_STOREFLOW_BUILD.ps1 -Bundle 'local-work/stages/20261024-next-stage/artifacts-final' -Manifest 'local-work/stages/20261024-next-stage/artifacts.json' *> (Join-Path $PSScriptRoot 'final-selection-applied.txt')
  if(-not $?){Get-Content -LiteralPath (Join-Path $PSScriptRoot 'final-selection-applied.txt');exit 1}
}else{@{applied=$false;reason='User StoreFlow is running; preserve it';pids=@($running.ProcessId)} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'final-selection-deferred.json') -Encoding utf8}
& .\OPEN_STOREFLOW.ps1 -Check *> (Join-Path $PSScriptRoot 'final-launcher-main.txt')
if(-not $?){exit 1}
& .\OPEN_STOREFLOW.ps1 -Example -Check *> (Join-Path $PSScriptRoot 'final-launcher-example.txt')
if(-not $?){exit 1}
node scripts/storeflow-source-snapshot.cjs --check local-work/archives/20261024-next-stage-final *> (Join-Path $PSScriptRoot 'source-recheck.txt')
if($LASTEXITCODE -ne 0){Get-Content -LiteralPath (Join-Path $PSScriptRoot 'source-recheck.txt');exit 1}
node (Join-Path $PSScriptRoot 'boundary.cjs') *> (Join-Path $PSScriptRoot 'boundary-final.txt')
if($LASTEXITCODE -ne 0){Get-Content -LiteralPath (Join-Path $PSScriptRoot 'boundary-final.txt');exit 1}
Get-Content -LiteralPath (Join-Path $PSScriptRoot 'ui-dev.txt') -Tail 3
Get-Content -LiteralPath (Join-Path $PSScriptRoot 'ui-packaged.txt') -Tail 4
Get-Content -LiteralPath (Join-Path $PSScriptRoot 'boundary-final.txt')
