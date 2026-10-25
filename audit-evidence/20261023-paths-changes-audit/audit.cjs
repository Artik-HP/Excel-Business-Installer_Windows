const fs = require('fs');
const p = require('path');
const crypto = require('crypto');
const cp = require('child_process');
const root = p.resolve(__dirname, '../..');
const out = __dirname;
const bot = 'D:/Проекты/AI_BOT';
const layout = p.join(root, 'local-work/layout-20261023');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const save = (n,x) => fs.writeFileSync(p.join(out,n),JSON.stringify(x,null,2)+'\n');
const norm = x => p.resolve(x).toLowerCase();
const slash = x => x.replace(/\\/g,'/');
const csv = (n, rows, keys) => fs.writeFileSync(p.join(out,n),'\uFEFF'+[keys,...rows.map(r=>keys.map(k=>r[k]??''))].map(a=>a.map(x=>'"'+String(x).replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n');
const cache = new Map();
function sha(file) {
  const s=fs.statSync(file), k=norm(file)+'|'+s.size+'|'+s.mtimeMs;
  if(cache.has(k)) return cache.get(k);
  const h=crypto.createHash('sha256'), b=Buffer.allocUnsafe(4*1024*1024), fd=fs.openSync(file,'r');
  try {let n;while((n=fs.readSync(fd,b,0,b.length,null))>0)h.update(b.subarray(0,n));}finally{fs.closeSync(fd);}
  const v=h.digest('hex');cache.set(k,v);return v;
}
function walk(dir, skip = new Set(), errors=[]) {
  const result=[];
  function visit(d) { let ents;try{ents=fs.readdirSync(d,{withFileTypes:true});}catch(e){errors.push({path:d,error:e.code});return;}
    for(const x of ents){const full=p.join(d,x.name);if(skip.has(x.name)||norm(full)===norm(out))continue;
      try{const s=fs.lstatSync(full);if(s.isSymbolicLink()){result.push({path:full,bytes:0,mtime:s.mtime.toISOString(),link:fs.readlinkSync(full)});continue;}
        if(s.isDirectory())visit(full);else result.push({path:full,bytes:s.size,mtime:s.mtime.toISOString()});
      }catch(e){errors.push({path:full,error:e.code});}}
  } if(fs.existsSync(dir))visit(dir);return result;
}
function git(args){return cp.execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}}).trimEnd();}
function baseline(){
 const files=git(['ls-files','--cached','--others','--exclude-standard','-z']).split('\0').filter(x=>x&&!slash(x).startsWith('audit-evidence/20261023-paths-changes-audit/'));
 const source=files.filter(x=>fs.existsSync(p.join(root,x))).map(x=>({path:x,sha256:sha(p.join(root,x))}));
 const db=p.join(process.env.APPDATA,'storeflow-desktop/storeflow.sqlite');
 return {at:new Date().toISOString(),head:git(['rev-parse','HEAD']),branch:git(['branch','--show-current']),status:git(['status','--porcelain=v1','-uall']),source,database:fs.existsSync(db)?{path:db,bytes:fs.statSync(db).size,mtime:fs.statSync(db).mtime.toISOString(),sha256:sha(db),wal:fs.existsSync(db+'-wal'),shm:fs.existsSync(db+'-shm')}:null};
}
if(process.argv.includes('--final')){
 const before=read(p.join(out,'baseline.json')),after=baseline();save('boundary-after.json',after);
 const bm=new Map(before.source.map(x=>[x.path,x.sha256]));const differences=after.source.filter(x=>bm.has(x.path)&&bm.get(x.path)!==x.sha256);
 const missing=before.source.filter(x=>!fs.existsSync(p.join(root,x.path)));
 save('boundary-comparison.json',{headUnchanged:before.head===after.head,databaseUnchanged:JSON.stringify(before.database)===JSON.stringify(after.database),preexistingFiles:before.source.length,changed:differences,missing,newFiles:after.source.filter(x=>!bm.has(x.path)).map(x=>x.path)});
 console.log(JSON.stringify(read(p.join(out,'boundary-comparison.json'))));process.exit(0);
}
const initial=baseline();save('baseline.json',initial);console.log('Baseline captured',initial.source.length);
const inv=read(p.join(layout,'inventory.json'));
const shorts=read(p.join(layout,'short-moves.json'));
const rewrites=[...read(p.join(layout,'rewritten.json')).changes,...read(p.join(layout,'short-rewritten.json')).changes];
function finalPath(file){for(const m of shorts){if(norm(file)===norm(m.from)||norm(file).startsWith(norm(m.from)+p.sep))return p.join(m.to,p.relative(m.from,file));}return file;}
const rewritten=new Map(rewrites.map(x=>[norm(finalPath(x.file)),x]));
const moveRows=[], fileRows=[],readErrors=[];
let count=0;
for(const m of inv.moves){
 const stat={from:m.from,to:m.to,oldExists:fs.existsSync(m.from),targetExists:fs.existsSync(m.to),recordedFiles:m.files.length,bytes:m.files.reduce((a,f)=>a+(f.bytes||0),0),same:0,rewritten:0,changed:0,missing:0,errors:0};
 for(const f of m.files){const target=finalPath(m.directory?p.join(m.to,f.path):m.to);let row={oldRoot:m.from,path:target,bytes:f.bytes,expected:f.sha256};
  try{if(!fs.existsSync(target)){row.status='MISSING';stat.missing++;}else {row.actual=sha(target);if(row.actual===f.sha256){row.status='SAME';stat.same++;}else if(rewritten.get(norm(target))?.after===row.actual){row.status='RECORDED_REWRITE';stat.rewritten++;}else{row.status='CHANGED_SINCE_MOVE';stat.changed++;}}}
  catch(e){row.status='READ_ERROR';row.error=e.code;stat.errors++;}
  fileRows.push(row);count++;if(count%5000===0)console.log('Hashed moved files',count);
 }moveRows.push(stat);
}
save('moves-current.json',moveRows);csv('moved-files-sha256.csv',fileRows,['status','path','bytes','expected','actual','oldRoot','error']);
save('moved-differences.json',fileRows.filter(x=>x.status!=='SAME'));
const sourceComparison=inv.source.files.map(x=>{const target=p.join(root,x.path);return{path:x.path,expected:x.sha256,actual:fs.existsSync(target)?sha(target):null};}).map(x=>({...x,status:x.actual===x.expected?'SAME':x.actual?'CHANGED':'MISSING'}));
save('source-vs-layout.json',sourceComparison);
const protectedComparison=inv.protectedFiles.map(x=>({...x,actual:fs.existsSync(x.file)?sha(x.file):null})).map(x=>({...x,status:x.actual===x.sha256?'SAME':x.actual?'CHANGED':'MISSING'}));save('bot-runtime-vs-layout.json',protectedComparison);
const files=walk(root,new Set(['.git']),readErrors);csv('filesystem-inventory.csv',files,['path','bytes','mtime','link']);
const top=new Map();for(const f of files){const rel=p.relative(root,f.path),k=rel.includes(p.sep)?rel.split(p.sep)[0]:'(root files)';const s=top.get(k)||{name:k,files:0,bytes:0};s.files++;s.bytes+=f.bytes;top.set(k,s);}save('directory-sizes.json',[...top.values()].sort((a,b)=>b.bytes-a.bytes));
const stagesRoot=p.join(root,'local-work/stages');const stages=fs.readdirSync(stagesRoot).map(name=>{const prefix=norm(p.join(stagesRoot,name))+p.sep;const ff=files.filter(x=>norm(x.path).startsWith(prefix));return{name,files:ff.length,bytes:ff.reduce((a,f)=>a+f.bytes,0),executables:ff.filter(x=>/\.exe$/i.test(x.path)&&!x.path.includes('node_modules')).map(x=>({path:x.path,bytes:x.bytes})),manifests:ff.filter(x=>/artifacts[^\\/]*\.json$/i.test(x.path)).map(x=>x.path)};});save('stages.json',stages);
const archiveRoot=p.join(root,'local-work/archives');const archiveFiles=files.filter(x=>norm(x.path).startsWith(norm(archiveRoot)+p.sep));
const archives=archiveFiles.filter(x=>/\.(tar\.gz|tgz|zip|bundle|patch)$/i.test(x.path)).map(x=>({...x,sha256:sha(x.path)}));
for(const a of archives.filter(x=>/\.(tar\.gz|tgz|zip)$/i.test(x.path))){try{const list=cp.execFileSync('tar',['-tf',a.path],{encoding:'utf8',maxBuffer:64*1024*1024});const entries=list.split(/\r?\n/).filter(Boolean);a.entries=entries.length;a.listReadable=true;a.unsafeNames=entries.filter(x=>p.isAbsolute(x)||/(^|[\\/])\.\.([\\/]|$)/.test(x));}catch(e){a.listReadable=false;a.error=String(e.message).slice(0,300);}}
save('archives.json',archives);csv('archives.csv',archives,['path','bytes','sha256','entries','listReadable']);
const archiveGroups=fs.readdirSync(p.join(archiveRoot,'storeflow-safety-snapshots')).map(name=>{const ap=p.join(archiveRoot,'storeflow-safety-snapshots',name);const ff=archiveFiles.filter(x=>norm(x.path)===norm(ap)||norm(x.path).startsWith(norm(ap)+p.sep));return{name,files:ff.length,bytes:ff.reduce((a,f)=>a+f.bytes,0)};});save('archive-groups.json',archiveGroups);
const cfg=read(p.join(root,'local-work/CURRENT.json'));
const selected=Object.entries(cfg).map(([key,relative])=>({key,relative,path:p.resolve(root,relative),exists:fs.existsSync(p.resolve(root,relative))}));
const manifest=read(p.resolve(root,cfg.manifest));const bundle=p.resolve(root,cfg.bundle);
const packageHashes=manifest.files.map(x=>{const target=p.join(bundle,x.file);return{file:x.file,historicalAbsolutePath:x.absolutePath,path:target,bytes:x.bytes,exists:fs.existsSync(target),expected:x.sha256,actual:fs.existsSync(target)?sha(target):null};}).map(x=>({...x,match:x.actual===x.expected}));save('selected-bundle.json',{config:cfg,selected,version:manifest.version,packageHashes});
const prompts=walk(p.join(root,'prompts')).filter(x=>/\.md$/i.test(x.path)).map(x=>{const t=fs.readFileSync(x.path,'utf8');return{...x,sha256:sha(x.path),title:t.split(/\r?\n/).find(l=>/^#/.test(l)),lines:t.split(/\r?\n/).length};});save('prompts.json',prompts);
const oldRoots=inv.moves.map(x=>x.from).concat(shorts.map(x=>x.from));
const oldReferences=[];
const textExtensions=new Set(['.md','.txt','.json','.cjs','.mjs','.js','.ts','.tsx','.ps1','.yml','.yaml','.sh','.code-workspace']);
const activeFiles=files.filter(x=>{const rel=slash(p.relative(root,x.path));return!/^local-work\/|^node_modules\/|^dist\/|^release\//.test(rel)&&textExtensions.has(p.extname(x.path).toLowerCase())&&x.bytes<2*1024*1024;});
for(const f of activeFiles){let t;try{t=fs.readFileSync(f.path,'utf8');}catch{continue;}const rel=slash(p.relative(root,f.path));const category=/^prompts\//.test(rel)?'PROMPT':/^(src|scripts|test)\//.test(rel)||/^(OPEN_|SELECT_|AGENTS|START_HERE)/.test(rel)?'ACTIVE':/^docs\//.test(rel)||/^(HANDOFF|README)/.test(rel)?'DOCUMENTATION':'HISTORICAL_EVIDENCE';
 const lines=t.split(/\r?\n/);for(let i=0;i<lines.length;i++){let normalized=lines[i].replace(/\\\\/g,'\\').replace(/\//g,'\\').toLowerCase();const matches=oldRoots.filter(s=>normalized.includes(s.replace(/\//g,'\\').toLowerCase()));if(matches.length)oldReferences.push({file:rel,line:i+1,category,roots:matches.join(' | '),text:lines[i].slice(0,1000)});}}
save('old-path-references.json',oldReferences);csv('old-path-references.csv',oldReferences,['category','file','line','roots','text']);
const archiveMatches=fileRows.filter(x=>norm(x.path).startsWith(norm(archiveRoot)+p.sep));
const summary={createdAt:new Date().toISOString(),root,branch:initial.branch,head:initial.head,gitStatusLines:initial.status.split('\n').filter(Boolean).length,initialMoveRoots:moveRows.length,initialMoveFiles:fileRows.length,initialMoveBytes:moveRows.reduce((s,x)=>s+x.bytes,0),shortMoves:shorts.length,moveTotals:Object.fromEntries([...new Set(fileRows.map(x=>x.status))].map(s=>[s,fileRows.filter(x=>x.status===s).length])),oldPathsRemaining:moveRows.filter(x=>x.oldExists).map(x=>x.from),archives:{totalFiles:archiveFiles.length,bytes:archiveFiles.reduce((a,f)=>a+f.bytes,0),containers:archives.filter(x=>!x.path.endsWith('.patch')).length,patches:archives.filter(x=>x.path.endsWith('.patch')).length,initialManifestFiles:archiveMatches.length,hashDifferences:archiveMatches.filter(x=>x.status!=='SAME').length,listFailures:archives.filter(x=>x.listReadable===false).map(x=>x.path)},sourceVsLayout:{total:sourceComparison.length,changes:sourceComparison.filter(x=>x.status!=='SAME')},botRuntime:{total:protectedComparison.length,changes:protectedComparison.filter(x=>x.status!=='SAME')},filesystem:{files:files.length,bytes:files.reduce((a,f)=>a+f.bytes,0),errors:readErrors},stages:stages.map(({name,files,bytes})=>({name,files,bytes})),prompts:prompts.length,oldReferences:Object.fromEntries([...new Set(oldReferences.map(x=>x.category))].map(s=>[s,oldReferences.filter(x=>x.category===s).length])),selectedBundleAllHashesMatch:packageHashes.every(x=>x.match)};
save('SUMMARY.json',summary);
fs.writeFileSync(p.join(out,'git-status.txt'),initial.status+'\n');fs.writeFileSync(p.join(out,'git-diff-stat.txt'),git(['diff','--stat','HEAD'])+'\n');fs.writeFileSync(p.join(out,'git-uncommitted-numstat.txt'),git(['diff','--numstat','HEAD'])+'\n');fs.writeFileSync(p.join(out,'git-log.txt'),git(['log','-30','--date=iso-strict','--format=%H %ad %s'])+'\n');fs.writeFileSync(p.join(out,'git-committed-since-pass5.txt'),git(['diff','--stat','87d844c..HEAD'])+'\n');
console.log(JSON.stringify(summary));
