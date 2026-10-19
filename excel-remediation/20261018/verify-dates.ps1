$ErrorActionPreference = 'Stop'
$taskCasesRoot = Join-Path $PSScriptRoot 'native-fixtures'
$taskCases = Get-Content -LiteralPath (Join-Path $taskCasesRoot 'cases.json') -Raw | ConvertFrom-Json
$taskResults = [Collections.Generic.List[object]]::new()
$taskExcel = $null
try {
  $taskExcel = New-Object -ComObject Excel.Application
  $taskExcel.Visible = $false
  $taskExcel.DisplayAlerts = $false
  $taskExcel.EnableEvents = $false
  $taskExcel.AutomationSecurity = 3
  foreach ($taskCase in $taskCases) {
    $taskBook = $null; $taskSheet = $null; $taskCell = $null
    try {
      $taskBook = $taskExcel.Workbooks.Open((Join-Path $taskCasesRoot $taskCase.file), 0, $true)
      $taskSheet = $taskBook.Worksheets.Item(1)
      $taskCell = $taskSheet.Range('B2')
      $taskPass = ($taskCell.Value2 -is [double]) -and ([Math]::Abs($taskCell.Value2 - $taskCase.serial) -lt 0.00000001) -and ($taskBook.Date1904 -eq $taskCase.date1904) -and ($taskCell.Text -eq $taskCase.display)
      $taskResults.Add([pscustomobject]@{file=$taskCase.file; version=$taskExcel.Version; opened=$true; numeric=($taskCell.Value2 -is [double]); value=$taskCell.Value2; expected=$taskCase.serial; date1904=$taskBook.Date1904; display=$taskCell.Text; format=$taskCell.NumberFormat; pass=$taskPass})
    } catch {
      $taskResults.Add([pscustomobject]@{file=$taskCase.file; opened=$false; pass=$false; error=$_.Exception.Message})
    } finally {
      if ($taskCell) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($taskCell) }
      if ($taskSheet) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($taskSheet) }
      if ($taskBook) { $taskBook.Close($false); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($taskBook) }
    }
  }
} finally {
  if ($taskExcel) { $taskExcel.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($taskExcel) }
  $taskResults | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'native-dates.json') -Encoding utf8
}
$taskResults | Group-Object pass | Select-Object Name, Count | Format-Table
if (@($taskResults | Where-Object { -not $_.pass }).Count -gt 0) { exit 1 }
