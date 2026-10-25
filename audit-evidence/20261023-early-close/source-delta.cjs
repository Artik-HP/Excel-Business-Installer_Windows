const fs=require('fs'),p=require('path'),cp=require('child_process'),crypto=require('crypto');
const root=p.resolve(__dirname,'../..'),stage=p.join(root,'local-work/stages/20261023-early-close'),out=__dirname;
const before=JSON.parse(fs.readFileSync(p.join(root,'local-work/archives/20261023-early-close-initial/MANIFEST.json'),'utf8'));
const after=JSON.parse(fs.readFileSync(p.join(root,'local-work/archives/20261023-early-close-final/MANIFEST.json'),'utf8'));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),work=p.join(stage,'delta-verification-2');
if(fs.existsSync(work))throw Error('Use a new verification directory');fs.mkdirSync(work,{recursive:true});
for(const [name,manifest,base] of [['before',before,p.join(root,'local-work/archives/20261023-early-close-initial/restore-check')],['after',after,root],['apply',before,p.join(root,'local-work/archives/20261023-early-close-initial/restore-check')]]){
  for(const file of manifest.files){const bytes=fs.readFileSync(p.join(base,file.path));if(sha(bytes)!==file.sha256)throw Error('Source changed: '+file.path);const dest=p.join(work,name,file.path);fs.mkdirSync(p.dirname(dest),{recursive:true});fs.writeFileSync(dest,bytes,{flag:'wx'});}
}
const diff=cp.spawnSync('git',['-c','core.autocrlf=false','diff','--no-index','--binary','--src-prefix=a/','--dst-prefix=b/','before','after'],{cwd:work,encoding:'utf8',maxBuffer:32*1024*1024});
if(diff.status!==1)throw Error('Diff failed: '+diff.stderr);
const patch=diff.stdout.replaceAll('a/before/','a/').replaceAll('b/after/','b/').replaceAll('a/after/','a/').replaceAll('b/before/','b/');
const patchFile=p.join(out,'STAGE_DELTA.patch');
if(fs.existsSync(patchFile)){if(!fs.readFileSync(patchFile).equals(Buffer.from(patch)))throw Error('Existing delta differs');}
else fs.writeFileSync(patchFile,patch,{flag:'wx'});
// Without its own .git, Git discovers the parent project and silently skips
// paths outside this ignored subdirectory. No commit or refs are created here.
cp.execFileSync('git',['init','--quiet'],{cwd:p.join(work,'apply'),encoding:'utf8'});
const git=args=>cp.execFileSync('git',['-c','core.autocrlf=false',...args],{cwd:p.join(work,'apply'),encoding:'utf8',maxBuffer:4*1024*1024});
git(['apply','--check',patchFile]);git(['apply',patchFile]);
function verify(manifest){for(const file of manifest.files)if(sha(fs.readFileSync(p.join(work,'apply',file.path)))!==file.sha256)throw Error('Patch result differs: '+file.path);}
verify(after);git(['apply','--reverse','--check',patchFile]);git(['apply','--reverse',patchFile]);verify(before);
const beforeMap=new Map(before.files.map(x=>[x.path,x.sha256])),afterMap=new Map(after.files.map(x=>[x.path,x.sha256]));
const result={ok:true,patchSha256:sha(fs.readFileSync(patchFile)),beforeFiles:before.files.length,afterFiles:after.files.length,changed:after.files.filter(x=>beforeMap.has(x.path)&&beforeMap.get(x.path)!==x.sha256).map(x=>x.path),added:after.files.filter(x=>!beforeMap.has(x.path)).map(x=>x.path),removed:before.files.filter(x=>!afterMap.has(x.path)).map(x=>x.path),forwardApply:true,reverseApply:true,allSourceHashesMatch:true,privateCopy:work};
fs.writeFileSync(p.join(out,'patch-verification.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result,null,2));
