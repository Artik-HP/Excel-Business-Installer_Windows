import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {generateKeyPairSync,randomUUID,createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {Service} from '../../src/core/service.ts';
import {BackupCenter} from '../../src/core/backup-center.ts';
import {Licensing} from '../../src/core/licensing.ts';
import {ConnectorStore} from '../../src/core/connectors/store.ts';
import {ConnectorHub} from '../../src/core/connectors/index.ts';
import {connectorConfigSchema} from '../../src/shared/connectors.ts';
import {LicenseEngine} from '../../server/license-manager/engine.mjs';
import {planSmartMove} from '../../src/core/smart-move/engine.ts';
import {dataset,row,stores} from '../../test/helpers/smart-move.ts';
import {utils,write,read} from 'xlsx';
import JSZip from 'jszip';
import {patchWorkbook} from '../../src/core/trading/ooxml.ts';
import {readTableFile} from '../../src/core/table/formats.ts';
import {Updates} from '../../src/core/updates.ts';
import ExcelJS from 'exceljs';
import {openTradeFiles,tradeView} from '../../src/core/trading/workbook.ts';
import {readTradeSession,writeTradeSession} from '../../src/core/trading/session-file.ts';
import {TradeRecoveryStore} from '../../src/core/trading/recovery.ts';
import {allocationRuleSchema} from '../../src/shared/trading.ts';
import {buildManual,buildManualHtml} from '../../scripts/build-user-manual.ts';

const base=path.resolve('local-work/stages/20261102-deep-audit');
fs.mkdirSync(base,{recursive:true});
const auditTemp=path.join(base,'temp');fs.mkdirSync(auditTemp,{recursive:true});
process.env.TEMP=auditTemp;process.env.TMP=auditTemp;
const root=fs.mkdtempSync(path.join(base,'proof-'));
const results=[];
async function check(id:string,fn:()=>unknown){try{const evidence=await fn();results.push({id,executed:true,evidence});}catch(e){results.push({id,executed:false,error:String(e)});}}
const cipher={available:()=>true,encrypt:(s:string)=>Buffer.from(s),decrypt:(s:Buffer)=>s.toString()};

await check('A01-mixed-fractional-weights',()=>{
  const input=dataset([row('S','P',{stock:30}),row('A','P',{stock:10,sales:10}),row('B','P',{stock:10,sales:5})],stores('S','A','B'));
  const plan=planSmartMove(input,{sources:{mode:'only',stores:['S']},targets:{mode:'only',stores:['A','B']},strategy:{kind:'proportional',metric:'turnover'}});
  return {ok:plan.ok,problems:plan.problems,turnover:{A:1,B:0.5},expected:{A:20000,B:10000},actual:plan.lines.map(l=>({to:l.to,qty:l.qty}))};
});

await check('A02-stale-license-lock',()=>{
  const directory=path.join(root,'stale-lock');
  const engineUrl=pathToFileURL(path.resolve('server/license-manager/engine.mjs')).href;
  const child=spawnSync(process.execPath,['--input-type=module','-e',`import {LicenseEngine} from ${JSON.stringify(engineUrl)};import {generateKeyPairSync} from 'node:crypto';new LicenseEngine({directory:${JSON.stringify(directory)},privateKey:generateKeyPairSync('ed25519').privateKey});process.exit(0);`],{windowsHide:true,encoding:'utf8'});
  let restart='started';try{new LicenseEngine({directory,privateKey:generateKeyPairSync('ed25519').privateKey}).close();}catch(e){restart=(e as Error).message;}
  return {childExit:child.status,lockExists:fs.existsSync(path.join(directory,'writer.lock')),restart};
});

await check('A03-clock-repair-restart',async()=>{
  const keys=generateKeyPairSync('ed25519'),at=Date.UTC(2026,10,2,12);
  let clock=at+86400000;
  const engine=new LicenseEngine({directory:path.join(root,'clock-server'),privateKey:keys.privateKey,now:()=>at});
  try{
    const issued=engine.create({owner:'Synthetic audit',plan:'monthly'});
    const options={files:[path.join(root,'clock-a.json'),path.join(root,'clock-b.json')],publicKey:keys.publicKey.export({type:'spki',format:'pem'}).toString(),serverUrl:'http://127.0.0.1:17843',clock:()=>clock,monotonic:()=>0,fetch:async(_url:unknown,init:RequestInit)=>Response.json(engine.activate(JSON.parse(String(init.body))))};
    const client=new Licensing(options);client.start();clock=at;
    const activated=await client.activateOnline(issued.key);
    const stored=JSON.parse(fs.readFileSync(options.files[0],'utf8')).data;
    const restarted=new Licensing(options).status();
    return {activated:{status:activated.status,writable:activated.writable},storedStartAfterLastSeen:stored.started>stored.lastSeen,restarted:{status:restarted.status,writable:restarted.writable}};
  }finally{engine.close();}
});

await check('A04-connector-stale-success',async()=>{
  const store=new ConnectorStore(path.join(root,'connector.json'),cipher);
  store.save('github',true,connectorConfigSchema.parse({owner:'old',repo:'repo'}));
  let resolve:(response:Response)=>void=()=>{};
  const hub=new ConnectorHub(store,async()=>new Promise<Response>(done=>{resolve=done;}));
  const pending=hub.handle('connectorRun',{id:'github',operation:'test'});
  store.save('github',true,connectorConfigSchema.parse({owner:'new',repo:'other'}));
  resolve(Response.json({id:1,full_name:'old/repo',private:false,default_branch:'main'}));
  const response=await pending;
  return {response,currentOwner:store.get('github').config.owner,currentStatus:store.get('github').status,lastCheck:store.get('github').lastCheck?.ok};
});

await check('A05-connector-invalid-health',async()=>{
  const store=new ConnectorStore(path.join(root,'health.json'),cipher);
  store.save('neon',true,connectorConfigSchema.parse({baseUrl:'https://backend.invalid'}));store.setSecret('neon','synthetic-audit-only');
  const hub=new ConnectorHub(store,async()=>Response.json({ok:false,error:'database unavailable'}));
  const response=await hub.handle('connectorRun',{id:'neon',operation:'test'});
  return {response,status:store.get('neon').status};
});

await check('A06-demo-suppresses-real-backup',async()=>{
  const svc=new Service(path.join(root,'profile'));
  let now=Date.UTC(2026,10,2,13);
  const center=new BackupCenter(svc,{now:()=>now});
  try{
    center.policy({enabled:true,intervalHours:24,keepDays:30,keepCount:30,maxMiB:2048});
    await svc.execute('demo',{enabled:true});
    const demo=await center.automatic();
    await svc.execute('demo',{enabled:false});now+=60000;
    const real=await center.automatic();
    return {demoCreated:Boolean(demo),realCreated:Boolean(real),realAutomaticArchives:center.list().items.filter(f=>f.automatic&&f.id.includes('-real-')).length};
  }finally{svc.workflow.dispose();svc.db.close();}
});

await check('A07-trade-export-text-corruption',async()=>{
  const book=utils.book_new();utils.book_append_sheet(book,utils.aoa_to_sheet([['SKU'],['original']]),'Data');
  const before=write(book,{type:'buffer',bookType:'xlsx'}) as Buffer;
  const expected='_x0041_\rZ';
  const after=await patchWorkbook(before,[{sheet:'Data',row:2,column:0,value:expected}]);
  fs.writeFileSync(path.join(root,'trade-escape.xlsx'),after);
  const oracle=read(after,{type:'buffer'}).Sheets.Data.A2.v;
  const external=new ExcelJS.Workbook();await external.xlsx.load(after);const excelJS=external.worksheets[0].getCell('A2').value;
  const own=(await readTableFile(path.join(root,'trade-escape.xlsx'))).sheets[0].rows[0][0];
  return {expected,independentSheetJS:oracle,independentExcelJS:excelJS,ownReader:own,corrupted:oracle!==expected};
});

await check('A08-xlsx-read-missing-unescape',async()=>{
  const book=utils.book_new();utils.book_append_sheet(book,utils.aoa_to_sheet([['SKU'],['placeholder']]),'Data');
  const zip=await JSZip.loadAsync(write(book,{type:'buffer',bookType:'xlsx'}) as Buffer);
  zip.file('xl/worksheets/sheet1.xml',(await zip.file('xl/worksheets/sheet1.xml')!.async('string')).replace('placeholder','line_x000D_end'));
  const bytes=await zip.generateAsync({type:'nodebuffer'});const file=path.join(root,'encoded-text.xlsx');fs.writeFileSync(file,bytes);
  const expected=read(bytes,{type:'buffer'}).Sheets.Data.A2.v;
  const own=(await readTableFile(file)).sheets[0].rows[0][0];
  return {xmlText:'line_x000D_end',expectedBySpecification:'line\rend',independentSheetJS:expected,ownReader:own,corrupted:own!==expected};
});

await check('A09-installer-cache-growth',async()=>{
  const directory=path.join(root,'updates'),bytes=Buffer.from('synthetic installer for audit - never executed');
  const prefix='https://github.com/Artik-HP/Excel-Business-Installer_Windows/releases/';
  const metadata={tag_name:'v5.5.0',draft:false,prerelease:false,published_at:'2026-11-02T00:00:00Z',body:'Synthetic',html_url:prefix+'tag/v5.5.0',assets:[{id:1,name:'StoreFlow-Setup-5.5.0.exe',size:bytes.length,digest:'sha256:'+createHash('sha256').update(bytes).digest('hex'),browser_download_url:prefix+'download/v5.5.0/StoreFlow-Setup-5.5.0.exe'}]};
  const transport=async(url:string)=>url.includes('api.github.com')?Response.json(metadata):new Response(bytes);
  const updates=new Updates(directory,'5.4.0',transport);await updates.check();
  const ids=[];for(let i=0;i<3;i++)ids.push((await updates.download(1)).id);
  const restarted=new Updates(directory,'5.4.0',transport);await restarted.check();
  let priorDownloadUsable=true;try{await restarted.installer(ids[0]);}catch{priorDownloadUsable=false;}
  return {downloadsOfSameAsset:3,filesAfterRestart:fs.readdirSync(directory).filter(f=>f.endsWith('.exe')).length,priorDownloadUsable,installExecuted:false};
});

await check('A10-session-restore-canonical-temp',async()=>{
  const source=path.join(root,'session-source.csv');fs.writeFileSync(source,'SKU;Store;Stock\n001;Audit;5');
  const session=await openTradeFiles([source]),view=tradeView(session);
  const draft={selected:view.tables.map(t=>t.id),table:view.tables[0].id,mapping:{},rules:[allocationRuleSchema.parse({name:'audit'})],blankNumbers:'reject' as const,scope:'store' as const,excelVersion:'2007' as const,search:'',onlyPurchase:false};
  const file=path.join(root,'valid.sftsession');await writeTradeSession(session,draft,file);
  const validBefore=Boolean((await readTradeSession(file)).session.tables.length);
  const recoveryProfile=path.join(root,'recovery-profile');fs.mkdirSync(recoveryProfile);
  const recovery=new TradeRecoveryStore(recoveryProfile),id=randomUUID();await recovery.checkpoint('audit',false,id,session,draft);
  const originals=[file,...fs.readdirSync(recoveryProfile,{recursive:true}).filter(name=>String(name).endsWith('.sftsession')).map(name=>path.join(recoveryProfile,String(name)))];
  const hashes=originals.map(file=>({file,hash:createHash('sha256').update(fs.readFileSync(file)).digest('hex')}));
  const real=path.join(root,'temp-real'),alias=path.join(root,'temp-alias');fs.mkdirSync(real);fs.symlinkSync(real,alias,'junction');
  const prior={TEMP:process.env.TEMP,TMP:process.env.TMP};process.env.TEMP=alias;process.env.TMP=alias;
  let sessionError:string|null=null,recoveryError:string|null=null;
  try{try{await readTradeSession(file);}catch(e){sessionError=(e as Error).message;}try{await recovery.restore('audit',false,id);}catch(e){recoveryError=(e as Error).message;}}
  finally{for(const[key,value]of Object.entries(prior))if(value===undefined)delete process.env[key];else process.env[key]=value;}
  const originalAndCheckpointRetained=hashes.length>1&&hashes.every(entry=>fs.existsSync(entry.file)&&createHash('sha256').update(fs.readFileSync(entry.file)).digest('hex')===entry.hash);
  return {validBefore,tempPathCanonicalized:fs.realpathSync.native(alias)!==alias,sessionError,recoveryError,originalAndCheckpointRetained,verifiedOriginalFiles:hashes.length};
});

await check('A11-generated-guide-crlf',()=>{
  const checkout=(file:string)=>spawnSync('git',['-c','core.autocrlf=true','cat-file','--filters','--path='+file,'HEAD:'+file],{encoding:'utf8',windowsHide:true});
  const markdown=checkout('docs/USER_MANUAL_RU.md'),html=checkout('docs/USER_MANUAL_RU.html');
  if(markdown.status!==0||html.status!==0)throw Error('Cannot reproduce Git checkout filtering');
  const generated=buildManual(),windowsCheckout=markdown.stdout;
  return {gitFilterExit:markdown.status,checkoutHasCRLF:windowsCheckout.includes('\r\n'),sameContentAfterNewlineNormalization:windowsCheckout.replaceAll('\r\n','\n')===generated,strictFreshnessAssertionPasses:windowsCheckout===generated,htmlStrictAssertionPasses:html.stdout===buildManualHtml(windowsCheckout)};
});

await check('C01-independent-ledger-invariants',async()=>{
  const svc=new Service(path.join(root,'ledger-control'));let cases=0,seed=654321;
  const rand=(max:number)=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%max;};
  const halfUp=(a:number,b:number)=>Number((BigInt(a)*BigInt(b)+500n)/1000n);
  try{
    const store=svc.ledger.saveStore({name:'Synthetic audit warehouse',address:'',contact:'',active:true});
    for(let i=0;i<60;i++){
      const qty=1002+rand(10000),price=1+rand(100000),salePrice=1+rand(100000),sold=2+rand(qty-1);
      const product=svc.ledger.saveProduct({sku:'AUDIT-'+i,name:'Audit '+i,unit:'kg',cost:price,price:salePrice});
      const receipt={id:randomUUID(),kind:'receipt' as const,store:store.id,lines:[{product:product.id,qty,price}]};
      svc.ledger.post(receipt);const count=svc.db.one<{n:number}>('SELECT COUNT(*) n FROM documents')!.n;svc.ledger.post(receipt);
      if(svc.db.one<{n:number}>('SELECT COUNT(*) n FROM documents')!.n!==count)throw Error('Idempotency');
      const sale=svc.ledger.post({id:randomUUID(),kind:'sale',store:store.id,lines:[{product:product.id,qty:sold,price:salePrice}]});
      const line=svc.ledger.lines(sale.id)[0],first=1+rand(sold-1);
      const a=svc.ledger.returnSale({id:randomUUID(),sale:sale.id,lines:[{line:line.id,qty:first}]});
      const b=svc.ledger.returnSale({id:randomUUID(),sale:sale.id,lines:[{line:line.id,qty:sold-first}]});
      const balance=svc.ledger.balance(store.id,product.id);
      if(balance.qty!==qty||balance.value!==halfUp(price,qty)||a.cost+b.cost!==sale.cost||a.total+b.total!==sale.total)throw Error('Conservation');
      const before=svc.db.one<{n:number}>('SELECT COUNT(*) n FROM documents')!.n;let rejected=false;
      try{svc.ledger.post({id:randomUUID(),kind:'sale',store:store.id,lines:[{product:product.id,qty:qty+1}]});}catch{rejected=true;}
      if(!rejected||svc.db.one<{n:number}>('SELECT COUNT(*) n FROM documents')!.n!==before)throw Error('Rollback');
      let immutable=false;try{svc.db.run('UPDATE documents SET total=total+1 WHERE id=?',sale.id);}catch{immutable=true;}
      if(!immutable)throw Error('Immutability');cases++;
    }
    return {cases,idempotency:true,fullReturnConservesMoneyAndQuantity:true,failedOversellAtomic:true,postedDocumentsImmutable:true};
  }finally{svc.workflow.dispose();svc.db.close();}
});

fs.writeFileSync(path.join(base,'REPRO_RESULTS.json'),JSON.stringify({root,results},null,2)+'\n');
console.log(JSON.stringify({root,results},null,2));
