import {afterEach,expect,it,vi} from "vitest";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {randomUUID,createHash} from "node:crypto";
import ExcelJS from "exceljs";
import {Service} from "../src/core/service";
import {localHost} from "../src/core/host";
import {workflowDef,workflowFile,type WorkflowDef} from "../src/shared/workflow";
import {tradeRecipeSchema} from "../src/shared/trading";
import type {Action} from "../src/shared/contracts";
import type {Capability} from "../src/shared/permissions";
import {openTradeFiles} from "../src/core/trading/workbook";
import {simulate} from "../src/core/trading/planner";

const roots:string[]=[],services:Service[]=[];
afterEach(()=>{vi.restoreAllMocks();for(const svc of services.splice(0)){svc.workflow.dispose();try{svc.db.close();}catch{/* already closed */}}for(const dir of roots.splice(0)){if(path.dirname(dir)!==path.resolve(os.tmpdir())||!path.basename(dir).startsWith("sf-trade-workflow-"))throw Error("Unsafe cleanup");fs.rmSync(dir,{recursive:true,force:true});}});
const sha=(file:string)=>createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const recipe=()=>tradeRecipeSchema.parse({version:1,mapping:{sku:"SKU",store:"Store",stock:"Stock"},rules:[{name:"Move 5",mode:"fixed",fixed:5,sources:["A"],targets:["B"]}]});
async function setup(){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"sf-trade-workflow-"));roots.push(root);
  const data=path.join(root,"data"),input=path.join(root,"input"),output=path.join(root,"output");for(const dir of [data,input,output])fs.mkdirSync(dir);
  const svc=new Service(data);services.push(svc);svc.tradeWorkflowAuthority={allowed:true,epoch:1,principal:"anonymous"};svc.workflow.stableMs=0;
  const a=svc.workflow.registerFolder(input),b=svc.workflow.registerFolder(output);
  const file=path.join(input,"stock.xlsx");
  const write=async(rows:unknown[][]=[["SKU","Store","Stock"],["001","A",20],["001","B",0]])=>{const book=new ExcelJS.Workbook();book.addWorksheet("Stock").addRows(rows);await book.xlsx.writeFile(file);};await write();
  const step={id:randomUUID(),kind:"tradePlan",recipeName:"Move",recipe:recipe(),sheet:"Stock",headerRow:1,grouped:false,folder:b.id,name:"plan",retries:0,retryDelaySec:5};
  const define=(over:Record<string,unknown>={})=>workflowDef.parse({name:"Trade",enabled:false,trigger:{kind:"folder",folder:a.id,pattern:"*.xlsx"},steps:[step],...over});
  const call=(action:Action,value:unknown={},selected?:string,caps:readonly Capability[]=["automation","data"])=>svc.execute(action,value,selected,undefined,undefined,caps,"anonymous",1);
  return {root,data,input,output,svc,file,write,step,define,call};
}
async function run(c:Awaited<ReturnType<typeof setup>>,def:WorkflowDef=c.define()){
  const workflow=c.svc.workflow.save(undefined,def),r=c.svc.workflow.runFile(workflow.id,c.file);await c.svc.workflow.settle();return {workflow,run:c.svc.workflow.detail(r.id)};
}

it("runs a frozen recipe, writes typed SKU/quantities and never posts stock or changes its source",async()=>{
  const c=await setup(),source=sha(c.file),balances=c.svc.db.all("SELECT * FROM balances"),docs=c.svc.db.all("SELECT * FROM documents");
  const {run:r}=await run(c);expect(r.status).toBe("done");expect(r.tradeResult).toMatchObject({rows:2,lines:1,quantity:5,sheet:"Stock",inputHash:source});
  expect(sha(c.file)).toBe(source);expect(c.svc.db.all("SELECT * FROM balances")).toEqual(balances);expect(c.svc.db.all("SELECT * FROM documents")).toEqual(docs);
  const book=new ExcelJS.Workbook();await book.xlsx.readFile(path.join(c.output,r.tradeResult!.output));
  expect(book.worksheets.map(s=>s.name)).toEqual(["План перемещений","Контроль"]);
  const sheet=book.worksheets[0];expect(sheet.getCell("A2").value).toBe("001");expect(sheet.getCell("E2").value).toBe(5);expect(sheet.getCell("G2").value).toBe(15);expect(sheet.getCell("I2").value).toBe(5);
});
it("ignores baseline and temporary books, queues each new stable XLSX only once",async()=>{
  const c=await setup();c.svc.workflow.save(undefined,c.define({enabled:true}));
  fs.copyFileSync(c.file,path.join(c.input,"~$stock.xlsx"));fs.copyFileSync(c.file,path.join(c.input,"new.xlsx"));
  c.svc.workflow.tick();await c.svc.workflow.settle();c.svc.workflow.tick();await c.svc.workflow.settle();
  const runs=c.svc.workflow.runs({limit:10});expect(runs).toHaveLength(1);expect(runs[0]).toMatchObject({status:"done",file:"new.xlsx"});
});
it("keeps the recipe snapshot and strips folder trust on workflow export/import",async()=>{
  const c=await setup(),def=c.define(),saved=c.svc.workflow.save(undefined,def);
  const first=def.steps[0];if(first.kind==="tradePlan"&&first.recipe)first.recipe.rules[0].fixed=999;
  const exported=c.svc.workflow.exportFile(saved.id);expect(exported.workflow.enabled).toBe(false);expect(exported.workflow.trigger).toMatchObject({folder:null});
  const imported=c.svc.workflow.importFile(workflowFile.parse(exported)),s=imported.def.steps[0];expect(s.kind).toBe("tradePlan");if(s.kind==="tradePlan"){expect(s.folder).toBeNull();expect(s.recipe?.rules[0].fixed).toBe(5);}
});
it("cancelled file choice enqueues nothing and a direct path in renderer JSON is rejected",async()=>{
  const c=await setup(),wf=c.svc.workflow.save(undefined,c.define());expect(await c.call("workflowRunFile",{id:wf.id})).toBeNull();expect(c.svc.workflow.runs({limit:10})).toHaveLength(0);
  await expect(c.call("workflowRunFile",{id:wf.id,file:c.file})).rejects.toThrow();
  await expect(c.call("workflowRun",{id:wf.id})).rejects.toThrow(/файл/i);
});
it.each(["sheet","columns","negative","duplicate"])("reports invalid %s without a successful empty report",async(kind)=>{
  const c=await setup();if(kind==="negative")await c.write([["SKU","Store","Stock"],["001","A",-1]]);if(kind==="duplicate")await c.write([["SKU","Store","Stock"],["001","A",20],["001","A",20]]);
  if(kind==="sheet")c.step.sheet="Missing";if(kind==="columns")c.step.recipe.mapping.stock="Other";
  const {run:r}=await run(c);expect(r.status).toBe("failed");expect(r.error.length).toBeGreaterThan(5);expect(fs.readdirSync(c.output)).toEqual([]);
});
it("writes a valid zero proposal instead of confusing it with bad input",async()=>{
  const c=await setup();await c.write([["SKU","Store","Stock"],["001","A",0],["001","B",0]]);
  const {run:r}=await run(c);expect(r.status).toBe("done");expect(r.tradeResult).toMatchObject({lines:0,quantity:0});
});

it("refuses a changed queued input and leaves its replacement untouched",async()=>{
  const c=await setup();let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});
  c.svc.host={...localHost,exec:async fn=>{await gate;return fn();}};
  const wf=c.svc.workflow.save(undefined,c.define()),r=c.svc.workflow.runFile(wf.id,c.file);
  await c.write([["SKU","Store","Stock"],["001","A",999]]);const replacement=sha(c.file);release();await c.svc.workflow.settle();
  expect(c.svc.workflow.detail(r.id).status).toBe("failed");expect(sha(c.file)).toBe(replacement);expect(fs.readdirSync(c.output)).toEqual([]);
});
it.each(["open","rename","link"] as const)("preserves input and retries the same run after an injected %s failure",async(operation)=>{
  const c=await setup(),source=sha(c.file);const spy=vi.spyOn(fsp,operation).mockRejectedValueOnce(Object.assign(new Error("synthetic IO failure"),{code:operation==="link"?"ENOSPC":"EACCES"}));
  const {run:r}=await run(c);expect(r.status).toBe("failed");expect(sha(c.file)).toBe(source);expect(fs.readdirSync(c.output)).toEqual([]);spy.mockRestore();
  c.svc.workflow.retryTrade(r.id);await c.svc.workflow.settle();expect(c.svc.workflow.detail(r.id).status).toBe("done");expect(fs.readdirSync(c.output).filter(n=>n.endsWith(".xlsx"))).toHaveLength(1);expect(sha(c.file)).toBe(source);
});
it.each(["valid","tampered","linked-temp"])("verifies a published report before journal recovery (%s)",async(mode)=>{
  const c=await setup();let fail=true;const original=c.svc.db.run.bind(c.svc.db);
  const spy=vi.spyOn(c.svc.db,"run").mockImplementation((sql,...params)=>{if(fail&&sql.startsWith("UPDATE workflow_runs SET step=")){fail=false;throw Error("synthetic crash after publication before journal");}return original(sql,...params);});
  const {run:r}=await run(c);spy.mockRestore();expect(r.status).toBe("failed");
  const file=path.join(c.output,fs.readdirSync(c.output).find(n=>n.endsWith(".xlsx"))!);
  if(mode==="tampered")fs.writeFileSync(file,"foreign replacement");
  if(mode==="linked-temp"){const receipt=JSON.parse(fs.readFileSync(path.join(c.data,"workflow-trade-v1/real",`${r.id}-${c.step.id}.json`),"utf8"));fs.linkSync(file,path.join(c.output,receipt.temp));}
  const existing=sha(file);fs.unlinkSync(c.file);
  c.svc.workflow.retryTrade(r.id);await c.svc.workflow.settle();expect(c.svc.workflow.detail(r.id).status).toBe(mode==="tampered"?"failed":"done");expect(sha(file)).toBe(existing);expect(fs.readdirSync(c.output)).toHaveLength(1);
});
it("pauses a revoked queued trade while ordinary workflows continue and resumes only with new trusted access",async()=>{
  const c=await setup();let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});c.svc.host={...localHost,exec:async fn=>{await gate;return fn();}};
  const wf=c.svc.workflow.save(undefined,c.define()),r=c.svc.workflow.runFile(wf.id,c.file);
  c.svc.tradeWorkflowAuthority={allowed:false,epoch:2};release();await c.svc.workflow.settle();expect(c.svc.workflow.detail(r.id).status).toBe("queued");expect(fs.readdirSync(c.output)).toEqual([]);
  const ordinary=c.svc.workflow.save(undefined,workflowDef.parse({name:"Ordinary",trigger:{kind:"manual"},steps:[{id:randomUUID(),kind:"notify",message:"Safe"}]}));const legacy=c.svc.workflow.run(ordinary.id);await c.svc.workflow.settle();expect(c.svc.workflow.detail(legacy.id).status).toBe("done");
  c.svc.tradeWorkflowAuthority={allowed:true,epoch:3,principal:"new-user"};c.svc.workflow.pump();await c.svc.workflow.settle();expect(c.svc.workflow.detail(r.id).status).toBe("done");
});
it("denies compound access through save/import/list/detail/run/export and hides trade notifications",async()=>{
  const c=await setup(),wf=c.svc.workflow.save(undefined,c.define()),bad=["automation"] as const;
  await expect(c.call("workflowSave",{workflow:c.define()},undefined,bad)).rejects.toThrow(/прав/);
  expect(await c.call("workflowList",{},undefined,bad)).toEqual([]);
  const {run:r}=await run(c,c.define({name:"Secret trade"}));
  for(const [action,input] of [["workflowRunFile",{id:wf.id}],["workflowExport",{id:wf.id}],["workflowRunDetail",{id:r.id}],["workflowRetryTrade",{id:r.id,confirm:true}],["workflowDelete",{id:wf.id}]] as const)await expect(c.call(action,input,c.file,bad)).rejects.toThrow(/прав/);
  expect(await c.call("workflowRuns",{limit:10},undefined,bad)).toEqual([]);
  const file=path.join(c.root,"workflow.json");fs.writeFileSync(file,JSON.stringify(c.svc.workflow.exportFile(wf.id)));await expect(c.call("workflowImport",{},file,bad)).rejects.toThrow(/прав/);
  c.svc.workflow.notify("error","Secret","Input detail",r.id);expect(await c.call("notifications",{limit:10,unreadOnly:false},undefined,bad)).toEqual([]);
});
it("rejects outside files, hardlinks and a replaced input-directory junction",async()=>{
  const c=await setup(),wf=c.svc.workflow.save(undefined,c.define()),outside=path.join(c.root,"outside.xlsx");fs.copyFileSync(c.file,outside);
  expect(()=>c.svc.workflow.runFile(wf.id,outside)).toThrow();const alias=path.join(c.input,"alias.xlsx");fs.linkSync(outside,alias);expect(()=>c.svc.workflow.runFile(wf.id,alias)).toThrow();
  const moved=path.join(c.root,"previous-input");fs.renameSync(c.input,moved);fs.symlinkSync(moved,c.input,"junction");expect(()=>c.svc.workflow.runFile(wf.id,c.file)).toThrow();expect(fs.readdirSync(c.output)).toEqual([]);
});
it("rejects overlapping folders and does not let a manual run adopt an existing output",async()=>{
  const c=await setup(),a=c.svc.workflow.registerFolder(c.input),def=c.define();const step=def.steps[0];if(step.kind==="tradePlan")step.folder=a.id;expect(()=>c.svc.workflow.save(undefined,def)).toThrow(/папк/);
  let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});c.svc.host={...localHost,exec:async fn=>{await gate;return fn();}};
  const wf=c.svc.workflow.save(undefined,c.define()),r=c.svc.workflow.runFile(wf.id,c.file),file=path.join(c.output,`Trade-${r.id}-${c.step.id}-plan.xlsx`);fs.writeFileSync(file,"foreign");release();await c.svc.workflow.settle();expect(c.svc.workflow.detail(r.id).status).toBe("failed");expect(fs.readFileSync(file,"utf8")).toBe("foreign");
});

it("matches manual planning with reserves, packs and incoming without treating incoming as physical stock",async()=>{
  const c=await setup();await c.write([["SKU","Store","Stock","Reserve","Incoming","Pack"],["001","A",20,18,100,2],["001","B",0,0,100,2]]);
  Object.assign(c.step.recipe.mapping,{reserve:"Reserve",incoming:"Incoming",pack:"Pack"});c.step.recipe.rules[0].pack=2;
  const manual=await openTradeFiles([c.file]),plan=simulate(manual.tables,c.step.recipe,0).plan;
  const {run:r}=await run(c);expect(r.status).toBe("done");expect(r.tradeResult?.quantity).toBe(plan.quantity);expect(r.tradeResult?.quantity).toBe(2);
});
it("cancels a running trade before publication without cancelling unrelated actions",async()=>{
  const c=await setup();let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});c.svc.host={...localHost,exec:async fn=>{await gate;return fn();}};
  const wf=c.svc.workflow.save(undefined,c.define()),r=c.svc.workflow.runFile(wf.id,c.file);c.svc.workflow.signalTradeCancellation(r.id);release();await c.svc.workflow.settle();expect(c.svc.workflow.detail(r.id).status).toBe("cancelled");expect(fs.readdirSync(c.output)).toEqual([]);
});
it("reopens a failed published run with no inherited authority and reuses only its verified result",async()=>{
  const c=await setup();let fail=true;const original=c.svc.db.run.bind(c.svc.db);const spy=vi.spyOn(c.svc.db,"run").mockImplementation((sql,...params)=>{if(fail&&sql.startsWith("UPDATE workflow_runs SET step=")){fail=false;throw Error("lost journal acknowledgement");}return original(sql,...params);});
  const {run:r}=await run(c);spy.mockRestore();expect(r.status).toBe("failed");c.svc.workflow.dispose();c.svc.db.close();fs.unlinkSync(c.file);
  const resumed=new Service(c.data);services.push(resumed);expect(resumed.tradeWorkflowAuthority.allowed).toBe(false);expect(()=>resumed.workflow.retryTrade(r.id)).toThrow();
  resumed.tradeWorkflowAuthority={allowed:true,epoch:9,principal:"authorized"};resumed.workflow.retryTrade(r.id);await resumed.workflow.settle();expect(resumed.workflow.detail(r.id).status).toBe("done");expect(fs.readdirSync(c.output)).toHaveLength(1);
});
it("preserves unknown files and refuses exhausted metadata quota or a linked private root",async()=>{
  const c=await setup(),dir=path.join(c.data,"workflow-trade-v1/real");fs.mkdirSync(dir,{recursive:true});for(let i=0;i<70;i++)fs.writeFileSync(path.join(dir,`foreign-${i}`),Buffer.alloc(65536));
  const {run:r}=await run(c);expect(r.status).toBe("failed");expect(fs.readdirSync(dir)).toHaveLength(70);expect(fs.readdirSync(c.output)).toEqual([]);
});
it.each(["uk","en"])("uses localized trade failures for %s",async(lang)=>{
  const c=await setup();c.svc.db.run("INSERT INTO settings(key,value) VALUES('language',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",lang);c.step.sheet="Absent";
  const {run:r}=await run(c);expect(r.status).toBe("failed");expect(r.error).toContain(lang==="en"?"Sheet":"аркуша");
});

it("records an oversized watched file as failed and still processes the next valid workbook",async()=>{
  const c=await setup();c.svc.workflow.save(undefined,c.define({enabled:true}));
  const bad=path.join(c.input,"large.xlsx");fs.closeSync(fs.openSync(bad,"w"));fs.truncateSync(bad,30*1024**2+1);fs.copyFileSync(c.file,path.join(c.input,"valid.xlsx"));
  c.svc.workflow.tick();await c.svc.workflow.settle();
  const runs=c.svc.workflow.runs({limit:10});expect(runs).toHaveLength(2);expect(runs.find(r=>r.file==="large.xlsx")?.status).toBe("failed");expect(runs.find(r=>r.file==="valid.xlsx")?.status).toBe("done");
});

it("cleans only stale temps tied to a known run and its output folder",async()=>{
  const c=await setup(),{run:r,workflow}=await run(c),owned=path.join(c.output,`${r.id}-${c.step.id}-${randomUUID()}.tmp`),foreign=path.join(c.output,"foreign.tmp");
  fs.writeFileSync(owned,"partial");fs.writeFileSync(foreign,"keep");const old=new Date(Date.now()-7200000);fs.utimesSync(owned,old,old);fs.utimesSync(foreign,old,old);
  // The fixture's run predates this synthetic stale temporary file.
  c.svc.db.run("UPDATE workflow_runs SET created=? WHERE id=?",new Date(Date.now()-10800000).toISOString(),r.id);
  c.svc.workflow.runFile(workflow.id,c.file);await c.svc.workflow.settle();expect(fs.existsSync(owned)).toBe(false);expect(fs.readFileSync(foreign,"utf8")).toBe("keep");
});
