param([string]$CleanWork = "$env:LOCALAPPDATA\Temp\storeflow-clean-pass5-worktree-20261021")
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$tempRoot = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
$targets = @(
  (Join-Path $env:TEMP 'storeflow-pass5-mutations-PDURka'),
  (Join-Path $env:TEMP 'storeflow-pass5-mutations-EYlbpi'),
  (Join-Path $env:TEMP 'storeflow-pass5-installtest-20261021'),
  $CleanWork
)
$results = @()
foreach ($target in $targets) {
  $full = [IO.Path]::GetFullPath($target)
  $leaf = Split-Path $full -Leaf
  if (-not $full.StartsWith($tempRoot,[StringComparison]::OrdinalIgnoreCase) -or $leaf -notmatch '^(storeflow-pass5-mutations-(PDURka|EYlbpi)|storeflow-pass5-installtest-20261021|storeflow-clean-pass5-worktree-20261021)$') { throw "Unsafe cleanup target: $full" }
  if (-not (Test-Path -LiteralPath $full)) { $results += @{path=$full;status='already absent'}; continue }
  $resolved = (Resolve-Path -LiteralPath $full).ProviderPath
  if ($resolved -ine $full) { throw "Unexpected resolved path: $resolved" }
  $active = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($full.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase) })
  if ($active.Count) { throw "Processes still running from $full" }
  $junction = Join-Path $full 'node_modules'
  if (Test-Path -LiteralPath $junction) {
    $item = Get-Item -LiteralPath $junction -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
      $expected = [IO.Path]::GetFullPath((Join-Path $root 'node_modules'))
      $linkTarget = [IO.Path]::GetFullPath([string]$item.Target)
      if ($linkTarget -ine $expected) { throw "Unexpected dependency junction: $linkTarget" }
      # Detach the junction itself, without recursion into the real dependencies.
      Remove-Item -LiteralPath $junction -Force
    }
  }
  Write-Output "Removing verified own temporary directory: $resolved"
  Remove-Item -LiteralPath $resolved -Recurse -Force
  $results += @{path=$resolved;status='removed';absent=(-not (Test-Path -LiteralPath $resolved))}
}
$results | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 (Join-Path $PSScriptRoot '..\logs\temporary-cleanup.json')
Write-Output 'Production packages and every previous audit folder are preserved'
