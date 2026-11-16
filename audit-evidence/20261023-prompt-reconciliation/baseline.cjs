const fs=require('fs'),p=require('path'),crypto=require('crypto'),cp=require('child_process');
const root=p.resolve(__dirname,'../..'),base=__dirname;
const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const git=args=>cp.execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}});
if(fs.existsSync(p.join(base,'BASELINE.json')))throw Error('Baseline already exists');
const names=fs.readdirSync(p.join(root,'prompts/storeflow')).filter(n=>n.endsWith('.md'));
if(names.length!==7)throw Error('Expected original seven prompts');
const files=git(['ls-files','--cached','--others','--exclude-standard','-z']).split('\0').filter(x=>x&&!x.replace(/\\/g,'/').startsWith('audit-evidence/20261023-prompt-reconciliation/')).filter(f=>fs.existsSync(p.join(root,f))).map(f=>({path:f,bytes:fs.statSync(p.join(root,f)).size,sha256:sha(p.join(root,f))}));
const originals=[];for(const rel of ['HANDOFF.md','START_HERE.md','AGENTS.md',...names.map(n=>'prompts/storeflow/'+n),...['.vscode','../.vscode'].flatMap(d=>fs.readdirSync(p.join(root,d)).map(n=>d+'/'+n))]){const src=p.resolve(root,rel),target=p.join(base,'originals',rel.startsWith('../')?'parent/'+rel.slice(3):'project/'+rel);fs.mkdirSync(p.dirname(target),{recursive:true});fs.copyFileSync(src,target);originals.push({path:src,backup:target,sha256:sha(src)});}
const local=['local-work/CURRENT.json','local-work/profiles/main/storeflow.sqlite','local-work/profiles/example/storeflow.sqlite'];
const metadata=f=>({path:p.resolve(f),bytes:fs.statSync(f).size,mtime:fs.statSync(f).mtime.toISOString(),sha256:sha(f),wal:fs.existsSync(f+'-wal'),shm:fs.existsSync(f+'-shm')});
const botBefore=JSON.parse(fs.readFileSync(p.join(root,'local-work/layout-20261023/inventory.json'),'utf8')).protectedFiles.map(x=>({path:x.file,sha256:sha(x.file)}));
const data={at:new Date().toISOString(),root,head:git(['rev-parse','HEAD']).trim(),branch:git(['branch','--show-current']).trim(),status:git(['status','--porcelain=v1','-uall']),files,originals,prompts:names,protectedLocal:local.map(x=>metadata(p.join(root,x))),database:metadata(p.join(process.env.APPDATA,'storeflow-desktop/storeflow.sqlite')),botFiles:botBefore};
fs.writeFileSync(p.join(base,'BASELINE.json'),JSON.stringify(data,null,2)+'\n');
console.log(JSON.stringify({files:files.length,prompts:names,backups:originals.length,head:data.head,database:data.database}));
