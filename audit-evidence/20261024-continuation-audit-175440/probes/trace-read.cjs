const fs=require('node:fs'),path=require('node:path'),JSZip=require('jszip');
const ev=path.resolve(__dirname,'..'),root=path.resolve(ev,'../..'),stage=path.join(root,'local-work/stages',path.basename(ev));
async function main(){
  const file=path.join(stage,'ui-dev-retry/excel-audit-regressions-U0-5c55d-dden-column-keeps-it-hidden/trace.zip');
  const zip=await JSZip.loadAsync(fs.readFileSync(file));const events=[];
  for(const entry of Object.values(zip.files).filter(x=>x.name.endsWith('.trace')))for(const line of (await entry.async('string')).split('\n'))if(line)try{events.push(JSON.parse(line));}catch{}
  const frames=events.filter(x=>x.type==='screencast-frame');const last=frames.at(-1);
  if(last){const item=zip.file('resources/'+last.sha1);if(item)fs.writeFileSync(path.join(ev,'logs/failed-ui-last-frame.jpeg'),await item.async('nodebuffer'));}
  const relevant=events.filter(x=>['before','after','console','event'].includes(x.type)).slice(-35);
  fs.writeFileSync(path.join(ev,'logs/failed-ui-events.json'),JSON.stringify(relevant,null,2));
  console.log(JSON.stringify({frames:frames.length,last,events:relevant.filter(x=>x.type!=='event').map(x=>({type:x.type,method:x.method,params:x.params,error:x.error,result:x.result,text:x.text}))},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
