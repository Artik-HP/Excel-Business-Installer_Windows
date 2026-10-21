param([Parameter(Mandatory=$true)][string]$FilePath,[Parameter(Mandatory=$true)][string]$Ready,[int]$Seconds=8)
$ErrorActionPreference='Stop'
$full=[IO.Path]::GetFullPath($FilePath)
$tempRoot=[IO.Path]::GetFullPath($env:TEMP).TrimEnd('\')+'\'
if(-not $full.StartsWith($tempRoot,[StringComparison]::OrdinalIgnoreCase) -or $full -notmatch 'storeflow-pass5-installtest-20261021' -or (Split-Path $full -Leaf) -ne 'StoreFlow Remediation Test.exe'){throw 'Unsafe lock target'}
$marker=[IO.Path]::GetFullPath($Ready)
if(-not $marker.StartsWith($tempRoot,[StringComparison]::OrdinalIgnoreCase) -or $marker -notmatch 'storeflow-pass5-installtest-20261021'){throw 'Unsafe lock marker'}
$handle=[IO.File]::Open($full,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try{[IO.File]::WriteAllText($marker,'locked');Start-Sleep -Seconds $Seconds}finally{$handle.Dispose()}
