$ErrorActionPreference="Stop"
$root=$PSScriptRoot
$excel=$null;$results=[Collections.Generic.List[object]]::new()
$initial=$null
try{
  $excel=New-Object -ComObject Excel.Application
  $excel.Visible=$false
  $excel.DisplayAlerts=$false
  $excel.EnableEvents=$false
  $excel.AutomationSecurity=3
  foreach($name in @("datetime.xlsx","datetime-export.xlsx","grouped-totals-export.xlsx","calc-settings.xlsx","calc-settings-export.xlsx","calc-order.xlsx","calc-order-export.xlsx","calc-order-control.xlsx")){
    $workbook=$null
    try{
      $file=Join-Path (Join-Path $root "fixtures") $name
      $workbook=$excel.Workbooks.Open($file,0,$true)
      if($null -eq $initial){$initial=@{iteration=$excel.Iteration;maxIterations=$excel.MaxIterations;maxChange=$excel.MaxChange}}
      $sheet=$workbook.Worksheets.Item(1)
      $item=[ordered]@{file=$name;opened=$true;applicationName=$excel.Name;applicationPath=$excel.Path;excelVersion=$excel.Version;readOnly=$workbook.ReadOnly;precisionAsDisplayed=$workbook.PrecisionAsDisplayed;iteration=$excel.Iteration;maxIterations=$excel.MaxIterations;saved=$workbook.Saved}
      if($name.StartsWith("datetime")){$item.value=$sheet.Range("D2").Value2;$item.display=$sheet.Range("D2").Text}
      if($name -eq "grouped-totals-export.xlsx"){$item.cells=@{C3=$sheet.Range("C3").Value2;C4=$sheet.Range("C4").Value2;C5=$sheet.Range("C5").Value2;C6=$sheet.Range("C6").Value2}}
      $results.Add([pscustomobject]$item)
      [Runtime.InteropServices.Marshal]::ReleaseComObject($sheet) | Out-Null
    }catch{$results.Add([pscustomobject]@{file=$name;opened=$false;error=$_.Exception.Message})}
    finally{
      if($null -ne $workbook){
        # Restore instance calculation settings before quitting. Never save source files.
        if($excel.Iteration -ne $initial.iteration){$excel.Iteration=[bool]$initial.iteration}
        if($excel.MaxIterations -ne $initial.maxIterations){$excel.MaxIterations=[int]$initial.maxIterations}
        if($excel.MaxChange -ne $initial.maxChange){$excel.MaxChange=[double]$initial.maxChange}
        $workbook.Close($false)
        [Runtime.InteropServices.Marshal]::ReleaseComObject($workbook) | Out-Null
      }
    }
  }
}catch{$results.Add([pscustomobject]@{available=$false;error=$_.Exception.Message})}
finally{
  if($null -ne $excel){$excel.Quit();[Runtime.InteropServices.Marshal]::ReleaseComObject($excel) | Out-Null}
}
$results | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $root "native-excel.json") -Encoding utf8
$results | Select-Object file,opened,iteration,maxIterations,precisionAsDisplayed,display,error | Format-Table -AutoSize
