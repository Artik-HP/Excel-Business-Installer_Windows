# Final verification run on the FINAL code: gates, UI suite on the dev build, packaging, package checks, UI suite on the packaged EXE.
# Everything is sequential (UI suites must not run together with builds or other tests). Each step logs to its own file
# and records the exit code and duration in final-run-summary.json.
param([string]$Out = "$env:LOCALAPPDATA\Temp\storeflow-remediation-final-20261019")
$ErrorActionPreference = 'Continue'
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$ev = "audit-remediation-results\evidence"
$summary = [ordered]@{}
function Step($name, [scriptblock]$body) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $global:LASTEXITCODE = 0
  & $body
  $summary[$name] = [ordered]@{ exit = $LASTEXITCODE; seconds = [int]$sw.Elapsed.TotalSeconds }
  $summary | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 "$ev\final-run-summary.json"
  "[$([DateTime]::Now.ToString('HH:mm:ss'))] $name exit=$LASTEXITCODE seconds=$([int]$sw.Elapsed.TotalSeconds)"
}
Remove-Item Env:\STOREFLOW_PACKAGED_EXE -ErrorAction SilentlyContinue
Step 'typecheck' { npm run typecheck *> "$ev\typecheck-final.log" }
Step 'lint' { npm run lint *> "$ev\lint-final.log" }
Step 'unit' { npx vitest run *> "$ev\unit-final.log" }
Step 'build' { npm run build *> "$ev\build-final.log" }
Step 'e2e-dev' { npx playwright test --reporter=line *> "$ev\e2e-dev-final.log" }
$env:STOREFLOW_BUILD_OUT = $Out
Step 'electron-builder' { npx electron-builder --config electron-builder.cjs --win nsis portable msi --x64 *> "$ev\electron-builder-final.log" }
Step 'verify-package' { node scripts/verify-package.mjs $Out *> "$ev\verify-package-final.log" }
$exe = Join-Path $Out 'win-unpacked\StoreFlow Business Manager.exe'
Step 'smoke' {
  $o = "$env:TEMP\sf-final-smoke.out"; $e = "$env:TEMP\sf-final-smoke.err"
  $p = Start-Process -FilePath $exe -ArgumentList '--smoke' -Wait -PassThru -RedirectStandardOutput $o -RedirectStandardError $e
  $line = Get-Content $o | Where-Object { $_ -match 'STOREFLOW_SMOKE' } | Select-Object -First 1
  if ($line -match 'STOREFLOW_SMOKE\s+(.+\.png)') {
    $png = $Matches[1].Trim()
    $okJson = (Get-Content -LiteralPath (Join-Path (Split-Path $png -Parent) 'smoke.json') -Raw | ConvertFrom-Json).ok
    Copy-Item -LiteralPath $png -Destination "$ev\packaged-smoke-final.png" -Force
    Remove-Item -LiteralPath (Split-Path $png -Parent) -Recurse -Force -ErrorAction SilentlyContinue
    "smoke ok=$okJson exit=$($p.ExitCode)" | Set-Content "$ev\smoke-final.log"
    $global:LASTEXITCODE = if ($okJson -eq $true -and $p.ExitCode -eq 0) { 0 } else { 1 }
  } else { "smoke failed: $($p.ExitCode)" | Set-Content "$ev\smoke-final.log"; $global:LASTEXITCODE = 1 }
}
$env:STOREFLOW_PACKAGED_EXE = $exe
Step 'e2e-packaged' { npx playwright test --reporter=line *> "$ev\e2e-packaged-final.log" }
Remove-Item Env:\STOREFLOW_PACKAGED_EXE -ErrorAction SilentlyContinue
"ALL DONE"
