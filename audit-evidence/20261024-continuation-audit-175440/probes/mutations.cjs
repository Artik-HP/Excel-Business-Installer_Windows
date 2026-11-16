const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const ev=path.resolve(__dirname,'..'),root=path.resolve(ev,'../..'),stage=path.join(root,'local-work/stages',path.basename(ev));
const source='src/core/integrations/store.ts',sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const before=sha(path.join(root,source)),results=[];
for(const kind of ['quarantine-refusal','quarantine-collision']){
  const dest=path.join(stage,'mutations',kind);
  if(fs.existsSync(dest))throw Error('Mutation copy exists');
  fs.mkdirSync(dest,{recursive:true});
  for(const name of [source,'src/shared/integrations.ts','test/integration-store-recovery.test.ts','vitest.config.ts','package.json']){
    fs.mkdirSync(path.dirname(path.join(dest,name)),{recursive:true});fs.copyFileSync(path.join(root,name),path.join(dest,name));
  }
  fs.symlinkSync(path.join(root,'node_modules'),path.join(dest,'node_modules'),'junction');
  let code=fs.readFileSync(path.join(dest,source),'utf8');
  if(kind==='quarantine-refusal'){
    const start=code.indexOf('// Пока исходный файл не сохранён');
    const end=code.indexOf('\n      }',start);
    if(start<0||end<0)throw Error('Missing refusal mutation target');
    code=code.slice(0,start)+'/* mutation: continue after failed quarantine */'+code.slice(end);
  } else {
    const from='${Date.now()}-${randomUUID()}';
    if(!code.includes(from))throw Error('Missing collision mutation target');
    code=code.replace(from,'${Date.now()}');
  }
  fs.writeFileSync(path.join(dest,source),code);
  const execution=cp.spawnSync(process.execPath,[path.join(root,'node_modules/vitest/vitest.mjs'),'run','--root',dest,'test/integration-store-recovery.test.ts','--reporter=json','--outputFile',path.join(ev,'logs',kind+'-mutation.json')],{cwd:dest,encoding:'utf8',windowsHide:true,env:{...process.env,TEMP:path.join(stage,'t'),TMP:path.join(stage,'t')},maxBuffer:4*1024*1024});
  fs.writeFileSync(path.join(ev,'logs',kind+'-mutation.txt'),execution.stdout+'\n'+execution.stderr);
  if(execution.error)throw execution.error;
  const report=JSON.parse(fs.readFileSync(path.join(ev,'logs',kind+'-mutation.json'),'utf8'));
  const expectedFailures=kind==='quarantine-refusal'?2:1;
  results.push({kind,exit:execution.status,failed:report.numFailedTests,expectedFailures,killed:execution.status===1&&report.numFailedTests===expectedFailures});
}
const result={results,sourceUnchanged:sha(path.join(root,source))===before};
fs.writeFileSync(path.join(ev,'logs/mutations.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
if(!result.sourceUnchanged||results.some(x=>!x.killed))process.exitCode=1;
