# Pass 3 (2026-10-20, copy of the pass-2 script): local replacement for the remote CI run (git push is not allowed without a separate permission).
# Re-runs the front half of .github/workflows/build-windows.yml in a CLEAN directory built only from repository content:
#   npm ci -> typecheck -> lint -> unit tests -> (optional) UI tests -> dependency audit -> (optional -Full) build:win + verify-package + packaged tests.
# Mode head      = exactly what `git archive HEAD` contains (what CI would check out for the already pushed commit).
# Mode worktree  = tracked files as they are on disk + untracked files not ignored (what the working tree would commit).
# Nothing in the project folder is modified or deleted; the work directory must not exist yet; the script never removes anything.
# ASCII only on purpose: Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page.
param(
  [Parameter(Mandatory = $true)][ValidateSet('head', 'worktree')][string]$Mode,
  [string]$Work = '',
  [switch]$Ui,
  [switch]$Full
)
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
if (-not $Work) { $Work = Join-Path $env:LOCALAPPDATA "Temp\storeflow-clean-pass5-$Mode-20261021" }
if (Test-Path -LiteralPath $Work) { throw "Work directory already exists, refusing to reuse it: $Work" }
$ev = Join-Path $PSScriptRoot "clean-export-$Mode"
New-Item -ItemType Directory -Force -Path $ev | Out-Null
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$summary = [ordered]@{ mode = $Mode; work = $Work; head = (git -C $root rev-parse --short HEAD) }
function Step($name, [scriptblock]$body) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $global:LASTEXITCODE = 0
  & $body
  $summary[$name] = [ordered]@{ exit = $LASTEXITCODE; seconds = [int]$sw.Elapsed.TotalSeconds }
  $summary | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 (Join-Path $ev 'summary.json')
  "[$([DateTime]::Now.ToString('HH:mm:ss'))] $name exit=$LASTEXITCODE seconds=$([int]$sw.Elapsed.TotalSeconds)"
}
Step 'export' {
  if ($Mode -eq 'head') {
    $zip = Join-Path $env:TEMP 'sf-pass5-clean-head-20261021.zip'
    git -C $root archive --format=zip -o $zip HEAD
    Expand-Archive -LiteralPath $zip -DestinationPath $Work -Force
    Remove-Item -LiteralPath $zip -Force
  } else {
    $files = @(git -C $root ls-files) + @(git -C $root ls-files --others --exclude-standard)
    $n = 0
    foreach ($f in ($files | Sort-Object -Unique)) {
      $src = Join-Path $root $f
      if (-not (Test-Path -LiteralPath $src -PathType Leaf)) { continue }  # tracked but deleted on disk
      $dst = Join-Path $Work $f
      New-Item -ItemType Directory -Force -Path (Split-Path $dst -Parent) | Out-Null
      Copy-Item -LiteralPath $src -Destination $dst -Force
      $n++
    }
    "copied $n files" | Set-Content (Join-Path $ev 'export.log')
  }
}
Set-Location $Work
(Get-ChildItem -Recurse -File | Measure-Object).Count | ForEach-Object { "files in export: $_" } | Set-Content (Join-Path $ev 'export-info.txt')
Test-Path (Join-Path $Work 'package-lock.json') | ForEach-Object { "package-lock.json present: $_" } | Add-Content (Join-Path $ev 'export-info.txt')
# Mimic actions/checkout: an empty repository with the same origin URL (no commit, no network). electron-builder derives its publish
# configuration from the origin remote, which is what makes it write release\latest.yml; without it verify-package fails with
# ENOENT latest.yml (seen in the first worktree run, see clean-export-followup.ps1) - a harness difference, not a product defect.
$origin = (git -C $root remote get-url origin).Trim()
git -C $Work init -q
git -C $Work remote add origin $origin
"empty repository with origin $origin added after the file count" | Add-Content (Join-Path $ev 'export-info.txt')
Step 'npm-ci' { npm ci *> (Join-Path $ev 'npm-ci.log') }
if ($summary['npm-ci'].exit -ne 0) { throw 'npm ci failed; refusing to run with incomplete dependencies' }
Step 'typecheck' { npm run typecheck *> (Join-Path $ev 'typecheck.log') }
Step 'lint' { npm run lint *> (Join-Path $ev 'lint.log') }
Step 'unit' { npx --no-install vitest run *> (Join-Path $ev 'unit.log') }
if ($Ui -or $Full) { Step 'ui-dev' { npm run test:ui *> (Join-Path $ev 'ui-dev.log') } }
Step 'audit-runtime' { npm audit --omit=dev --audit-level=high *> (Join-Path $ev 'audit.log') }
if ($Full) {
  $env:STOREFLOW_BUILD_OUT = ''
  Step 'build-win' { npm run build:win *> (Join-Path $ev 'build-win.log') }
  Step 'verify-package' { node scripts/verify-package.mjs release *> (Join-Path $ev 'verify-package.log') }
  $env:STOREFLOW_PACKAGED_EXE = Join-Path $Work 'release\win-unpacked\StoreFlow Business Manager.exe'
  Step 'ui-packaged' { npx --no-install playwright test --reporter=line *> (Join-Path $ev 'ui-packaged.log') }
  Remove-Item Env:\STOREFLOW_PACKAGED_EXE -ErrorAction SilentlyContinue
  # CI step "Build MSI with standard WiX validation" (builds only; the CI install/upgrade step scripts/verify-release.ps1 is NOT run here:
  # it would install the real product identity over the user's working copy, which is forbidden).
  Step 'audit-msi' { node scripts/audit-msi.cjs (Join-Path $Work 'release-msi') *> (Join-Path $ev 'audit-msi.log') }
}
"CLEAN EXPORT DONE ($Mode) $([DateTime]::Now.ToString('HH:mm:ss'))"

$failedSteps = @($summary.Keys | Where-Object { $summary[$_] -is [System.Collections.IDictionary] -and $summary[$_].Contains('exit') -and $summary[$_].exit -ne 0 })
if ($failedSteps.Count) { throw ('Clean export failed steps: ' + ($failedSteps -join ', ')) }
