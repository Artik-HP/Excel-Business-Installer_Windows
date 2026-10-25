const fs=require('node:fs'),p=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const ev=p.resolve(__dirname,'..'),root=p.resolve(ev,'../..'),name=p.basename(ev),stage=p.join(root,'local-work/stages',name),work=p.join(stage,'delta');
const dir=kind=>p.join(root,'local-work/archives',name+'-'+kind),read=kind=>JSON.parse(fs.readFileSync(p.join(dir(kind),'MANIFEST.json'),'utf8'));
const before=read('initial'),after=read('final'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
if(fs.existsSync(work))throw Error('Private delta directory exists');fs.mkdirSync(work,{recursive:true});
for(const [sub,manifest,kind] of [['before',before,'initial'],['after',after,'final'],['apply',before,'initial']])for(const file of manifest.files){
  const bytes=fs.readFileSync(p.join(dir(kind),'restore-check',file.path));if(sha(bytes)!==file.sha256)throw Error('Snapshot drift: '+file.path);
  const target=p.join(work,sub,file.path);fs.mkdirSync(p.dirname(target),{recursive:true});fs.writeFileSync(target,bytes,{flag:'wx'});
}
const diff=cp.spawnSync('git',['-c','core.autocrlf=false','diff','--no-index','--binary','--src-prefix=a/','--dst-prefix=b/','before','after'],{cwd:work,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024});
if(diff.status!==1)throw Error('Unexpected diff result: '+diff.stderr);
const patch=diff.stdout.replaceAll('a/before/','a/').replaceAll('b/after/','b/').replaceAll('a/after/','a/').replaceAll('b/before/','b/');
const patchFile=p.join(ev,'STAGE_DELTA.patch');fs.writeFileSync(patchFile,patch,{flag:'wx'});
cp.execFileSync('git',['init','--quiet'],{cwd:p.join(work,'apply'),windowsHide:true});
const git=args=>cp.execFileSync('git',['-c','core.autocrlf=false',...args],{cwd:p.join(work,'apply'),encoding:'utf8',windowsHide:true,maxBuffer:4*1024*1024});
function verify(manifest){for(const file of manifest.files)if(sha(fs.readFileSync(p.join(work,'apply',file.path)))!==file.sha256)throw Error('Delta content mismatch: '+file.path);}
git(['apply','--check',patchFile]);git(['apply',patchFile]);verify(after);
git(['apply','--reverse','--check',patchFile]);git(['apply','--reverse',patchFile]);verify(before);
const a=new Map(before.files.map(x=>[x.path,x.sha256])),b=new Map(after.files.map(x=>[x.path,x.sha256]));
const result={ok:true,patchSha256:sha(fs.readFileSync(patchFile)),beforeFiles:before.files.length,afterFiles:after.files.length,changed:after.files.filter(x=>a.has(x.path)&&a.get(x.path)!==x.sha256).map(x=>x.path),added:after.files.filter(x=>!a.has(x.path)).map(x=>x.path),removed:before.files.filter(x=>!b.has(x.path)).map(x=>x.path),forwardApply:true,reverseApply:true,privateCopy:work};
fs.writeFileSync(p.join(ev,'patch-verification.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
