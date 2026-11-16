$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$ev = Split-Path $PSScriptRoot -Parent
$stage = Join-Path $root ('local-work/stages/' + (Split-Path $ev -Leaf))
$work = Join-Path $stage 'x'
$out = Join-Path $stage 'artifacts-final'
if (Test-Path -LiteralPath $out) { throw 'Artifacts exist' }
Set-Location -LiteralPath $work
$env:TEMP = Join-Path $root 'local-work/stages/ca175440/t'
$env:TMP = $env:TEMP
$env:STOREFLOW_BUILD_OUT = $out
$env:STOREFLOW_SIGN = 'off'
Remove-Item Env:STOREFLOW_UPDATE_SCREENSHOTS -ErrorAction SilentlyContinue
Remove-Item Env:STOREFLOW_PACKAGED_EXE -ErrorAction SilentlyContinue
$summary = @()
function Step([string]$Name, [scriptblock]$Body) {
  $log = Join-Path $ev ('logs/clean-' + $Name + '.txt')
  if (Test-Path -LiteralPath $log) { throw 'Refusing to overwrite log' }
  $started = [DateTime]::UtcNow.ToString('o')
  $global:LASTEXITCODE = 0
  & $Body *> $log
  $code = $LASTEXITCODE
  $script:summary += @{name=$Name;exitCode=$code;started=$started;finished=[DateTime]::UtcNow.ToString('o');log=$log}
  $script:summary | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $ev 'logs/clean-short-summary.json') -Encoding utf8
  Write-Output "$Name exit=$code"
  if ($code -ne 0) { Get-Content -LiteralPath $log -Tail 60; exit $code }
}
$env:STOREFLOW_SCREENSHOT_DIR = Join-Path $stage 'screenshots-u04-repeat'
$env:PLAYWRIGHT_JSON_OUTPUT_NAME = Join-Path $ev 'logs/ui-u04-repeat.json'
Step 'ui-u04-repeat' { node node_modules/@playwright/test/cli.js test test/ui/excel-audit-regressions.spec.ts --grep 'U04 renaming' --repeat-each=5 --workers=1 "--output=$stage/ui-u04-repeat" '--reporter=list,json' }
$ui = Get-Content -LiteralPath $env:PLAYWRIGHT_JSON_OUTPUT_NAME -Raw | ConvertFrom-Json
if ($ui.stats.unexpected -ne 0 -or $ui.stats.flaky -ne 0 -or $ui.errors.Count -ne 0) { throw 'Targeted UI report rejected' }
$env:STOREFLOW_SCREENSHOT_DIR = Join-Path $stage 'screenshots-dev-final'
$env:PLAYWRIGHT_JSON_OUTPUT_NAME = Join-Path $ev 'logs/ui-dev-final.json'
Step 'ui-dev-final' { node node_modules/@playwright/test/cli.js test --workers=1 "--output=$stage/ui-dev-final" '--reporter=list,json' }
$ui = Get-Content -LiteralPath $env:PLAYWRIGHT_JSON_OUTPUT_NAME -Raw | ConvertFrom-Json
if ($ui.stats.unexpected -ne 0 -or $ui.stats.flaky -ne 0 -or $ui.errors.Count -ne 0) { throw 'UI report rejected' }
Step 'builder' { npx electron-builder --config electron-builder.cjs --win nsis portable msi --x64 --publish never }
Step 'verify-package' { node scripts/verify-package.mjs $out (Join-Path $stage 'artifacts.json') --local-no-update }
$env:STOREFLOW_PACKAGED_EXE = Join-Path $out 'win-unpacked/StoreFlow Business Manager.exe'
$env:STOREFLOW_SCREENSHOT_DIR = Join-Path $stage 'screenshots-packaged'
$env:PLAYWRIGHT_JSON_OUTPUT_NAME = Join-Path $ev 'logs/ui-packaged.json'
Step 'ui-packaged' { node node_modules/@playwright/test/cli.js test --workers=1 "--output=$stage/ui-packaged" '--reporter=list,json' }
$ui = Get-Content -LiteralPath $env:PLAYWRIGHT_JSON_OUTPUT_NAME -Raw | ConvertFrom-Json
if ($ui.stats.unexpected -ne 0 -or $ui.stats.flaky -ne 0 -or $ui.errors.Count -ne 0) { throw 'Packaged UI report rejected' }
Remove-Item Env:STOREFLOW_PACKAGED_EXE -ErrorAction SilentlyContinue
Set-Location -LiteralPath $stage
Step 'portable-smoke' { node (Join-Path $work 'scripts/smoke.mjs') (Join-Path $out 'StoreFlow-Portable-0.4.3.exe') }
Step 'unpacked-smoke' { node (Join-Path $work 'scripts/smoke.mjs') (Join-Path $out 'win-unpacked/StoreFlow Business Manager.exe') }
Write-Output 'Clean local pipeline completed; installer execution was excluded.'
