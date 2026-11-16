const fs=require('fs'),p=require('path'),crypto=require('crypto'),cp=require('child_process');
const root=p.resolve(__dirname,'../..'),snapshot=p.join(root,'local-work/archives/20261023-prompt-reconciliation-final');
const manifest=JSON.parse(fs.readFileSync(p.join(snapshot,'MANIFEST.json'),'utf8'));
const target=p.join(snapshot,'git-restore-check');
if(!target.toLowerCase().startsWith(snapshot.toLowerCase()+p.sep)||fs.existsSync(target))throw Error('Restore target must be a new private directory');
const run=(args,cwd=root)=>cp.execFileSync('git',args,{cwd,encoding:'utf8',windowsHide:true,maxBuffer:64*1024*1024,stdio:['ignore','pipe','pipe'],env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}});
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
run(['clone','--config','core.longpaths=true','--branch',manifest.branch,p.join(snapshot,'REPOSITORY.bundle'),target]);
if(run(['rev-parse','HEAD'],target).trim()!==manifest.head)throw Error('Restored Git HEAD differs');
for(const f of manifest.files){const from=p.resolve(snapshot,'restore-check',f.path),to=p.resolve(target,f.path);if(!to.toLowerCase().startsWith(target.toLowerCase()+p.sep)||!from.toLowerCase().startsWith(p.join(snapshot,'restore-check').toLowerCase()+p.sep))throw Error('Unsafe manifest path');fs.mkdirSync(p.dirname(to),{recursive:true});fs.copyFileSync(from,to);if(sha(fs.readFileSync(to))!==f.sha256)throw Error('Restored file differs: '+f.path);}
const expected=fs.readFileSync(p.join(snapshot,'TRACKED.patch'),'utf8'),actual=run(['diff','--binary','HEAD'],target);
const result={at:new Date().toISOString(),snapshot,target,gitCloneSucceeded:true,privateCloneLongpaths:run(['config','--local','core.longpaths'],target).trim(),head:manifest.head,sourceFilesVerified:manifest.files.length,trackedPatchByteEqual:actual===expected,restoredSourceAllHashesMatch:true,workingTreeHeadUnchanged:run(['rev-parse','HEAD']).trim()===manifest.head};
fs.writeFileSync(p.join(__dirname,'GIT_RESTORE_VERIFICATION.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));if(!result.trackedPatchByteEqual)process.exitCode=1;
