param([string]$Phase = 'baseline')
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
Set-Location -LiteralPath $root
$logs = Join-Path $PSScriptRoot '..\logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$results = @()
foreach ($gate in @('typecheck', 'lint', 'test')) {
  $timer = [Diagnostics.Stopwatch]::StartNew()
  & npm.cmd run $gate *> (Join-Path $logs "$Phase-$gate.log")
  $code = $LASTEXITCODE
  $results += [pscustomobject]@{ gate = $gate; exit = $code; seconds = [math]::Round($timer.Elapsed.TotalSeconds, 1) }
  $results | ConvertTo-Json -AsArray | Set-Content -Encoding utf8 (Join-Path $logs "$Phase-gates.json")
  Write-Output "$Phase $gate exit=$code elapsed=$([int]$timer.Elapsed.TotalSeconds)s"
}
if (@($results | Where-Object { $_.exit -ne 0 }).Count) { exit 1 }
