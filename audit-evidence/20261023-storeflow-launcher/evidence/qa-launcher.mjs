import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
const stage=path.dirname(fileURLToPath(import.meta.url)),project=path.resolve(stage,'../..'),require=createRequire(import.meta.url);
const {_electron,expect}=require(path.join(project,'node_modules/@playwright/test')),ExcelJS=require(path.join(project,'node_modules/exceljs'));
const cfg=JSON.parse(fs.readFileSync(path.join(project,'local-work/CURRENT.json'),'utf8'));
const exe=path.join(project,cfg.bundle,'win-unpacked/StoreFlow Business Manager.exe');
const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const result={checkedAt:new Date().toISOString(),exe};
let app,child,alive=false,page;
async function start(profile){const env={...process.env,STOREFLOW_TEST_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;app=await _electron.launch({executablePath:exe,args:['--verify'],env});child=app.process();alive=true;const captured=child;app.once('close',()=>{if(child===captured)alive=false;});page=await app.firstWindow();await expect(page.locator('nav')).toBeVisible();}
const call=(action,input={})=>page.evaluate(([a,p])=>window.storeflow.call(a,p),[action,input]);
async function quit(){const closed=app.waitForEvent('close',{timeout:20000});await app.evaluate(({app})=>app.quit()).catch(()=>undefined);await closed;}
function ps(file,args){const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',file,...args],{cwd:project,encoding:'utf8',windowsHide:true});return {code:r.status,stdout:r.stdout,stderr:r.stderr};}
try{
  const preserved=path.join(stage,'qa-main-'+randomUUID());fs.cpSync(path.join(project,cfg.profile),preserved,{recursive:true});
  const mainDb=path.join(project,cfg.profile,'storeflow.sqlite'),mainHash=digest(mainDb);
  await start(preserved);const recovery=await call('tradeRecoveryList');assert.equal(recovery.length,1);const restored=await call('tradeRecoveryRestore',{id:recovery[0].id});assert.ok(restored.view.tables.length);assert.equal(digest(mainDb),mainHash);result.mainRecovery={profileCopy:preserved,recoveries:recovery.length,tables:restored.view.tables.length,revision:restored.view.revision,originalSqliteUnchanged:true};
  const configHash=digest(path.join(project,'local-work/CURRENT.json'));
  const candidate=path.join(stage,'same-build-manifest.json');fs.copyFileSync(path.join(project,cfg.manifest),candidate);
  const blocked=ps(path.join(project,'SELECT_STOREFLOW_BUILD.ps1'),['-Bundle',cfg.bundle,'-Manifest',path.relative(project,candidate)]);
  assert.equal(blocked.code,1);assert.match(blocked.stderr.replace(/\s/g,''),/ЗакройтелокальныйStoreFlow/);assert.equal(digest(path.join(project,'local-work/CURRENT.json')),configHash);result.activeAppSelectionGuard={code:blocked.code,configUnchanged:true,stderr:blocked.stderr};
  await quit();
  const example=path.join(stage,'qa-example-'+randomUUID());fs.cpSync(path.join(project,cfg.exampleProfile),example,{recursive:true});await start(example);
  const workflows=await call('workflowList');assert.ok(workflows.find(w=>w.name==='Пример: переместить 5'));
  const input=path.join(project,cfg.exampleInput),inputHash=digest(input);await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},input);
  await page.locator('nav').getByRole('button',{name:'Автоматизация',exact:true}).click();const row=page.getByRole('row',{name:/Пример: переместить 5/});await row.getByRole('button',{name:'Проверить на файле…: Пример: переместить 5',exact:true}).click();
  const runRow=page.getByRole('row',{name:/Пример: переместить 5/}).first();await expect(runRow).toContainText('выполнен',{timeout:20000});const runs=await call('workflowRuns',{limit:10}),detail=await call('workflowRunDetail',{id:runs[0].id});assert.equal(detail.tradeResult.quantity,5);
  const output=path.join(project,cfg.exampleOutput,detail.tradeResult.output),book=new ExcelJS.Workbook();await book.xlsx.readFile(output);assert.equal(book.worksheets[0].getCell('A2').value,'001');assert.equal(book.worksheets[0].getCell('E2').value,5);assert.equal(book.worksheets[0].getCell('G2').value,15);assert.equal(book.worksheets[0].getCell('I2').value,5);assert.equal(digest(input),inputHash);
  await runRow.getByRole('button',{name:'Подробнее: Пример: переместить 5',exact:true}).click();await page.screenshot({path:path.join(stage,'launcher-workflow.png')});result.exampleWorkflow={profileCopy:example,output,quantity:5,sku:'001',after:[15,5],inputUnchanged:true};await quit();
  const noOp=ps(path.join(project,'SELECT_STOREFLOW_BUILD.ps1'),['-Bundle',cfg.bundle,'-Manifest',cfg.manifest]);assert.equal(noOp.code,0);assert.equal(JSON.parse(noOp.stdout).applied,false);assert.equal(digest(path.join(project,'local-work/CURRENT.json')),configHash);result.realBundleSelection={noOp:true,configUnchanged:true};
  const helper=await import(pathToFileURL(path.join(stage,'check-boundary.cjs')).href);void helper;
}finally{if(alive&&child?.pid&&child.exitCode===null)execFileSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});}
fs.writeFileSync(path.join(stage,'qa-launcher.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
