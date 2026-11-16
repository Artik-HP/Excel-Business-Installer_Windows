const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),JSZip=require('jszip');
const ev=path.resolve(__dirname,'..'),root=path.resolve(ev,'../..'),name=path.basename(ev),stage=path.join(root,'local-work/stages',name);
const destination=path.join(root,'local-work/archives',name+'-evidence');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const below=(base,target)=>target.toLowerCase().startsWith(base.toLowerCase()+path.sep);
function collect(dir){const result=[];for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(fs.lstatSync(file).isSymbolicLink())throw Error('Evidence link refused');if(entry.isDirectory())result.push(...collect(file));else if(entry.isFile())result.push(file);}return result;}
async function main(){
  if(fs.existsSync(destination))throw Error('Evidence archive exists');
  const dirs=[ev,...['screenshots-dev-retry','screenshots-dev-final','screenshots-u04-repeat','screenshots-packaged','ui-dev-retry','ui-dev-final','ui-u04-repeat','ui-packaged','test-results'].map(x=>path.join(stage,x)).filter(x=>fs.existsSync(x))];
  const files=[...new Set(dirs.flatMap(collect))].sort(),zip=new JSZip(),manifest=[];
  for(const file of files){if(!below(root,file))throw Error('Evidence outside project');const relative=path.relative(root,file).replaceAll('\\','/'),bytes=fs.readFileSync(file);zip.file(relative,bytes);manifest.push({path:relative,bytes:bytes.length,sha256:sha(bytes)});}
  fs.mkdirSync(destination,{recursive:true});
  const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:6}});
  fs.writeFileSync(path.join(destination,'EVIDENCE.zip'),bytes,{flag:'wx'});
  const packed=await JSZip.loadAsync(fs.readFileSync(path.join(destination,'EVIDENCE.zip')),{checkCRC32:true});
  const restored=path.join(destination,'restore-check');fs.mkdirSync(restored);
  for(const file of manifest){const output=path.resolve(restored,file.path);if(!below(restored,output))throw Error('Unsafe archive entry');const data=await packed.file(file.path).async('nodebuffer');if(sha(data)!==file.sha256||data.length!==file.bytes)throw Error('Evidence differs');fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,data,{flag:'wx'});if(sha(fs.readFileSync(output))!==file.sha256)throw Error('Restored evidence differs');}
  fs.writeFileSync(path.join(destination,'MANIFEST.json'),JSON.stringify({at:new Date().toISOString(),zip:{bytes:bytes.length,sha256:sha(bytes)},files:manifest},null,2));
  const result={ok:true,files:manifest.length,zipCrcValid:true,allHashesMatch:true,restored:true,zipSha256:sha(bytes),directory:destination};
  fs.writeFileSync(path.join(destination,'VERIFIED.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
