const fs=require('fs'),p=require('path'),cp=require('child_process'),crypto=require('crypto');
const root=p.resolve(__dirname,'../..'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const baseline=read(p.join(__dirname,'BASELINE.json'));
const before=read(p.join(root,'local-work/archives/20261024-next-stage-initial/MANIFEST.json'));
const frozen=read(p.join(root,'local-work/archives/20261024-next-stage-final/MANIFEST.json'));
const git=args=>cp.execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:64*1024*1024,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'},windowsHide:true});
const original=new Map(before.files.map(x=>[x.path,x.sha256]));
const allowed=new Set(frozen.files.filter(x=>original.get(x.path)!==x.sha256).map(x=>x.path));
const checked=files=>files.map(x=>{const file=p.isAbsolute(x.path)?x.path:p.join(root,x.path);return{path:x.path,exists:fs.existsSync(file),matches:fs.existsSync(file)&&hash(fs.readFileSync(file))===x.sha256};});
const existing=checked(baseline.files),source=checked(frozen.files),profiles=checked(baseline.protected.slice(1)),bot=checked(baseline.bot);
const dbPath=baseline.database.path;
const database={path:dbPath,bytes:fs.statSync(dbPath).size,mtime:fs.statSync(dbPath).mtime.toISOString(),sha256:hash(fs.readFileSync(dbPath)),wal:fs.existsSync(dbPath+'-wal'),shm:fs.existsSync(dbPath+'-shm')};
const current=read(p.join(root,'local-work/CURRENT.json')),initialCurrent=read(p.join(__dirname,'CURRENT.before.json'));
const configKeys=[...new Set([...Object.keys(current),...Object.keys(initialCurrent)])].filter(x=>x!=='bundle'&&x!=='manifest');
const configPreserved=configKeys.every(x=>JSON.stringify(current[x])===JSON.stringify(initialCurrent[x]));
const manifests=[initialCurrent.manifest,'local-work/stages/20261023-early-close/artifacts.json'];
if(fs.existsSync(p.join(root,'local-work/stages/20261024-next-stage/artifacts.json')))manifests.push('local-work/stages/20261024-next-stage/artifacts.json');
const artifacts=manifests.map(file=>{
  const manifest=read(p.join(root,file));const bundle=p.join(p.dirname(p.join(root,file)),'artifacts-final');
  return{manifest:file,files:manifest.files.map(x=>{const target=p.resolve(bundle,x.file);if(!target.toLowerCase().startsWith(bundle.toLowerCase()+p.sep))throw Error('Unsafe artifact path');return{file:x.file,matches:fs.existsSync(target)&&hash(fs.readFileSync(target)).toUpperCase()===x.sha256.toUpperCase()};})};
});
const processes=readProcessState();
function readProcessState(){const text=cp.execFileSync('powershell.exe',['-NoProfile','-Command','[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); @(Get-CimInstance Win32_Process -Filter "Name=\'StoreFlow Business Manager.exe\'" | Select-Object ProcessId,ParentProcessId,ExecutablePath) | ConvertTo-Json -Compress'],{encoding:'utf8',windowsHide:true});return text.trim()?JSON.parse(text):[];}
const result={at:new Date().toISOString(),head:git(['rev-parse','HEAD']).trim(),branch:git(['branch','--show-current']).trim(),sourceFiles:source.length,sourceMatchesFrozen:source.every(x=>x.matches),existingFiles:existing.length,existingUnchanged:existing.filter(x=>x.matches).length,expectedChanges:existing.filter(x=>!x.matches&&allowed.has(x.path)).map(x=>x.path),unexpectedChanges:existing.filter(x=>!x.matches&&!allowed.has(x.path)),stagedPatchUnchanged:hash(git(['diff','--cached','--binary']))===baseline.stagedPatchSha256,profiles,configPreserved,current,database,databaseMatches:database.sha256===baseline.database.sha256&&database.bytes===baseline.database.bytes&&database.mtime===baseline.database.mtime&&database.wal===baseline.database.wal&&database.shm===baseline.database.shm,botFiles:bot.length,botUnchanged:bot.every(x=>x.matches),artifacts,processes};
result.ok=result.head===baseline.head&&result.branch===baseline.branch&&result.sourceMatchesFrozen&&!result.unexpectedChanges.length&&result.stagedPatchUnchanged&&profiles.every(x=>x.matches)&&configPreserved&&result.databaseMatches&&result.botUnchanged&&artifacts.every(x=>x.files.every(y=>y.matches));
fs.writeFileSync(p.join(__dirname,process.argv[2]||'AFTER.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({ok:result.ok,head:result.head,sourceFiles:result.sourceFiles,sourceMatchesFrozen:result.sourceMatchesFrozen,stagedPatchUnchanged:result.stagedPatchUnchanged,existingUnchanged:result.existingUnchanged,unexpectedChanges:result.unexpectedChanges,configPreserved,profiles:profiles.every(x=>x.matches),databaseMatches:result.databaseMatches,botFiles:bot.length,botUnchanged:result.botUnchanged,artifactsMatch:artifacts.every(x=>x.files.every(y=>y.matches)),processes},null,2));if(!result.ok)process.exitCode=1;
