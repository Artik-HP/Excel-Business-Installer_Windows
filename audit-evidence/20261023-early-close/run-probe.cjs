const fs=require('fs'),p=require('path'),cp=require('child_process');
const root=p.resolve(__dirname,'../..'),work=p.join(root,'local-work/stages/20261023-early-close');
const name=process.argv[2];if(!/^[a-z0-9-]+$/.test(name||''))throw Error('Unique case name required');
const dir=p.join(work,name);if(fs.existsSync(dir))throw Error('Case already exists');fs.mkdirSync(dir,{recursive:true});
const env={...process.env,STOREFLOW_TEST_DATA:p.join(dir,'profile'),SF_CLOSE_PROBE_LOG:p.join(dir,'events.json'),SF_CLOSE_PROJECT:root};delete env.ELECTRON_RUN_AS_NODE;
const run=cp.spawnSync(require(p.join(root,'node_modules/electron')), [p.join(__dirname,'probe-entry.cjs'),'--verify'],{cwd:root,env,encoding:'utf8',timeout:40000,windowsHide:true});
fs.writeFileSync(p.join(dir,'stdout.txt'),run.stdout||'');fs.writeFileSync(p.join(dir,'stderr.txt'),run.stderr||'');
const log=fs.existsSync(env.SF_CLOSE_PROBE_LOG)?JSON.parse(fs.readFileSync(env.SF_CLOSE_PROBE_LOG,'utf8')):{events:[]};const r={case:name,exit:run.status,error:run.error?.message,...log};fs.writeFileSync(p.join(__dirname,name+'.json'),JSON.stringify(r,null,2)+'\n');console.log(JSON.stringify(r));if(run.error)process.exitCode=1;
