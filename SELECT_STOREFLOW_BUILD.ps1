[CmdletBinding(DefaultParameterSetName = 'Select')]
param(
  [Parameter(Mandatory = $true, ParameterSetName = 'Select')][string]$Bundle,
  [Parameter(Mandatory = $true, ParameterSetName = 'Select')][string]$Manifest,
  [Parameter(Mandatory = $true, ParameterSetName = 'Previous')][switch]$Previous,
  [switch]$Check
)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'Stop'
$selectionLock = $null
$temporaryFile = $null
try {
  . (Join-Path $PSScriptRoot 'scripts/storeflow-local.ps1')
  if (-not $Check) { $selectionLock = Enter-StoreFlowSelectionLock $PSScriptRoot }
  $current = Read-StoreFlowConfiguration $PSScriptRoot
  $target = $current | ConvertTo-Json -Depth 32 | ConvertFrom-Json
  if ($Previous) {
    $history = Resolve-StoreFlowPath -Root $PSScriptRoot -Relative 'local-work/selection-history' -Kind Directory
    $previousFile = Get-ChildItem -LiteralPath $history -Filter '*.json' -File | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $previousFile) { throw 'Предыдущий выбор сборки ещё не сохранён' }
    $old = Read-StoreFlowConfiguration -Root $PSScriptRoot -Relative (Get-StoreFlowRelativePath $PSScriptRoot $previousFile.FullName)
    $target.bundle = $old.bundle
    $target.manifest = $old.manifest
  } else {
    $target.bundle = $Bundle
    $target.manifest = $Manifest
  }
  $selection = Test-StoreFlowSelection -Root $PSScriptRoot -Configuration $target -AllManifestFiles
  $target.bundle = Get-StoreFlowRelativePath $PSScriptRoot $selection.bundle
  $target.manifest = Get-StoreFlowRelativePath $PSScriptRoot $selection.manifest
  $changed = $current.bundle.Replace('\', '/') -ne $target.bundle -or $current.manifest.Replace('\', '/') -ne $target.manifest
  $backupRelative = $null
  if (-not $Check -and $changed) {
    Assert-StoreFlowClosed $PSScriptRoot
    $history = Resolve-StoreFlowPath -Root $PSScriptRoot -Relative 'local-work/selection-history' -Kind Directory -AllowMissing
    if (-not (Test-Path -LiteralPath $history)) { $null = New-Item -ItemType Directory -Path $history }
    $name = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffffffZ') + '-' + [Guid]::NewGuid().ToString('N')
    $backupRelative = 'local-work/selection-history/' + $name + '.json'
    $backup = Resolve-StoreFlowPath -Root $PSScriptRoot -Relative $backupRelative -Kind File -AllowMissing
    $temporaryFile = Resolve-StoreFlowPath -Root $PSScriptRoot -Relative ('local-work/.CURRENT-' + $name + '.tmp') -Kind File -AllowMissing
    $currentFile = Resolve-StoreFlowPath -Root $PSScriptRoot -Relative 'local-work/CURRENT.json' -Kind File
    [IO.File]::WriteAllText($temporaryFile, (($target | ConvertTo-Json -Depth 32) + "`r`n"), [Text.UTF8Encoding]::new($false))
    # NTFS replaces the selection and saves its previous bytes in one operation.
    [IO.File]::Replace($temporaryFile, $currentFile, $backup)
    $temporaryFile = $null
  }
  [ordered]@{ checkOnly = [bool]$Check; changed = $changed; applied = (-not $Check -and $changed); backup = $backupRelative; selection = $selection; note = 'Меняется только выбор комплекта. Профили и их данные не откатываются.' } | ConvertTo-Json -Depth 6
} catch {
  Write-Error $_.Exception.Message -ErrorAction Continue
  exit 1
} finally {
  if ($temporaryFile -and [IO.File]::Exists($temporaryFile)) { [IO.File]::Delete($temporaryFile) }
  if ($selectionLock) { $selectionLock.Dispose() }
}
