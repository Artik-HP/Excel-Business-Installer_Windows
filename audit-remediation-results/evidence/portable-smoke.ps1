# Smoke start of the PORTABLE build. The portable wrapper does not forward the child's stdout, so the first attempt in
# post-run.ps1 (which read STOREFLOW_SMOKE from stdout) reported a false failure. Here the run is identified by
# STOREFLOW_SMOKE_RUN_ID, which the program writes into smoke.json in its own temporary data folder (never the working one).
param([string]$Exe = "$env:LOCALAPPDATA\Temp\storeflow-remediation-final-20261019\StoreFlow-Portable-0.4.2.exe")
$ErrorActionPreference = 'Continue'
$ev = $PSScriptRoot
$run = [guid]::NewGuid().ToString('N')
$env:STOREFLOW_SMOKE_RUN_ID = $run
$sw = [Diagnostics.Stopwatch]::StartNew()
$p = Start-Process -FilePath $Exe -ArgumentList '--smoke' -PassThru
$null = $p.Handle
$wrapperExited = $p.WaitForExit(120000)
$found = $null; $info = $null
$deadline = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $deadline -and -not $found) {
  foreach ($d in (Get-ChildItem -LiteralPath $env:TEMP -Directory -Filter 'storeflow-smoke-*' -ErrorAction SilentlyContinue)) {
    $j = Join-Path $d.FullName 'smoke.json'
    if (Test-Path -LiteralPath $j) {
      try { $o = Get-Content -LiteralPath $j -Raw | ConvertFrom-Json; if ($o.runId -eq $run) { $found = $d.FullName; $info = $o } } catch { }
    }
  }
  if (-not $found) { Start-Sleep -Milliseconds 500 }
}
Remove-Item Env:\STOREFLOW_SMOKE_RUN_ID -ErrorAction SilentlyContinue
$result = [ordered]@{ exe = (Split-Path $Exe -Leaf); wrapperExited = $wrapperExited; wrapperExitCode = $(if ($wrapperExited) { $p.ExitCode } else { $null }); seconds = [int]$sw.Elapsed.TotalSeconds; ok = $false }
if ($found) {
  $png = Join-Path $found 'smoke.png'
  $result.ok = ($info.ok -eq $true) -and (Test-Path -LiteralPath $png)
  $result.electron = $info.versions.electron
  if (Test-Path -LiteralPath $png) {
    $result.screenshotBytes = (Get-Item -LiteralPath $png).Length
    Copy-Item -LiteralPath $png -Destination (Join-Path $ev 'portable-smoke-final.png') -Force
  }
  Remove-Item -LiteralPath $found -Recurse -Force -ErrorAction SilentlyContinue
} else { $result.note = 'smoke.json with this run id was not found' }
$result | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $ev 'portable-smoke-final.json')
$result | ConvertTo-Json
