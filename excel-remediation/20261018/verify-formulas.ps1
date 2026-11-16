$ErrorActionPreference='Stop'
$compatExcel=$null
$compatResults=[Collections.Generic.List[object]]::new()
try {
  $compatExcel=New-Object -ComObject Excel.Application
  $compatExcel.Visible=$false;$compatExcel.DisplayAlerts=$false;$compatExcel.EnableEvents=$false;$compatExcel.AutomationSecurity=3
  $compatCases=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'native-profile-cases.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $compatCases += [pscustomobject]@{file='ui-formula-copy.xlsx';cell='D2';expected=7;profile='2007, actual UI export'}
  foreach($compatCase in $compatCases){
    $compatBook=$null;$compatSheet=$null
    try {
      $compatBook=$compatExcel.Workbooks.Open((Join-Path $PSScriptRoot $compatCase.file),0,$true)
      $compatSheet=$compatBook.Worksheets.Item(1)
      $compatExcel.CalculateFullRebuild()
      $compatValue=$compatSheet.Range($compatCase.cell).Value2
      $compatResults.Add([pscustomobject]@{file=$compatCase.file;profile=$compatCase.profile;actualExcelVersion=$compatExcel.Version;opened=$true;formula=$compatSheet.Range($compatCase.cell).Formula;value=$compatValue;expected=$compatCase.expected;passed=($compatValue -eq $compatCase.expected)})
    } catch {$compatResults.Add([pscustomobject]@{file=$compatCase.file;opened=$false;passed=$false;error=$_.Exception.Message})}
    finally {if($null -ne $compatSheet){[Runtime.InteropServices.Marshal]::ReleaseComObject($compatSheet)|Out-Null};if($null -ne $compatBook){$compatBook.Close($false);[Runtime.InteropServices.Marshal]::ReleaseComObject($compatBook)|Out-Null}}
  }
} finally {if($null -ne $compatExcel){$compatExcel.Quit();[Runtime.InteropServices.Marshal]::ReleaseComObject($compatExcel)|Out-Null}}
$compatResults|ConvertTo-Json -Depth 6|Set-Content -LiteralPath (Join-Path $PSScriptRoot 'native-formula-results.json') -Encoding utf8
$compatResults|Format-Table file,profile,actualExcelVersion,value,expected,passed -AutoSize
if($compatResults.Count -ne 7 -or @($compatResults.ToArray()|Where-Object {-not $_.passed}).Count){exit 1}
