import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import ExcelJS from "exceljs";
import {z} from "zod";
import {workflowDef,type Step,type WorkflowDef,type TradeRunResult} from "../../shared/workflow.js";
import {assertRecipeColumns} from "../../shared/trade-mapping.js";
import {openTradeFiles,configureTrade,tradeView,TRADE_LIMITS,type CapturedTradeSource} from "../trading/workbook.js";
import {simulate} from "../trading/planner.js";
import {inspectTradeData} from "../trading/quality.js";
import {appendTradePlan} from "../trading/plan-report.js";
import {fillTemplate,safeFileName} from "./schedule.js";
import {wfText,type WfLang} from "./strings.js";
import type {StepEnv,StepResult} from "./steps.js";
import type {Service} from "../service.js";
import {replaceFile} from "../atomic-file.js";
import {localDay} from "../local-day.js";

export const hasTradeStep=(def: Pick<WorkflowDef,"steps">|null|undefined)=>Boolean(def?.steps.some(s=>s.kind==="tradePlan"));
const digest=(data:Buffer|string)=>createHash("sha256").update(data).digest("hex");
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha=z.string().regex(/^[a-f0-9]{64}$/);
const receiptSchema=z.object({version:z.literal(1),inputHash:sha,recipeHash:sha,outputHash:sha,outputBytes:z.number().int().min(1).max(64*1024**2),rows:z.number().int().nonnegative(),lines:z.number().int().nonnegative(),quantity:z.number().nonnegative(),sheet:z.string().max(31),recipeName:z.string().max(200),warnings:z.array(z.string().max(1000)).max(100),created:z.string(),temp:z.string().regex(/^[a-f0-9-]+\.tmp$/)}).strict();
const failure=(lang:WfLang,key:Parameters<typeof wfText>[1],values:Record<string,string|number>={})=>new Error(wfText(lang,key,values));

/** Revalidation is scoped to a user-picked canonical directory, never a JSON path. */
export function assertTradeDirectory(dir:string,lang:WfLang){
  const target=path.resolve(dir),stat=fs.lstatSync(target);
  if(!stat.isDirectory()||stat.isSymbolicLink()||fs.realpathSync(target).toLowerCase()!==target.toLowerCase())throw failure(lang,"trade_path");
  return target;
}
export function assertTradeFolders(input:string,output:string,lang:WfLang){
  const a=assertTradeDirectory(input,lang).toLowerCase(),b=assertTradeDirectory(output,lang).toLowerCase();
  if(a===b||a.startsWith(b+path.sep)||b.startsWith(a+path.sep))throw failure(lang,"trade_folders");
}
export function readTradeInput(file:string,inputDir:string,lang:WfLang,expected?:string):CapturedTradeSource & {hash:string}{
  const dir=assertTradeDirectory(inputDir,lang),resolved=path.resolve(file),name=path.basename(resolved);
  if(path.dirname(resolved).toLowerCase()!==dir.toLowerCase()||!name.toLowerCase().endsWith(".xlsx")||name.startsWith("~$")||name.startsWith("."))throw failure(lang,"trade_input");
  const initial=fs.lstatSync(resolved);
  if(initial.size>TRADE_LIMITS.bytes)throw failure(lang,"trade_limit");
  if(!initial.isFile()||initial.isSymbolicLink()||initial.nlink!==1||fs.realpathSync(resolved).toLowerCase()!==resolved.toLowerCase())throw failure(lang,"trade_path");
  const fd=fs.openSync(resolved,"r");
  try{
    const stat=fs.fstatSync(fd);
    if(stat.ino!==initial.ino||stat.dev!==initial.dev||stat.nlink!==1||!stat.isFile()||stat.size>TRADE_LIMITS.bytes)throw failure(lang,"trade_path");
    const bytes=Buffer.alloc(Math.min(stat.size+1,TRADE_LIMITS.bytes+1));let length=0;
    while(length<bytes.length){const n=fs.readSync(fd,bytes,length,bytes.length-length,null);if(!n)break;length+=n;}
    const end=fs.fstatSync(fd),current=fs.lstatSync(resolved);
    if(length!==stat.size||end.size!==stat.size||end.mtimeMs!==stat.mtimeMs||current.ino!==stat.ino||current.dev!==stat.dev||current.isSymbolicLink()||current.nlink!==1)throw failure(lang,"trade_changed");
    const buffer=bytes.subarray(0,length),hash=digest(buffer);
    if(expected&&hash!==expected)throw failure(lang,"trade_changed");
    return {file:resolved,buffer,hash,identity:{dev:stat.dev.toString(),ino:stat.ino.toString()}};
  }finally{fs.closeSync(fd);}
}

function safeRegular(file:string,max:number,lang:WfLang){
  const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>max)throw failure(lang,"trade_path");return s;
}
export function cleanupTradeTemps(dir:string,svc:Service,lang:WfLang,currentRun?:string){
  const canonical=assertTradeDirectory(dir,lang);
  for(const name of fs.readdirSync(canonical)){
    const match=/^([a-f0-9-]{36})-([a-f0-9-]{36})-([a-f0-9-]{36})\.tmp$/.exec(name);
    if(!match||!match.slice(1).every(v=>uuid.test(v)))continue;
    const row=svc.db.one<{def:string;status:string;created:string}>("SELECT def,status,created FROM workflow_runs WHERE id=?",match[1]);
    if(!row||(row.status==="running"&&match[1]!==currentRun))continue;
    let def:WorkflowDef;try{def=workflowDef.parse(JSON.parse(row.def));}catch{continue;}
    const step=def.steps.find(s=>s.id===match[2]);if(step?.kind!=="tradePlan"||!step.folder)continue;
    const folder=svc.db.one<{path:string}>("SELECT path FROM workflow_folders WHERE id=?",step.folder);if(!folder||path.resolve(folder.path).toLowerCase()!==canonical.toLowerCase())continue;
    const file=path.join(canonical,name),stat=fs.lstatSync(file);
    if(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&stat.size<=64*1024**2&&stat.mtimeMs>=Date.parse(row.created)-1000&&Date.now()-stat.mtimeMs>3600000)fs.unlinkSync(file);
  }
}
function metadataDirectory(svc:Service,lang:WfLang){
  const base=path.join(svc.directory,"workflow-trade-v1"),dir=path.join(base,svc.demo?"demo":"real");
  for(const p of [base,dir]){if(!fs.existsSync(p))fs.mkdirSync(p);assertTradeDirectory(p,lang);}
  return dir;
}
/** Bound private receipts; active/retry records are never discarded to make room. */
function pruneReceipts(svc:Service,dir:string,lang:WfLang){
  const items:{file:string;time:number;terminal:boolean}[]=[];let bytes=0;
  for(const name of fs.readdirSync(dir)){
    const file=path.join(dir,name),stat=safeRegular(file,65536,lang);bytes+=stat.size;
    const match=/^([a-f0-9-]{36})-([a-f0-9-]{36})\.json$/.exec(name);if(!match||!uuid.test(match[1])||!uuid.test(match[2]))continue;
    const row=svc.db.one<{status:string}>("SELECT status FROM workflow_runs WHERE id=?",match[1]);
    items.push({file,time:stat.mtimeMs,terminal:!row||["done","failed","cancelled","skipped"].includes(row.status)});
  }
  let kept=0;for(const e of items.sort((a,b)=>b.time-a.time))if(e.terminal&&++kept>200){bytes-=fs.statSync(e.file).size;fs.unlinkSync(e.file);}
  if(items.filter(e=>!e.terminal).length>200||bytes>4*1024**2)throw failure(lang,"trade_quota");
  return bytes;
}
async function storeReceipt(file:string,content:unknown){
  const temp=file+"."+randomUUID()+".tmp";let owned=false;
  try{const data=Buffer.from(JSON.stringify(content));const handle=await fsp.open(temp,"wx",0o600);owned=true;try{await handle.writeFile(data);await handle.sync();}finally{await handle.close();}await replaceFile(temp,file);}
  finally{if(owned)await fsp.rm(temp,{force:true});}
}

export async function runTradePlan(step:Extract<Step,{kind:"tradePlan"}>,env:StepEnv):Promise<StepResult>{
  if(!step.recipe||!env.runId||!uuid.test(env.runId)||!uuid.test(step.id)||!env.inputFolder||!env.file||!env.assertTradeAccess)throw failure(env.lang,"trade_input");
  return env.exec(async()=>{
    env.assertTradeAccess!();
    if(typeof env.vars.tradeInputError==="string")throw new Error(env.vars.tradeInputError);
    const inputDir=env.folderPath(env.inputFolder!),outputDir=env.folderPath(step.folder);
    assertTradeFolders(inputDir,outputDir,env.lang);
    cleanupTradeTemps(outputDir,env.svc,env.lang,env.runId);
    const dir=metadataDirectory(env.svc,env.lang),metadataBytes=pruneReceipts(env.svc,dir,env.lang);
    const key=`${env.runId}-${step.id}`,receiptFile=path.join(dir,key+".json");
    const recipeHash=digest(JSON.stringify({recipe:step.recipe,sheet:step.sheet,header:step.headerRow,grouped:step.grouped}));
    const date=localDay(new Date(env.created??env.now)),stem=safeFileName(fillTemplate(step.name,{date,workflow:env.workflow,time:""})).slice(0,40);
    const output=path.join(outputDir,`Trade-${key}-${stem}.xlsx`);
    let previous:z.infer<typeof receiptSchema>|undefined;
    if(fs.existsSync(receiptFile)){
      safeRegular(receiptFile,65536,env.lang);previous=receiptSchema.parse(JSON.parse(fs.readFileSync(receiptFile,"utf8")));
      if(!previous.temp.startsWith(key+"-")||!uuid.test(previous.temp.slice(key.length+1,-4)))throw failure(env.lang,"trade_path");
      if(previous.recipeHash!==recipeHash||previous.inputHash!==env.vars.tradeInputHash)throw failure(env.lang,"trade_changed");
    }
    const complete=(receipt:z.infer<typeof receiptSchema>):StepResult=>{
      const result:TradeRunResult={inputHash:receipt.inputHash,outputHash:receipt.outputHash,recipeHash:receipt.recipeHash,rows:receipt.rows,lines:receipt.lines,quantity:receipt.quantity,sheet:receipt.sheet,recipeName:receipt.recipeName,created:receipt.created,warnings:receipt.warnings,output:path.basename(output),input:path.basename(env.file!)};
      return {message:wfText(env.lang,"trade_done",{file:result.output,rows:result.rows,lines:result.lines,quantity:result.quantity}),vars:{tradeResult:JSON.stringify(result),tradeOutput:result.output,tradeRows:result.rows,tradeLines:result.lines}};
    };
    if(fs.existsSync(output)){
      if(!previous)throw failure(env.lang,"trade_exists");
      const stale=path.join(outputDir,previous.temp);
      if(fs.existsSync(stale)){
        const a=fs.lstatSync(output),b=fs.lstatSync(stale);
        if(a.isFile()&&!a.isSymbolicLink()&&b.isFile()&&!b.isSymbolicLink()&&a.ino===b.ino&&a.dev===b.dev&&a.nlink===2&&b.nlink===2&&a.size===previous.outputBytes&&digest(fs.readFileSync(stale))===previous.outputHash)fs.unlinkSync(stale);
      }
      const stat=safeRegular(output,64*1024**2,env.lang);
      if(stat.size!==previous.outputBytes||digest(fs.readFileSync(output))!==previous.outputHash)throw failure(env.lang,"trade_result_changed");
      return complete(previous);
    }
    env.assertTradeAccess!();
    const captured=readTradeInput(env.file!,inputDir,env.lang,String(env.vars.tradeInputHash??""));
    if(!env.vars.tradeInputHash)throw failure(env.lang,"trade_changed");
    const session=await openTradeFiles([captured.file],captured);
    env.assertTradeAccess!();
    const selected=session.tables.find(t=>t.sheet===step.sheet);if(!selected)throw failure(env.lang,"trade_sheet",{sheet:step.sheet});
    configureTrade(session,selected.id,step.headerRow,step.grouped);
    const table=session.tables.find(t=>t.id===selected.id)!;
    try{assertRecipeColumns(step.recipe!,tradeView(session).tables.filter(t=>t.id===table.id));}catch{throw failure(env.lang,"trade_columns",{sheet:step.sheet});}
    const quality=inspectTradeData([table],step.recipe!.mapping,step.recipe!.blankNumbers);
    if(quality.issueCount){const first=quality.issues[0];throw failure(env.lang,"trade_invalid",{row:first?.row??0,field:first?.field??"",count:quality.issueCount});}
    const {plan}=simulate([table],step.recipe!,0);
    const book=new ExcelJS.Workbook();appendTradePlan(book,plan);
    book.creator="StoreFlow";book.created=new Date(env.created??env.now);book.modified=book.created;
    const bytes=Buffer.from(await book.xlsx.writeBuffer());if(bytes.length>64*1024**2)throw failure(env.lang,"trade_quota");
    const tempName=key+"-"+randomUUID()+".tmp",temp=path.join(outputDir,tempName);
    const receipt:z.infer<typeof receiptSchema>={version:1,inputHash:captured.hash,recipeHash,outputHash:digest(bytes),outputBytes:bytes.length,rows:quality.records,lines:plan.lines.length,quantity:plan.quantity,sheet:step.sheet,recipeName:step.recipeName,warnings:plan.warnings.slice(0,100).map(w=>w.slice(0,1000)),created:env.created??env.now.toISOString(),temp:tempName};
    const receiptBytes=Buffer.byteLength(JSON.stringify(receipt));
    if(receiptBytes>65536||metadataBytes+receiptBytes>4*1024**2)throw failure(env.lang,"trade_quota");
    // Publication uses link-with-no-replace. A durable receipt precedes it, so a
    // crash between publication and the workflow journal can verify the same file.
    let owned=false;
    try{
      env.assertTradeAccess!();assertTradeFolders(inputDir,outputDir,env.lang);
      const handle=await fsp.open(temp,"wx",0o600);owned=true;
      try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
      if(previous){const stale=path.join(outputDir,previous.temp);if(fs.existsSync(stale)){safeRegular(stale,64*1024**2,env.lang);if(digest(fs.readFileSync(stale))===previous.outputHash)fs.unlinkSync(stale);}}
      await storeReceipt(receiptFile,receipt);
      env.assertTradeAccess!();assertTradeFolders(inputDir,outputDir,env.lang);
      await fsp.link(temp,output);
      return complete(receipt);
    }finally{if(owned)await fsp.rm(temp,{force:true});}
  });
}
