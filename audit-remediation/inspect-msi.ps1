param([Parameter(Mandatory=$true)][string]$Msi,[Parameter(Mandatory=$true)][string]$Output)
$ErrorActionPreference='Stop'
$installer=New-Object -ComObject WindowsInstaller.Installer
$database=$installer.GetType().InvokeMember('OpenDatabase','InvokeMethod',$null,$installer,@($Msi,0))
function Query([string]$Sql,[int]$Columns) {
  $view=$database.GetType().InvokeMember('OpenView','InvokeMethod',$null,$database,@($Sql))
  $view.GetType().InvokeMember('Execute','InvokeMethod',$null,$view,$null) | Out-Null
  $rows=New-Object System.Collections.Generic.List[object]
  while($null -ne ($record=$view.GetType().InvokeMember('Fetch','InvokeMethod',$null,$view,$null))) {
    $values=for($i=1;$i -le $Columns;$i++) {$record.GetType().InvokeMember('StringData','GetProperty',$null,$record,@($i))}
    $rows.Add(@($values))
    [Runtime.InteropServices.Marshal]::ReleaseComObject($record) | Out-Null
  }
  $view.GetType().InvokeMember('Close','InvokeMethod',$null,$view,$null) | Out-Null
  [Runtime.InteropServices.Marshal]::ReleaseComObject($view) | Out-Null
  return ,$rows.ToArray()
}
try {
  $tables=Query 'SELECT `Name` FROM `_Tables`' 1
  $launch=Query 'SELECT `Condition`,`Description` FROM `LaunchCondition`' 2
  $registry=Query 'SELECT `Root`,`Key`,`Name`,`Type` FROM `RegLocator`' 4
  $properties=Query 'SELECT `Property`,`Value` FROM `Property`' 2
  $controls=if(@($tables | Where-Object {$_[0] -eq 'Control'}).Count){Query 'SELECT `Dialog_`,`Control`,`Type`,`Property` FROM `Control`' 4}else{@()}
  $result=[pscustomobject]@{
    file=$Msi
    sha256=(Get-FileHash -LiteralPath $Msi -Algorithm SHA256).Hash
    launchConditions=$launch
    registrySearch=$registry
    productLanguage=@($properties | Where-Object {$_[0] -eq 'ProductLanguage'})
    hasDialogTable=(@($tables | Where-Object {$_[0] -eq 'Dialog'}).Count -gt 0)
    controls=$controls
    shortcuts=(Query 'SELECT `Name`,`Directory_` FROM `Shortcut`' 2)
    minimumWindowsConditionVerified=(@($launch | Where-Object {$_[0] -match 'VersionNT64 AND SF_WINDOWS_BUILD >= 10240'}).Count -eq 1)
    installExecuted=$false
  }
  if(-not $result.minimumWindowsConditionVerified){throw 'Minimum Windows condition absent from actual MSI'}
  if(-not $result.hasDialogTable){throw 'Interactive MSI Dialog table absent'}
  $result | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $Output -Encoding utf8
  Write-Host 'Actual MSI database: minimum Windows condition and interactive Dialog table verified; no installation executed.'
} finally {
  [Runtime.InteropServices.Marshal]::ReleaseComObject($database) | Out-Null
  [Runtime.InteropServices.Marshal]::ReleaseComObject($installer) | Out-Null
}
