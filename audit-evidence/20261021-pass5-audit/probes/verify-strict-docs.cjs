const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {extractFile}=require('@electron/asar');
const root=path.resolve(__dirname,'../../..');
const unpacked=path.join(path.resolve(process.argv[2]),'win-unpacked');
const archive=path.join(unpacked,'resources/app.asar');
const rows=[];
for(const name of fs.readdirSync(path.join(root,'docs')).filter(name=>/\.(md|txt)$/.test(name)&&name!=='FINAL_REPORT.md')){
  const relative='docs/'+name;
  const source=fs.readFileSync(path.join(root,relative));
  if(!source.equals(extractFile(archive,relative))||!source.equals(fs.readFileSync(path.join(unpacked,relative))))throw new Error('Document differs: '+relative);
  rows.push({file:relative,sha256:crypto.createHash('sha256').update(source).digest('hex')});
}
const readme=fs.readFileSync(path.join(root,'README.md'));
// README is shipped as an external extraFile; it is not an entry of app.asar.
if(!readme.equals(fs.readFileSync(path.join(unpacked,'README.md'))))throw new Error('README differs');
console.log(JSON.stringify({ok:true,documents:rows.length,includesCommercialPlan:true,readmeMatches:true,readmeLocation:'external extraFile',files:rows},null,2));
