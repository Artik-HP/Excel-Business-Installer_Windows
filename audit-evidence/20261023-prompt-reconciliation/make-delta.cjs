const fs=require('fs'),p=require('path'),crypto=require('crypto'),cp=require('child_process');
const root=p.resolve(__dirname,'../..'),ev=__dirname,hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const baseline=JSON.parse(fs.readFileSync(p.join(ev,'BASELINE.json'),'utf8'));
const changed=['HANDOFF.md','START_HERE.md','AGENTS.md',...['extensions.json','launch.json','settings.json','tasks.json'].map(n=>'.vscode/'+n)];
const added=['prompts/storeflow/README.md','prompts/storeflow/STOREFLOW_CONTINUATION_MASTER_PROMPT_2026-10-23.md','prompts/storeflow/STOREFLOW_AUDIT_RECONCILIATION_PROMPT_2026-10-23.md','scripts/storeflow-source-snapshot.cjs'];
const copy=(from,to)=>{fs.mkdirSync(p.dirname(to),{recursive:true});fs.copyFileSync(from,to);};
function run(args,cwd){const r=cp.spawnSync('git',['-c','core.autocrlf=false',...args],{cwd,encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}});if(r.status!==0)throw Error('git '+args.join(' ')+': '+r.stderr);return r.stdout;}
function make(name,paths,isParent){
 const dir=p.join(ev,'delta-'+name+'-r2');if(fs.existsSync(dir))throw Error('Delta directory already exists');fs.mkdirSync(dir);for(const n of ['before','after','verify'])fs.mkdirSync(p.join(dir,n));
 const originals=[];
 for(const rel of paths){const target=p.resolve(isParent?p.resolve(root,'..'):root,rel);const old=baseline.originals.find(x=>x.path===target);if(old){copy(old.backup,p.join(dir,'before',rel));copy(old.backup,p.join(dir,'verify',rel));originals.push({path:rel,sha256:old.sha256});}copy(target,p.join(dir,'after',rel));}
 const diff=cp.spawnSync('git',['-c','core.autocrlf=false','diff','--no-index','--src-prefix=a/','--dst-prefix=b/','--','before','after'],{cwd:dir,encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024});if(![0,1].includes(diff.status))throw Error(diff.stderr);
 const patch=diff.stdout.split('\n').map(line=>/^(diff --git |--- |\+\+\+ )/.test(line)?line.replace(/\b([ab])\/(?:before|after)\//g,'$1/'):line).join('\n');
 const filename=isParent?'PARENT_VSCODE.patch':'STAGE_DELTA.patch',patchFile=p.join(ev,filename);fs.writeFileSync(patchFile,patch);
 const verify=p.join(dir,'verify');run(['init','-q'],verify);run(['apply','--check',patchFile],verify);run(['apply',patchFile],verify);
 for(const rel of paths)if(hash(p.join(verify,rel))!==hash(p.join(dir,'after',rel)))throw Error('Forward mismatch: '+rel);
 run(['apply','-R','--check',patchFile],verify);run(['apply','-R',patchFile],verify);
 for(const rel of paths){const old=originals.find(x=>x.path===rel);if(old?hash(p.join(verify,rel))!==old.sha256:fs.existsSync(p.join(verify,rel)))throw Error('Reverse mismatch: '+rel);}
 return{file:patchFile,sha256:hash(patchFile),paths:paths.length,forward:true,afterHashesMatch:true,reverse:true,baselineRestored:true,privateDirectory:verify};
}
const results=[make('project',[...changed,...added],false),make('parent-vscode',['.vscode/extensions.json','.vscode/launch.json','.vscode/settings.json','.vscode/tasks.json'],true)];
fs.writeFileSync(p.join(ev,'PATCH_VERIFICATION.json'),JSON.stringify(results,null,2)+'\n');console.log(JSON.stringify(results));
