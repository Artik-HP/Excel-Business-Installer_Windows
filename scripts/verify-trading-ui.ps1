param([string]$PackagedExe = "")
$ErrorActionPreference = "Stop"
$qaRoot = Split-Path -Parent $PSScriptRoot
$qaBackup = Join-Path $env:TEMP ("StoreFlow-ui-preserve-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $qaBackup | Out-Null
$qaFiles = @(
  Get-ChildItem -LiteralPath (Join-Path $qaRoot "docs/screenshots") -File
  $auditScreenshot = Join-Path $qaRoot "audit-remediation/evidence/screenshots/workbook.png"
  if (Test-Path -LiteralPath $auditScreenshot) { Get-Item -LiteralPath $auditScreenshot }
)
$qaManifest = @($qaFiles | ForEach-Object {
  $copy = Join-Path $qaBackup ([guid]::NewGuid().ToString("N") + ".png")
  Copy-Item -LiteralPath $_.FullName -Destination $copy
  [pscustomobject]@{ source=$_.FullName; backup=$copy; before=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash }
})
$qaSuffix = if ($PackagedExe) { "packaged" } else { "source" }
$qaEvidence = Join-Path $qaRoot "modernization/evidence"
$qaExit = 1
$qaOldJsonOutput = $env:PLAYWRIGHT_JSON_OUTPUT_FILE
$qaOldPackaged = $env:STOREFLOW_PACKAGED_EXE
# This script captures the regenerated documentation screenshots and restores the originals afterwards,
# so it asks the UI tests to write them to the tracked paths (by default they go to test-results/screenshots).
$qaOldUpdate = $env:STOREFLOW_UPDATE_SCREENSHOTS
$env:STOREFLOW_UPDATE_SCREENSHOTS = "1"
try {
  Set-Location -LiteralPath $qaRoot
  $env:PLAYWRIGHT_JSON_OUTPUT_FILE = Join-Path $qaEvidence ("ui-" + $qaSuffix + "-results.json")
  if ($PackagedExe) {
    $env:STOREFLOW_PACKAGED_EXE = (Resolve-Path -LiteralPath $PackagedExe).Path
    & npx playwright test --reporter=list,json *> (Join-Path $qaEvidence ("ui-" + $qaSuffix + ".log"))
  } else {
    Remove-Item Env:STOREFLOW_PACKAGED_EXE -ErrorAction SilentlyContinue
    & npm run test:ui -- --reporter=list,json *> (Join-Path $qaEvidence ("ui-" + $qaSuffix + ".log"))
  }
  $qaExit = $LASTEXITCODE
} finally {
  $qaGenerated = Join-Path $qaEvidence ("ui-" + $qaSuffix + "-generated")
  New-Item -ItemType Directory -Path $qaGenerated -Force | Out-Null
  foreach ($entry in $qaManifest) {
    if (Test-Path -LiteralPath $entry.source) {
      Copy-Item -LiteralPath $entry.source -Destination (Join-Path $qaGenerated ([IO.Path]::GetFileName($entry.source)))
    }
    Copy-Item -LiteralPath $entry.backup -Destination $entry.source -Force
    $entry | Add-Member -NotePropertyName after -NotePropertyValue (Get-FileHash -LiteralPath $entry.source -Algorithm SHA256).Hash
  }
  $qaManifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $qaEvidence ("screenshots-preserved-" + $qaSuffix + ".json")) -Encoding utf8
  $env:PLAYWRIGHT_JSON_OUTPUT_FILE = $qaOldJsonOutput
  $env:STOREFLOW_PACKAGED_EXE = $qaOldPackaged
  $env:STOREFLOW_UPDATE_SCREENSHOTS = $qaOldUpdate
}
if (@($qaManifest | Where-Object { $_.before -ne $_.after }).Count) { throw "Screenshot preservation failed" }
Write-Output ("UI " + $qaSuffix + " exit " + $qaExit + "; prior screenshots restored byte for byte")
exit $qaExit
