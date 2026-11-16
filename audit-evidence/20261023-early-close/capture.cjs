const fs=require('fs'),p=require('path'),crypto=require('crypto'),cp=require('child_process');
const root=p.resolve(__dirname,'../..'),out=__dirname,sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const metadata=f=>({path:f,bytes:fs.statSync(f).size,mtime:fs.statSync(f).mtime.toISOString(),sha256:sha(f),wal:fs.existsSync(f+'-wal'),shm:fs.existsSync(f+'-shm')});
const snapshot=JSON.parse(fs.readFileSync(p.join(root,'local-work/archives/20261023-early-close-initial/MANIFEST.json'),'utf8'));
const git=a=>cp.execFileSync('git',a,{cwd:root,encoding:'utf8',env:{...process.env,GIT_OPTIONAL_LOCKS:'0'},maxBuffer:32*1024*1024});
const all=git(['ls-files','--cached','--others','--exclude-standard','-z']).split('\0').filter(f=>f&&!f.replace(/\\/g,'/').startsWith('audit-evidence/20261023-early-close/')&&fs.existsSync(p.join(root,f))&&fs.statSync(p.join(root,f)).isFile()).map(f=>({path:f,sha256:sha(p.join(root,f))}));
const b={at:new Date().toISOString(),head:git(['rev-parse','HEAD']).trim(),branch:git(['branch','--show-current']).trim(),status:git(['status','--porcelain=v1','-uall']),source:snapshot.files,allFiles:all,protected:['local-work/CURRENT.json','local-work/profiles/main/storeflow.sqlite','local-work/profiles/example/storeflow.sqlite'].map(f=>metadata(p.join(root,f))),database:metadata(p.join(process.env.APPDATA,'storeflow-desktop/storeflow.sqlite')),bot:JSON.parse(fs.readFileSync(p.join(root,'local-work/layout-20261023/inventory.json'),'utf8')).protectedFiles.map(x=>({path:x.file,sha256:sha(x.file)}))};
// Windows names are case-insensitive: the first capture's BASELINE.json collided
// with the probe's baseline.json. Preserve that probe as REPRODUCTION_BEFORE.json.
// Recover only source-before hashes from the immutable pre-edit snapshot. Other
// file/protected metadata below is explicitly a fresh observation, not invented
// historical evidence.
b.provenance={sourceBefore:snapshot.createdAt,sourceManifest:'local-work/archives/20261023-early-close-initial/MANIFEST.json',otherMetadata:'fresh observation after the isolated reproduction; initial metadata capture was overwritten by a case-insensitive filename collision'};
if(fs.existsSync(p.join(out,'STATE_SOURCE_BEFORE_AND_PROTECTED.json')))throw Error('State exists');fs.writeFileSync(p.join(out,'STATE_SOURCE_BEFORE_AND_PROTECTED.json'),JSON.stringify(b,null,2)+'\n');fs.mkdirSync(p.join(root,'local-work/stages/20261023-early-close'),{recursive:true});console.log(JSON.stringify({source:b.source.length,allFiles:all.length,head:b.head,database:b.database.sha256}));
