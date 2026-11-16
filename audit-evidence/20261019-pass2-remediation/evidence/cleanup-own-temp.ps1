# Pass 2 (2026-10-19): remove ONLY the temporary folders created by this pass (explicit list, no wildcards), after the results are recorded.
# Kept on purpose: storeflow-pass2-final-20261019 (final installers and win-unpacked; their hashes are cited in 03-VERIFICATION.md).
# Guard: every path must be a direct child of %LOCALAPPDATA%\Temp, must exist and must not be a reparse point (junction/symlink).
# ASCII only on purpose (Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page).
param([string[]]$Only = @())
$ErrorActionPreference = 'Continue'
$temp = (Resolve-Path (Join-Path $env:LOCALAPPDATA 'Temp')).Path
$names = @(
  'storeflow-clean-head-20261019',
  'storeflow-clean-head-full-20261019',
  'storeflow-clean-worktree-20261019',
  'storeflow-pass2-installtest-20261019',
  'storeflow-pass2-msitest-20261019',
  'sf-metrics-bench-100000',
  'sf-crawl2-wNOX9f',
  'sf-metrics-9otole', 'sf-metrics-Ly4ZeF', 'sf-metrics-ywrAOv',
  'sf-decision-C8kuPU', 'sf-decision-hq2YcN', 'sf-decision-larIrm', 'sf-decision-Mpkioy',
  'sf-decision-qPjwVC', 'sf-decision-wLHjHX', 'sf-decision-y0JB42', 'sf-decision-z9jKcN',
  'storeflow-smoke-18AyLY'
)
# -Only replaces the default list (second cleanup at the end of the pass: A/B benchmark exports and leftovers of failed probes)
if ($Only.Count -gt 0) { $names = $Only }
$report = @()
foreach ($name in $names) {
  $path = Join-Path $temp $name
  $entry = [ordered]@{ name = $name; existed = $false; removed = $false; note = '' }
  if (-not (Test-Path -LiteralPath $path)) { $entry.note = 'not found'; $report += $entry; continue }
  $entry.existed = $true
  $item = Get-Item -LiteralPath $path -Force
  if (-not $item.PSIsContainer) { $entry.note = 'not a directory, skipped'; $report += $entry; continue }
  if ((Split-Path -Parent $item.FullName) -ne $temp) { $entry.note = 'parent is not Temp, skipped'; $report += $entry; continue }
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { $entry.note = 'reparse point, skipped'; $report += $entry; continue }
  cmd.exe /c "rmdir /s /q `"$($item.FullName)`"" | Out-Null
  $entry.removed = -not (Test-Path -LiteralPath $path)
  if (-not $entry.removed) { $entry.note = 'still present after rmdir (a file may be in use)' }
  $report += $entry
}
$report | ConvertTo-Json -Depth 3
