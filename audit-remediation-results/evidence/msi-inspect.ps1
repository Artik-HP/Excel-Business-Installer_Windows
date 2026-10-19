param([Parameter(Mandatory = $true)][string]$Msi)
# Read-only look into an MSI database (mode 0): properties, launch condition, shortcuts. Nothing is installed or changed.
$ErrorActionPreference = 'Stop'
$installer = New-Object -ComObject WindowsInstaller.Installer
$db = $installer.GetType().InvokeMember('OpenDatabase', 'InvokeMethod', $null, $installer, @($Msi, 0))
function Query($sql) {
  $view = $db.GetType().InvokeMember('OpenView', 'InvokeMethod', $null, $db, @($sql))
  $view.GetType().InvokeMember('Execute', 'InvokeMethod', $null, $view, $null) | Out-Null
  $lines = New-Object System.Collections.Generic.List[string]
  while ($true) {
    $rec = $view.GetType().InvokeMember('Fetch', 'InvokeMethod', $null, $view, $null)
    if (-not $rec) { break }
    $count = $rec.GetType().InvokeMember('FieldCount', 'GetProperty', $null, $rec, $null)
    $cells = for ($i = 1; $i -le $count; $i++) { $rec.GetType().InvokeMember('StringData', 'GetProperty', $null, $rec, @($i)) }
    $lines.Add(($cells -join ' | '))
  }
  $view.GetType().InvokeMember('Close', 'InvokeMethod', $null, $view, $null) | Out-Null
  return $lines.ToArray()
}
$props = @{}
foreach ($line in (Query 'SELECT Property, Value FROM Property')) { $p = $line -split ' \| ', 2; $props[$p[0]] = $p[1] }
$out = [ordered]@{
  file = (Split-Path $Msi -Leaf)
  ProductName = $props['ProductName']
  ProductVersion = $props['ProductVersion']
  Manufacturer = $props['Manufacturer']
  ProductLanguage = $props['ProductLanguage']
  UpgradeCode = $props['UpgradeCode']
  ALLUSERS = $props['ALLUSERS']
  launchConditions = @(Query 'SELECT Condition, Description FROM LaunchCondition')
  shortcuts = @(Query 'SELECT Shortcut, Name FROM Shortcut')
  uiTables = @(Query 'SELECT Name FROM _Tables' | Where-Object { $_ -in 'Dialog', 'Control', 'CheckBox', 'Upgrade' })
}
$out | ConvertTo-Json -Depth 4
