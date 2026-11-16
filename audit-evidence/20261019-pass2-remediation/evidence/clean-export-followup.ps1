# Pass 2 (2026-10-19): follow-up for the clean-export CI replica.
# The first run of clean-export-ci.ps1 (-Mode worktree -Full) failed ONLY at verify-package: release\latest.yml was missing.
# Hypothesis: electron-builder derives its publish config (and therefore writes latest.yml) from the git remote "origin"; a clean export
# has no .git, while actions/checkout (real CI) and the project folder do. This script adds an empty repository with the same origin URL
# (no commit, no network, no push) to the export directory, repeats the packaging step and runs verify-package again.
# Only the temporary export directory is touched. ASCII only on purpose (Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page).
param([string]$Work = "$env:LOCALAPPDATA\Temp\storeflow-clean-worktree-20261019", [string]$Tag = 'worktree')
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$ev = Join-Path $PSScriptRoot "clean-export-$Tag"
if (-not (Test-Path -LiteralPath $Work)) { throw "Export directory not found: $Work" }
$summary = [ordered]@{ work = $Work }
function Stamp($t) { "[$([DateTime]::Now.ToString('HH:mm:ss'))] $t" }
Set-Location $Work
$summary.latestYmlBefore = Test-Path -LiteralPath (Join-Path $Work 'release\latest.yml')
Stamp "latest.yml before: $($summary.latestYmlBefore); .git present: $(Test-Path -LiteralPath (Join-Path $Work '.git'))"
if (-not (Test-Path -LiteralPath (Join-Path $Work '.git'))) {
  $origin = (git -C $root remote get-url origin).Trim()
  git init -q
  git remote add origin $origin
  Stamp "empty repository created with origin $origin (no commit, no fetch)"
}
$env:STOREFLOW_BUILD_OUT = ''
$sw = [Diagnostics.Stopwatch]::StartNew()
npx electron-builder --config electron-builder.cjs --win nsis portable --x64 *> (Join-Path $ev 'followup-electron-builder.log')
$summary.electronBuilderExit = $LASTEXITCODE
Stamp "electron-builder exit=$LASTEXITCODE seconds=$([int]$sw.Elapsed.TotalSeconds)"
$summary.latestYmlAfter = Test-Path -LiteralPath (Join-Path $Work 'release\latest.yml')
Stamp "latest.yml after: $($summary.latestYmlAfter)"
$sw.Restart()
node scripts/verify-package.mjs release *> (Join-Path $ev 'followup-verify-package.log')
$summary.verifyPackageExit = $LASTEXITCODE
Stamp "verify-package exit=$LASTEXITCODE seconds=$([int]$sw.Elapsed.TotalSeconds)"
$summary | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $ev 'followup-summary.json')
"FOLLOW-UP DONE"
