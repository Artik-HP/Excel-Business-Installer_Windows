const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{extractFile}=require('@electron/asar');
const ev=path.resolve(__dirname,'..'),root=path.resolve(ev,'../..'),stage=path.join(root,'local-work/stages',path.basename(ev));
const work=path.join(stage,'x'),build=path.join(stage,'artifacts-final'),asar=path.join(build,'win-unpacked/resources/app.asar');
const archive=path.join(root,'local-work/archives',path.basename(ev)+'-freeze');
const frozen=path.join(archive,'restore-check'),manifest=JSON.parse(fs.readFileSync(path.join(archive,'MANIFEST.json'),'utf8'));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
for(const x of manifest.files){
  const current=fs.readFileSync(path.join(root,x.path)),exported=fs.readFileSync(path.join(work,x.path));
  if(sha(current)!==x.sha256||sha(exported)!==x.sha256)throw Error('Freeze/root/export drift: '+x.path);
}
const files=manifest.files.filter(x=>/^docs\/[^/]+\.(md|txt)$/.test(x.path)&&x.path!=='docs/FINAL_REPORT.md');
for(const x of files){const b=fs.readFileSync(path.join(frozen,x.path));if(!b.equals(extractFile(asar,x.path))||!b.equals(fs.readFileSync(path.join(build,'win-unpacked',x.path))))throw Error('Frozen/ASAR/external mismatch: '+x.path);}
if(!fs.readFileSync(path.join(frozen,'README.md')).equals(fs.readFileSync(path.join(build,'win-unpacked/README.md'))))throw Error('External README differs');
const dist=fs.readdirSync(path.join(work,'dist'),{recursive:true}).filter(x=>fs.statSync(path.join(work,'dist',x)).isFile());
for(const file of dist)if(!fs.readFileSync(path.join(work,'dist',file)).equals(extractFile(asar,path.join('dist',file))))throw Error('Compiled mismatch: '+file);
const hashes=fs.readdirSync(build).filter(x=>/\.(exe|msi)$/.test(x)).map(name=>{const b=fs.readFileSync(path.join(build,name));return {name,bytes:b.length,sha256:sha(b)};});
if(!hashes.some(x=>x.name.endsWith('.msi')))throw Error('MSI missing');
const result={ok:true,sourceFrozenFiles:manifest.files.length,sourceMatchesFrozen:true,exportMatchesFrozen:true,allDocumentsIncludingCommercialPlanMatch:true,documents:files.length,compiledFiles:dist.length,readmeMatches:true,artifacts:hashes,asarSha256:sha(fs.readFileSync(asar)),exeSha256:sha(fs.readFileSync(path.join(build,'win-unpacked/StoreFlow Business Manager.exe')))};
fs.writeFileSync(path.join(ev,'logs/strict-package.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
