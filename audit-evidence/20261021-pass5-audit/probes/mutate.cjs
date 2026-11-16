const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../..');
const clone=fs.mkdtempSync(path.join(os.tmpdir(),'storeflow-pass5-mutations-'));
const logs=path.resolve(__dirname,'../logs/mutations-verified');
fs.mkdirSync(logs,{recursive:true});
for(const name of ['src','test','scripts','docs','assets','build'])fs.cpSync(path.join(root,name),path.join(clone,name),{recursive:true});
for(const name of fs.readdirSync(root))if(fs.statSync(path.join(root,name)).isFile() && /\.(json|cjs|mjs|ts|md|html)$/.test(name))fs.copyFileSync(path.join(root,name),path.join(clone,name));
fs.symlinkSync(path.join(root,'node_modules'),path.join(clone,'node_modules'),'junction');
const originals=new Map();
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
function mutate(relative,fn){const file=path.join(clone,relative);const before=fs.readFileSync(file);originals.set(relative,before);const after=fn(before.toString());if(after===before.toString())throw new Error('Mutation missed '+relative);fs.writeFileSync(file,after);}
function run(name,command){const fd=fs.openSync(path.join(logs,name+'.log'),'w');const start=Date.now();const result=cp.spawnSync('cmd.exe',['/d','/s','/c',command],{cwd:clone,env:process.env,windowsHide:true,stdio:['ignore',fd,fd]});fs.closeSync(fd);const item={name,exit:result.status,seconds:Math.round((Date.now()-start)/1000)};console.log(JSON.stringify(item));return item;}
const results=[];
try{
  mutate('src/renderer/App.tsx',s=>s.replace('if (!current()) return;','// MUTATION: accept an obsolete snapshot'));
  for(const name of ['PurchaseOrders','Purchasing','DocJournal','Documents'])mutate('src/renderer/'+name+'.tsx',s=>s.replaceAll('if (live) setRows(result);','setRows(result);').replaceAll('if (live) setPosted(result);','setPosted(result);').replaceAll('if (live) setOrders(result);','setOrders(result);'));
  mutate('src/core/documents/style.ts',s=>s.replace('.sfd-company>div,.sfd-party{min-width:0;overflow-wrap:anywhere}','/* MUTATION: no long-name wrapping */').replace('.sfd .l{text-align:left;overflow-wrap:anywhere}', '.sfd .l{text-align:left}'));
  results.push(run('build-mutated','npm.cmd run build'));
  if(results[0].exit!==0)throw new Error('Mutated build failed: mutation cannot be assessed');
  results.push(run('ui-mutated','npx.cmd playwright test test/ui/request-races.spec.ts test/ui/print-boundaries.spec.ts --reporter=line'));
  // The previous implementation is taken from HEAD into the isolated copy, never into the shared checkout.
  const previous=cp.execFileSync('git',['show','HEAD:src/core/connections/sync.ts'],{cwd:root});
  const sync='src/core/connections/sync.ts';originals.set(sync,fs.readFileSync(path.join(clone,sync)));fs.writeFileSync(path.join(clone,sync),previous);
  results.push(run('sync-mutated','npx.cmd vitest run test/sync-result.test.ts'));
}finally{
  for(const [relative,data] of originals)fs.writeFileSync(path.join(clone,relative),data);
  const restored=[...originals].every(([relative,data])=>hash(fs.readFileSync(path.join(clone,relative)))===hash(data));
  fs.writeFileSync(path.join(logs,'summary.json'),JSON.stringify({clone,results,restored,sourceFiles:[...originals.keys()]},null,2));
  console.log(JSON.stringify({clone,restored}));
}
const ui=fs.readFileSync(path.join(logs,'ui-mutated.log'),'utf8');
const unit=fs.readFileSync(path.join(logs,'sync-mutated.log'),'utf8');
if(!/6 failed/.test(ui) || !/5 failed/.test(unit))throw new Error('Not every intended mutation was caught; inspect individual failures');
console.log('All 6 UI/layout regressions and 5 sync scenarios reject the reintroduced defects');
