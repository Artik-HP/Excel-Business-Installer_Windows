param([Parameter(Mandatory=$true)][string]$Msi,[Parameter(Mandatory=$true)][string]$ExpectedAsar,[Parameter(Mandatory=$true)][string]$Output)
$ErrorActionPreference="Stop"
$target=[IO.Path]::GetFullPath($Output)
if(Test-Path -LiteralPath $target){throw "Choose a new verification directory"}
New-Item -ItemType Directory -Path $target | Out-Null
$extract=Join-Path $target "extracted"
New-Item -ItemType Directory -Path $extract | Out-Null
$installer=New-Object -ComObject WindowsInstaller.Installer
$database=$installer.GetType().InvokeMember("OpenDatabase","InvokeMethod",$null,$installer,@((Resolve-Path -LiteralPath $Msi).Path,0))
function Open-Query([string]$Sql){
  $view=$database.GetType().InvokeMember("OpenView","InvokeMethod",$null,$database,@($Sql))
  $view.GetType().InvokeMember("Execute","InvokeMethod",$null,$view,$null) | Out-Null
  return $view
}
function String-Field($Record,[int]$Index){
  return $Record.GetType().InvokeMember("StringData","GetProperty",$null,$Record,@($Index))
}
function Close-View($View){
  $View.GetType().InvokeMember("Close","InvokeMethod",$null,$View,$null) | Out-Null
  [Runtime.InteropServices.Marshal]::ReleaseComObject($View) | Out-Null
}
try{
  $fileId=$null
  $view=Open-Query 'SELECT `File`,`FileName` FROM `File`'
  while($null -ne ($record=$view.GetType().InvokeMember("Fetch","InvokeMethod",$null,$view,$null))){
    if(((String-Field $record 2) -split '\|')[-1] -eq "app.asar"){$fileId=String-Field $record 1}
    [Runtime.InteropServices.Marshal]::ReleaseComObject($record) | Out-Null
  }
  Close-View $view
  if(-not $fileId -or $fileId -notmatch '^[A-Za-z0-9_.-]+$'){throw "app.asar missing from MSI File table"}
  $view=Open-Query 'SELECT `Cabinet` FROM `Media`'
  $cabinets=[Collections.Generic.List[string]]::new()
  while($null -ne ($record=$view.GetType().InvokeMember("Fetch","InvokeMethod",$null,$view,$null))){
    $name=String-Field $record 1
    if($name.StartsWith("#")){$cabinets.Add($name.Substring(1))}
    [Runtime.InteropServices.Marshal]::ReleaseComObject($record) | Out-Null
  }
  Close-View $view
  if(-not $cabinets.Count){throw "MSI has no embedded cabinet"}
  foreach($cabinet in $cabinets){
    if($cabinet -notmatch '^[A-Za-z0-9_.-]+$'){throw "Unexpected cabinet name"}
    $query='SELECT `Data` FROM `_Streams` WHERE `Name`=' + "'" + $cabinet + "'"
    $view=Open-Query $query
    $record=$view.GetType().InvokeMember("Fetch","InvokeMethod",$null,$view,$null)
    if($null -eq $record){throw "Embedded cabinet stream not found"}
    $cabFile=Join-Path $target $cabinet
    $writer=[IO.File]::Open($cabFile,[IO.FileMode]::CreateNew)
    try{
      while($true){
        $bytesText=[string]$record.GetType().InvokeMember("ReadStream","InvokeMethod",$null,$record,@(1,65536,1))
        if(-not $bytesText.Length){break}
        $bytes=[Text.Encoding]::GetEncoding(28591).GetBytes($bytesText)
        $writer.Write($bytes,0,$bytes.Length)
      }
    }finally{$writer.Dispose()}
    [Runtime.InteropServices.Marshal]::ReleaseComObject($record) | Out-Null
    Close-View $view
    & (Join-Path $env:SystemRoot "System32/expand.exe") ("-F:"+$fileId) $cabFile $extract | Out-Null
    if($LASTEXITCODE -ne 0){throw "Cabinet extraction failed"}
  }
  $payload=Join-Path $extract $fileId
  if(-not (Test-Path -LiteralPath $payload)){throw "Actual app.asar not extracted from cabinet"}
  $actualHash=(Get-FileHash -LiteralPath $payload -Algorithm SHA256).Hash
  $expectedHash=(Get-FileHash -LiteralPath $ExpectedAsar -Algorithm SHA256).Hash
  if($actualHash -ne $expectedHash){throw "Actual MSI payload differs from tested EXE"}
  [pscustomobject]@{ok=$true;installExecuted=$false;msi=(Resolve-Path -LiteralPath $Msi).Path;fileId=$fileId;embeddedCabinets=@($cabinets);extractedAsar=$payload;sha256=$actualHash;matchesTestedExe=$true} | ConvertTo-Json -Depth 5
}finally{
  [Runtime.InteropServices.Marshal]::ReleaseComObject($database) | Out-Null
  [Runtime.InteropServices.Marshal]::ReleaseComObject($installer) | Out-Null
}
