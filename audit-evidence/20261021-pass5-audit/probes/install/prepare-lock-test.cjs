const fs=require('node:fs'),path=require('node:path');
let code=fs.readFileSync(path.join(__dirname,'install-test.ps1'),'utf8');
code=code.replace("[string]$UpgradeInstaller = ''", "[string]$UpgradeInstaller = '',\n  [int]$HoldExecutableSeconds = 8");
const before='$up = Run-Proc $uninstaller';
const inject=`$readyFile=Join-Path $TestData 'lock-ready.txt'
$locker=Start-Process -WindowStyle Hidden -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"'+(Join-Path $PSScriptRoot 'lock-exe.ps1')+'"'),'-FilePath',('"'+$exe+'"'),'-Ready',('"'+$readyFile+'"'),'-Seconds',$HoldExecutableSeconds) -PassThru
$readyDeadline=(Get-Date).AddSeconds(10)
while(-not (Test-Path -LiteralPath $readyFile) -and (Get-Date) -lt $readyDeadline){Start-Sleep -Milliseconds 100}
if(-not (Test-Path -LiteralPath $readyFile)){throw 'Synthetic lock helper did not start'}
Step 'synthetic-exe-lock-confirmed' ((Get-Content -LiteralPath $readyFile -Raw) -eq 'locked')
`;
if(!code.includes(before))throw new Error('Cannot locate uninstall action');
code=code.replace(before,inject+before);
fs.writeFileSync(path.join(__dirname,'install-test-lock.ps1'),code);
