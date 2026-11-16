# Pass 3 (2026-10-20): final verification run (copy of the pass-2 script with pass-3 paths) on the FINAL code: gates, UI suite on the dev build, packaging, package checks,
# UI suite on the packaged EXE, artifact hashes. Everything is sequential (UI suites must not run together with builds or other tests).
# Each step logs to its own file and records the exit code and duration in final-run-summary.json.
# ASCII only on purpose: Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page.
param([string]$Out = "$env:LOCALAPPDATA\Temp\storeflow-pass3-final-20261020")
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
Set-Location $root
$ev = Join-Path $PSScriptRoot 'final'
New-Item -ItemType Directory -Force -Path $ev | Out-Null
$summary = [ordered]@{}
function Step($name, [scriptblock]$body) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $global:LASTEXITCODE = 0
  & $body
  $summary[$name] = [ordered]@{ exit = $LASTEXITCODE; seconds = [int]$sw.Elapsed.TotalSeconds }
  $summary | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 (Join-Path $ev 'final-run-summary.json')
  "[$([DateTime]::Now.ToString('HH:mm:ss'))] $name exit=$LASTEXITCODE seconds=$([int]$sw.Elapsed.TotalSeconds)"
}
Remove-Item Env:\STOREFLOW_PACKAGED_EXE -ErrorAction SilentlyContinue
# Fingerprint of the source state the whole run refers to: newest modification time and a SHA-256 over (path, size, hash) of
# src, test, scripts, docs and the package manifests. Compared again at the end: if it differs, the run does NOT describe the final files.
function Get-SourceFingerprint {
  $items = @(Get-ChildItem -LiteralPath (Join-Path $root 'src'), (Join-Path $root 'test'), (Join-Path $root 'scripts'), (Join-Path $root 'docs') -Recurse -File -ErrorAction SilentlyContinue) +
    @(Get-Item -LiteralPath (Join-Path $root 'package.json'), (Join-Path $root 'package-lock.json'), (Join-Path $root 'electron-builder.cjs') -ErrorAction SilentlyContinue)
  # docs/screenshots are overwritten by the UI suite itself and are not source: left out so the comparison stays meaningful
  $items = $items | Where-Object { $_.FullName -notmatch '\\docs\\screenshots\\' }
  $sb = New-Object System.Text.StringBuilder
  foreach ($f in ($items | Sort-Object FullName)) { [void]$sb.AppendLine("$($f.FullName.Substring($root.Length))|$($f.Length)|$((Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash)") }
  $bytes = [Text.Encoding]::UTF8.GetBytes($sb.ToString())
  $hash = ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($bytes))) -replace '-', ''
  $newest = $items | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  [pscustomobject]@{ files = $items.Count; newest = $newest.FullName.Substring($root.Length); newestTime = $newest.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss'); sha256 = $hash }
}
$fpBefore = Get-SourceFingerprint
"HEAD: $(git rev-parse --short HEAD)  branch: $(git rev-parse --abbrev-ref HEAD)  started: $([DateTime]::Now.ToString('yyyy-MM-dd HH:mm:ss'))" | Set-Content (Join-Path $ev 'run-info.txt')
"source fingerprint at start: files=$($fpBefore.files) newest=$($fpBefore.newest) at $($fpBefore.newestTime) sha256=$($fpBefore.sha256)" | Add-Content (Join-Path $ev 'run-info.txt')
(git status --porcelain | Measure-Object -Line).Lines | ForEach-Object { "changed paths (git status --porcelain): $_" } | Add-Content (Join-Path $ev 'run-info.txt')
Step 'typecheck' { npm run typecheck *> (Join-Path $ev 'typecheck.log') }
Step 'lint' { npm run lint *> (Join-Path $ev 'lint.log') }
Step 'unit' { npx vitest run *> (Join-Path $ev 'unit.log') }
Step 'build' { npm run build *> (Join-Path $ev 'build.log') }
Step 'licenses' { npm run licenses *> (Join-Path $ev 'licenses.log') }
Step 'e2e-dev' { npx playwright test --reporter=line *> (Join-Path $ev 'e2e-dev.log') }
$env:STOREFLOW_BUILD_OUT = $Out
Step 'electron-builder' { npx electron-builder --config electron-builder.cjs --win nsis portable msi --x64 *> (Join-Path $ev 'electron-builder.log') }
Step 'verify-package' { node scripts/verify-package.mjs $Out *> (Join-Path $ev 'verify-package.log') }
$exe = Join-Path $Out 'win-unpacked\StoreFlow Business Manager.exe'
Step 'smoke' {
  $o = Join-Path $env:TEMP 'sf-pass3-smoke.out'; $e = Join-Path $env:TEMP 'sf-pass3-smoke.err'
  $p = Start-Process -FilePath $exe -ArgumentList '--smoke' -Wait -PassThru -RedirectStandardOutput $o -RedirectStandardError $e
  $line = Get-Content $o | Where-Object { $_ -match 'STOREFLOW_SMOKE' } | Select-Object -First 1
  if ($line -match 'STOREFLOW_SMOKE\s+(.+\.png)') {
    $png = $Matches[1].Trim()
    $okJson = (Get-Content -LiteralPath (Join-Path (Split-Path $png -Parent) 'smoke.json') -Raw | ConvertFrom-Json).ok
    Copy-Item -LiteralPath $png -Destination (Join-Path $ev 'packaged-smoke.png') -Force
    Remove-Item -LiteralPath (Split-Path $png -Parent) -Recurse -Force -ErrorAction SilentlyContinue
    "smoke ok=$okJson exit=$($p.ExitCode)" | Set-Content (Join-Path $ev 'smoke.log')
    $global:LASTEXITCODE = if ($okJson -eq $true -and $p.ExitCode -eq 0) { 0 } else { 1 }
  } else { "smoke failed: $($p.ExitCode)" | Set-Content (Join-Path $ev 'smoke.log'); $global:LASTEXITCODE = 1 }
}
$env:STOREFLOW_PACKAGED_EXE = $exe
Step 'e2e-packaged' { npx playwright test --reporter=line *> (Join-Path $ev 'e2e-packaged.log') }
Remove-Item Env:\STOREFLOW_PACKAGED_EXE -ErrorAction SilentlyContinue
# Artifact hashes and times (exact files the packaged tests ran against)
Get-ChildItem -LiteralPath $Out -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.exe', '.msi', '.blockmap', '.yml' } |
  ForEach-Object { [pscustomobject]@{ Name = $_.Name; Bytes = $_.Length; Modified = $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss'); SHA256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash } } |
  ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $ev 'artifact-hashes.json')
Get-Item -LiteralPath $exe | ForEach-Object { [pscustomobject]@{ Name = $_.Name; Bytes = $_.Length; Modified = $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss'); SHA256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash } } |
  ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $ev 'unpacked-exe-hash.json')
$fpAfter = Get-SourceFingerprint
"source fingerprint at end:   files=$($fpAfter.files) newest=$($fpAfter.newest) at $($fpAfter.newestTime) sha256=$($fpAfter.sha256)" | Add-Content (Join-Path $ev 'run-info.txt')
"sources unchanged during the run: $($fpBefore.sha256 -eq $fpAfter.sha256)" | Add-Content (Join-Path $ev 'run-info.txt')
"ALL DONE $([DateTime]::Now.ToString('HH:mm:ss'))  sources unchanged: $($fpBefore.sha256 -eq $fpAfter.sha256)"
