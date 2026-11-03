param([Parameter(Mandatory=$true)][string]$Executable, [Parameter(Mandatory=$true)][ValidateSet('unpacked','portable')][string]$Label)
$ErrorActionPreference='Stop'
$target=(Resolve-Path -LiteralPath $Executable).Path
$stage=(Resolve-Path -LiteralPath $PSScriptRoot).Path
if(-not $target.StartsWith((Join-Path $stage 'artifacts-release')+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'Smoke target must be the current candidate in this stage' }
$temp=Join-Path $stage ('smoke-'+$Label)
New-Item -ItemType Directory -Path $temp -Force | Out-Null
$previousTemp=$env:TEMP; $previousTmp=$env:TMP; $previousNode=$env:ELECTRON_RUN_AS_NODE
$runId=[guid]::NewGuid().ToString()
try {
  $env:TEMP=$temp; $env:TMP=$temp; $env:STOREFLOW_SMOKE_RUN_ID=$runId
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  $stdout=Join-Path $stage ('smoke-'+$Label+'.stdout.log'); $stderr=Join-Path $stage ('smoke-'+$Label+'.stderr.log')
  $process=Start-Process -FilePath $target -ArgumentList '--smoke' -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  # Windows PowerShell 5.1 leaves ExitCode empty after WaitForExit(timeout) unless the handle is opened first.
  $null=$process.Handle
  if(-not $process.WaitForExit(45000)) {
    $null=$process.CloseMainWindow()
    if(-not $process.WaitForExit(5000)) { Stop-Process -Id $process.Id -ErrorAction SilentlyContinue }
    throw 'Owned smoke process timed out'
  }
  $records=@(Get-ChildItem -LiteralPath $temp -Filter smoke.json -File -Recurse | ForEach-Object { $record=Get-Content -LiteralPath $_.FullName -Raw | ConvertFrom-Json; if($record.runId -eq $runId) { [pscustomobject]@{path=$_.FullName;record=$record} } })
  if($process.ExitCode -ne 0 -or $records.Count -ne 1 -or -not $records[0].record.ok) { throw ('Smoke failed; inspect smoke-'+$Label+' stdout/stderr') }
  $result=[pscustomobject]@{ok=$true;label=$Label;executable=$target;exitCode=$process.ExitCode;runId=$runId;receipt=$records[0].path;isolatedTemp=$temp}
  $result | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $stage ('smoke-'+$Label+'.json')) -Encoding utf8
  $result | Select-Object ok,label,exitCode | ConvertTo-Json -Compress
} finally {
  $env:TEMP=$previousTemp; $env:TMP=$previousTmp; $env:ELECTRON_RUN_AS_NODE=$previousNode
  Remove-Item Env:STOREFLOW_SMOKE_RUN_ID -ErrorAction SilentlyContinue
}
