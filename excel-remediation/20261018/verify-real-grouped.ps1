$ErrorActionPreference = 'Stop'
$taskCase = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'real-grouped.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $taskCase.passed) { throw 'Real grouped preparation did not pass' }
$taskExcel = $null; $taskBook = $null; $taskSheet = $null; $taskProduct = $null; $taskTotal = $null
try {
  $taskExcel = New-Object -ComObject Excel.Application
  $taskExcel.Visible = $false; $taskExcel.DisplayAlerts = $false; $taskExcel.EnableEvents = $false; $taskExcel.AutomationSecurity = 3
  $taskBook = $taskExcel.Workbooks.Open($taskCase.output, 0, $true)
  $taskSheet = $taskBook.Worksheets.Item($taskCase.sheet)
  $taskProduct = $taskSheet.Range($taskCase.productCell); $taskTotal = $taskSheet.Range($taskCase.totalCell)
  $taskResult = [pscustomobject]@{ version=$taskExcel.Version; opened=$true; readOnly=$taskBook.ReadOnly; productCell=$taskCase.productCell; product=$taskProduct.Value2; totalCell=$taskCase.totalCell; total=$taskTotal.Value2; passed=(($taskProduct.Value2 -eq $taskCase.expectedProduct) -and ($taskTotal.Value2 -eq $taskCase.expectedTotal)) }
  $taskResult | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'native-real-grouped.json') -Encoding utf8
  $taskResult | Format-List
  if (-not $taskResult.passed) { throw 'Native grouped totals mismatch' }
} finally {
  if ($taskTotal) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($taskTotal) }
  if ($taskProduct) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($taskProduct) }
  if ($taskSheet) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($taskSheet) }
  if ($taskBook) { $taskBook.Close($false); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($taskBook) }
  if ($taskExcel) { $taskExcel.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($taskExcel) }
}
