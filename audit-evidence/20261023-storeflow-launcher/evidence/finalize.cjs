const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const stage=__dirname,project=path.resolve(stage,'../..'),report=path.join(project,'audit-evidence/20261023-storeflow-launcher'),evidence=path.join(report,'evidence');
const read=name=>fs.readFileSync(path.join(stage,name),'utf8').replace(/^\uFEFF/,'');
const json=name=>JSON.parse(read(name));
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
execFileSync(process.execPath,[path.join(stage,'check-boundary.cjs')],{cwd:project,stdio:'inherit'});
const exits={};for(const name of ['typecheck','lint','tests','ui-packaged','package-verification','qa-launcher','shortcuts-live']){exits[name]=Number(read(name+'.exit').trim());if(exits[name]!==0)throw new Error('Failed check: '+name);}
const tests=read('tests.txt');if(!/1703 passed/.test(tests))throw new Error('Expected fresh complete test result');
const boundary=json('boundary.json'),qa=json('qa-launcher.json'),shortcuts=json('shortcuts-live.json');
const result={completedAt:new Date().toISOString(),head:boundary.head,unitTests:1703,newWindowsLauncherCases:35,unitFiles:111,packagedUiCases:6,checks:exits,...boundary,mainRecovery:qa.mainRecovery,exampleWorkflow:qa.exampleWorkflow,activeAppSelectionGuard:qa.activeAppSelectionGuard,shortcuts,currentBundleUnchanged:true,binaryVersion:'0.4.2',rebuilt:false,installed:false,published:false,committed:false,pushed:false,openIssues:['Immediate close before renderer readiness can time out; see OPEN_ISSUES.md']};
fs.mkdirSync(evidence,{recursive:true});
for(const name of fs.readdirSync(stage))if(/\.(json|txt|exit|png|cjs|mjs|ps1)$/.test(name)&&!name.endsWith('.before.ps1'))fs.copyFileSync(path.join(stage,name),path.join(evidence,name));
const files=[['OPEN_STOREFLOW.ps1','OPEN_STOREFLOW.before.ps1'],['START_HERE.md','START_HERE.before.md'],['SELECT_STOREFLOW_BUILD.ps1'],['scripts/storeflow-local.ps1'],['test/local-launcher.test.ts'],['prompts/storeflow/STOREFLOW_LAUNCHER_NEXT_STAGE_PROMPT_2026-10-23.md']];
let patch='';const changes=[];
for(const [relative,before]of files){const next=fs.readFileSync(path.join(project,relative)),previous=before?fs.readFileSync(path.join(stage,before)):null;const lines=bytes=>bytes.toString('utf8').replace(/\r\n/g,'\n').replace(/\n$/,'').split('\n');const oldLines=previous?lines(previous):[],newLines=lines(next);patch+='diff --git a/'+relative+' b/'+relative+'\n'+(!previous?'new file mode 100644\n':'')+'--- '+(previous?'a/'+relative:'/dev/null')+'\n+++ b/'+relative+'\n@@ -'+(oldLines.length?'1,'+oldLines.length:'0,0')+' +1,'+newLines.length+' @@\n'+oldLines.map(s=>'-'+s+'\n').join('')+newLines.map(s=>'+'+s+'\n').join('');changes.push({path:relative,before:previous?hash(previous):null,after:hash(next)});}
fs.writeFileSync(path.join(report,'STAGE_DELTA.patch'),patch);
fs.writeFileSync(path.join(report,'CHANGES.json'),JSON.stringify(changes,null,2));
fs.writeFileSync(path.join(evidence,'RESULT.json'),JSON.stringify(result,null,2));
fs.writeFileSync(path.join(report,'RESULT.json'),JSON.stringify(result,null,2));
fs.writeFileSync(path.join(stage,'RESULT.json'),JSON.stringify(result,null,2));
fs.writeFileSync(path.join(evidence,'git-final.txt'),execFileSync('git',['status','--porcelain=v1'],{cwd:project,encoding:'utf8'}));
console.log(JSON.stringify({unitTests:result.unitTests,newCases:result.newWindowsLauncherCases,checks:exits,sourcePreserved:boundary.preexistingSourceChanged.length===0,botPreserved:boundary.botChanged.length===0,dbPreserved:boundary.workingDatabaseUnchanged,patchSha256:hash(Buffer.from(patch)),report}));
