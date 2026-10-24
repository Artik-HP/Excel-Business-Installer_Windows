param([switch]$Example, [switch]$Check)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'Stop'
$selectionLock = $null
try {
  . (Join-Path $PSScriptRoot 'scripts/storeflow-local.ps1')
  if (-not $Check) { $selectionLock = Enter-StoreFlowSelectionLock $PSScriptRoot }
  $configuration = Read-StoreFlowConfiguration $PSScriptRoot
  $selection = Test-StoreFlowSelection -Root $PSScriptRoot -Configuration $configuration -Example:$Example
  if ($Check) { $selection | ConvertTo-Json; return }
  $previousTestData = $env:STOREFLOW_TEST_DATA
  $previousRunAsNode = $env:ELECTRON_RUN_AS_NODE
  try {
    $env:STOREFLOW_TEST_DATA = $selection.profile
    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    $started = Start-Process -FilePath $selection.exe -ArgumentList '--verify' -WorkingDirectory $PSScriptRoot -WindowStyle Normal -PassThru
  } finally {
    $env:STOREFLOW_TEST_DATA = $previousTestData
    $env:ELECTRON_RUN_AS_NODE = $previousRunAsNode
  }
  $record = [ordered]@{ startedAt = [DateTime]::UtcNow.ToString('o'); pid = $started.Id; exe = $selection.exe; profile = $selection.profile; example = [bool]$Example }
  $recordFile = Resolve-StoreFlowPath -Root $PSScriptRoot -Relative 'local-work/last-launch.json' -Kind File -AllowMissing
  [IO.File]::WriteAllText($recordFile, ($record | ConvertTo-Json), [Text.UTF8Encoding]::new($true))
} catch {
  $message = $_.Exception.Message
  $detail = ($_ | Out-String) + $_.ScriptStackTrace
  if (Get-Command Show-StoreFlowLaunchError -ErrorAction SilentlyContinue) {
    Show-StoreFlowLaunchError -Root $PSScriptRoot -Message $message -Detail $detail -Check:$Check
  } else { Write-Error $message -ErrorAction Continue }
  exit 1
} finally { if ($selectionLock) { $selectionLock.Dispose() } }
