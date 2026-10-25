const fs=require('fs'),p=require('path'),crypto=require('crypto');
const root=p.resolve(__dirname,'../..'),baseline=JSON.parse(fs.readFileSync(p.join(__dirname,'BASELINE.json'),'utf8'));
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const changes=[];
for(const [directory,project] of [[p.join(root,'.vscode'),'${workspaceFolder}'],[p.resolve(root,'../.vscode'),'${workspaceFolder}/Excel-Business-Installer_Windows']]){
 const current={};for(const name of ['launch.json','tasks.json','settings.json','extensions.json']){
  const file=p.join(directory,name),before=baseline.originals.find(x=>x.path===file);if(!before||hash(file)!==before.sha256)throw Error('IDE file changed since baseline: '+file);current[name]=JSON.parse(fs.readFileSync(file,'utf8'));
 }
 const runtime=project+'/node_modules/electron/dist/electron.exe';
 const launch={version:'0.2.0',configurations:[...(current['launch.json'].configurations||[]).filter(x=>x.preLaunchTask!=='func: host start'),{name:'StoreFlow: Electron dev (separate profile)',type:'node',request:'launch',runtimeExecutable:runtime,runtimeArgs:['.'],args:['--verify'],cwd:project,preLaunchTask:'StoreFlow: build',console:'integratedTerminal',outputCapture:'std',env:{STOREFLOW_TEST_DATA:project+'/local-work/profiles/dev-debug',ELECTRON_RUN_AS_NODE:null,NODE_OPTIONS:null},skipFiles:['<node_internals>/**']}]};
 const checks=(example)=>({label:example?'StoreFlow: check example':'StoreFlow: check main',type:'process',command:'${env:WINDIR}/System32/WindowsPowerShell/v1.0/powershell.exe',args:['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',project+'/OPEN_STOREFLOW.ps1',...(example?['-Example']:[]),'-Check'],options:{cwd:project},problemMatcher:[]});
 const tasks={version:'2.0.0',tasks:[...(current['tasks.json'].tasks||[]).filter(x=>x.type!=='func'&&x.label!=='func: host start'),{label:'StoreFlow: build',type:'shell',command:'npm.cmd',args:['run','build'],options:{cwd:project},problemMatcher:['$tsc'],group:'build'},{label:'StoreFlow: typecheck',type:'shell',command:'npm.cmd',args:['run','typecheck'],options:{cwd:project},problemMatcher:['$tsc']},checks(false),checks(true)]};
 const settings=Object.fromEntries(Object.entries(current['settings.json']).filter(([k])=>!k.startsWith('azureFunctions.')));
 const extensions={...current['extensions.json'],recommendations:(current['extensions.json'].recommendations||[]).filter(x=>x!=='ms-azuretools.vscode-azurefunctions')};
 for(const [name,value] of Object.entries({'launch.json':launch,'tasks.json':tasks,'settings.json':settings,'extensions.json':extensions})){
  const file=p.join(directory,name);fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');changes.push({path:file,before:baseline.originals.find(x=>x.path===file).sha256,after:hash(file)});
 }
}
fs.writeFileSync(p.join(__dirname,'IDE_CHANGES.json'),JSON.stringify(changes,null,2)+'\n');console.log(JSON.stringify({updated:changes.length,files:changes.map(x=>x.path)}));
