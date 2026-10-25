const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const ev=path.resolve(__dirname,'..'),root=path.resolve(ev,'../..'),stage=path.join(root,'local-work/stages',path.basename(ev));
const archive=path.join(root,'local-work/archives',path.basename(ev)+'-freeze');
const source=path.join(archive,'restore-check'),dest=path.join(stage,'x');
if(fs.existsSync(dest))throw Error('Export directory already exists');
const manifest=JSON.parse(fs.readFileSync(path.join(archive,'MANIFEST.json'),'utf8'));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
for(const file of manifest.files){
  const data=fs.readFileSync(path.join(source,file.path));
  if(sha(data)!==file.sha256||sha(fs.readFileSync(path.join(root,file.path)))!==file.sha256)throw Error('Freeze differs: '+file.path);
  const target=path.resolve(dest,file.path);
  if(!target.toLowerCase().startsWith(dest.toLowerCase()+path.sep))throw Error('Unsafe export path');
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,data,{flag:'wx'});
}
const git=args=>cp.execFileSync('git',args,{cwd:dest,encoding:'utf8',windowsHide:true});
git(['init','-q']);
const origin=cp.execFileSync('git',['remote','get-url','origin'],{cwd:root,encoding:'utf8',windowsHide:true}).trim();
git(['remote','add','origin',origin]);
fs.writeFileSync(path.join(ev,'logs/export.json'),JSON.stringify({ok:true,files:manifest.files.length,sourceSnapshot:archive,output:dest,origin,noProfilesCopied:true},null,2));
console.log(JSON.stringify({ok:true,files:manifest.files.length,output:dest}));
