param([Parameter(Mandatory=$true)][string]$Installer,[Parameter(Mandatory=$true)][string]$InstallDir,[Parameter(Mandatory=$true)][string]$TestData)
$ErrorActionPreference='Stop'
$full=[IO.Path]::GetFullPath($InstallDir)
$tempRoot=[IO.Path]::GetFullPath($env:TEMP).TrimEnd('\')+'\'
if(-not $full.StartsWith($tempRoot,[StringComparison]::OrdinalIgnoreCase) -or $full -notmatch 'storeflow-pass5-installtest-20261021'){throw 'Unsafe test install path'}
$InstallDir=$full
$testProfilePath=[IO.Path]::GetFullPath((Join-Path $env:APPDATA 'storeflow-remediation-test'))
$regRoot='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
function Find-TestKey {
  Get-ChildItem $regRoot -ErrorAction SilentlyContinue | Where-Object { $p=Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue; $p.DisplayName -like 'StoreFlow Remediation Test*' } | Select-Object -First 1
}
if((Test-Path -LiteralPath $InstallDir) -or (Test-Path -LiteralPath $testProfilePath) -or (Find-TestKey)){throw 'Test identity is not clean'}
$db=Join-Path $env:APPDATA 'storeflow-desktop\storeflow.sqlite'
$before=(Get-FileHash -LiteralPath $db).Hash
$steps=[ordered]@{}
function Step($name,$ok,$detail=''){$steps[$name]=@{ok=[bool]$ok;detail=$detail}}
function Start-Owned($file,$arguments){$p=Start-Process -WindowStyle Hidden -FilePath $file -ArgumentList $arguments -PassThru;$null=$p.Handle;return $p}
$installerProc=Start-Owned $Installer @('/S','/currentuser',"/D=$InstallDir")
if(-not $installerProc.WaitForExit(180000) -or $installerProc.ExitCode -ne 0){throw 'Test install failed'}
$exe=Join-Path $InstallDir 'StoreFlow Remediation Test.exe'
$uninstaller=Join-Path $InstallDir 'Uninstall StoreFlow Remediation Test.exe'
Step 'installed' ((Test-Path -LiteralPath $exe) -and [bool](Find-TestKey))
New-Item -ItemType Directory -Force -Path $testProfilePath,$TestData | Out-Null
$sentinel=Join-Path $testProfilePath 'marker-data.txt'
[IO.File]::WriteAllText($sentinel,'preserve on failed uninstall')
$ready=Join-Path $TestData 'lock-ready.txt'
$locker=Start-Owned 'powershell.exe' @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"'+(Join-Path $PSScriptRoot 'lock-exe.ps1')+'"'),'-FilePath',('"'+$exe+'"'),'-Ready',('"'+$ready+'"'),'-Seconds','30')
$deadline=(Get-Date).AddSeconds(10)
while(-not (Test-Path -LiteralPath $ready) -and (Get-Date) -lt $deadline){Start-Sleep -Milliseconds 100}
if(-not (Test-Path -LiteralPath $ready)){throw 'Lock helper failed'}
$bootstrap=Start-Owned $uninstaller @('/S','/currentuser')
$tracked=@{}
$tracked[$bootstrap.Id]=$bootstrap
$deadline=(Get-Date).AddSeconds(25)
while((Get-Date) -lt $deadline){
  Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'Un*.exe' -and $_.CommandLine -and $_.CommandLine.IndexOf($InstallDir,[StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object {
    if(-not $tracked.ContainsKey([int]$_.ProcessId)){try{$process=Get-Process -Id $_.ProcessId -ErrorAction Stop;$null=$process.Handle;$tracked[[int]$_.ProcessId]=$process}catch{}}
  }
  Start-Sleep -Milliseconds 200
}
$exits=@($tracked.Values | Where-Object {$_.HasExited} | ForEach-Object {@{pid=$_.Id;exit=$_.ExitCode}})
Step 'busy-child-reports-sharing-violation' (@($exits|Where-Object {$_.exit -eq 32}).Count -gt 0) ($exits|ConvertTo-Json -Compress)
Step 'busy-keeps-registration' ([bool](Find-TestKey))
Step 'busy-keeps-executable' (Test-Path -LiteralPath $exe)
Step 'busy-keeps-uninstaller' (Test-Path -LiteralPath $uninstaller)
Step 'busy-keeps-user-data' ((Get-Content -LiteralPath $sentinel -Raw) -eq 'preserve on failed uninstall')
Step 'busy-keeps-shortcut' (Test-Path -LiteralPath (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\StoreFlow Remediation Test.lnk'))
if(-not $locker.WaitForExit(15000)){throw 'Lock helper did not finish'}
$retry=Start-Owned $uninstaller @('/S','/currentuser')
$null=$retry.WaitForExit(120000)
$deadline=(Get-Date).AddSeconds(30)
while((Test-Path -LiteralPath $InstallDir) -and (Get-Date) -lt $deadline){Start-Sleep -Milliseconds 200}
Start-Sleep -Seconds 2
Step 'retry-removes-files' (-not (Test-Path -LiteralPath $exe))
Step 'retry-removes-registration' (-not (Find-TestKey))
Step 'retry-keeps-user-data' ((Get-Content -LiteralPath $sentinel -Raw) -eq 'preserve on failed uninstall')
Step 'working-database-unchanged' ((Get-FileHash -LiteralPath $db).Hash -eq $before)
$expected=[IO.Path]::GetFullPath((Join-Path $env:APPDATA 'storeflow-remediation-test'))
if($testProfilePath -ine $expected -or (Split-Path $testProfilePath -Leaf) -ne 'storeflow-remediation-test'){throw 'Unsafe profile cleanup'}
Remove-Item -LiteralPath $testProfilePath -Recurse -Force
$allOk=-not @($steps.Values|Where-Object {-not $_.ok}).Count
@{allOk=$allOk;steps=$steps}|ConvertTo-Json -Depth 6
if(-not $allOk){exit 1}

