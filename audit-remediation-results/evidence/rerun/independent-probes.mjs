import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
const require = createRequire(import.meta.url);
const { Service } = require("../../../dist/main/core/service.js");
const { readXmlMatrix } = require("../../../dist/main/core/table/xml.js");
const { runTransfer } = require("../../../dist/main/core/table/transfer.js");
const { transferDefSchema } = require("../../../dist/main/shared/transfer.js");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-readiness-probe-"));
const results = [];
const services = [];
const svc = (name) => { const value = new Service(path.join(root, name)); services.push(value); return value; };
async function check(id, title, fn) {
  try { const evidence = await fn(); results.push({ id, title, status: "PASS", evidence }); }
  catch (error) { results.push({ id, title, status: "FAIL", error: String(error.message) }); }
}
const hash = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const definition = transferDefSchema.parse({mode: "copy", splitBy: "Group", columns: [{source: "SKU",target: "SKU"},{source: "Group",target: "Group"}]});
async function splitCase(name, fail, preexisting) {
  const folder = path.join(root, name); fs.mkdirSync(folder);
  const input = path.join(folder,"source.csv"); fs.writeFileSync(input, "SKU;Group\n001;A\n002;B\n");
  const first = path.join(folder,"out - A.csv"); const second = path.join(folder,"out - B.csv");
  if (preexisting) { fs.writeFileSync(first,"ORIGINAL A"); fs.writeFileSync(second,"ORIGINAL B"); }
  const before = hash(input); const originalRename = fsp.rename; let error;
  if (fail) fsp.rename = async (from,to) => { if (String(to) === second) throw Object.assign(new Error("INJECTED_EACCES_SECOND_OUTPUT"), {code:"EACCES"}); return originalRename(from,to); };
  try { await runTransfer({def: definition,sources:[{id:"s",name:"source.csv",path:input}],dryRun:false,output:{file:path.join(folder,"out.csv"),backupDir:path.join(folder,"backups")},hooks:{cancelled:()=>false,progress:()=>{}}}); }
  catch (caught) { error=String(caught.message); }
  finally { fsp.rename=originalRename; }
  assert.equal(hash(input),before,"source changed");
  return {error,first:fs.existsSync(first)?fs.readFileSync(first,"utf8"):null,second:fs.existsSync(second)?fs.readFileSync(second,"utf8"):null,backups:fs.existsSync(path.join(folder,"backups"))?fs.readdirSync(path.join(folder,"backups")).length:0};
}
try {
  await check("R01","Flat XML preserves parent identity",()=>{const matrix=readXmlMatrix("<root><item><id>001</id><name>A</name></item><item><id>002</id><name>B</name></item></root>");assert.deepEqual(matrix,[["id","name"],["001","A"],["002","B"]]);return matrix;});
  await check("R02","Single parent XML with repeated children preserves parent identity",()=>{const matrix=readXmlMatrix("<root><item><id>001</id><part><n>10</n></part><part><n>20</n></part></item></root>");assert.ok(matrix[0].includes("id"),"Parent id silently lost: "+JSON.stringify(matrix));return matrix;});
  await check("R03","Split normally writes both outputs and preserves source",async()=>{const result=await splitCase("split-ok",false,false);assert.ok(result.first?.includes("001"));assert.ok(result.second?.includes("002"));return result;});
  await check("R04","Failure closing second split output leaves no partial new output",async()=>{const result=await splitCase("split-fail-new",true,false);assert.match(result.error,/INJECTED/);assert.equal(result.first,null,"Partial first output survives failed operation: "+JSON.stringify(result));return result;});
  await check("R05","Failure closing second split output restores overwritten originals",async()=>{const result=await splitCase("split-fail-existing",true,true);assert.match(result.error,/INJECTED/);assert.equal(result.first,"ORIGINAL A","First original already overwritten: "+JSON.stringify(result));return result;});
  await check("R06","Multi-line sale is atomic when second product lacks stock",async()=>{const s=svc("sale");const store=s.ledger.saveStore({name:"Synthetic",address:"",contact:"",active:true});const a=s.ledger.saveProduct({sku:"A",name:"A",price:2000,cost:1000});const b=s.ledger.saveProduct({sku:"B",name:"B",price:2000,cost:1000});s.ledger.post({id:randomUUID(),kind:"receipt",store:store.id,lines:[{product:a.id,qty:2000,price:1000}]});const before=JSON.stringify(s.ledger.balances());const docs=s.db.one("SELECT COUNT(*) n FROM documents").n;assert.throws(()=>s.ledger.post({id:randomUUID(),kind:"sale",store:store.id,lines:[{product:a.id,qty:1000},{product:b.id,qty:1000}]}));assert.equal(JSON.stringify(s.ledger.balances()),before);assert.equal(s.db.one("SELECT COUNT(*) n FROM documents").n,docs);return {unchanged:true,documents:docs};});
  await check("R07","Corrupt backup rejected without changing live synthetic catalog",async()=>{const s=svc("restore");s.ledger.saveProduct({sku:"KEEP",name:"Keep",price:100,cost:50});const bad=path.join(root,"bad.sqlite");fs.writeFileSync(bad,"not a sqlite database");await assert.rejects(()=>s.restore(bad));assert.equal(s.snapshot({}).productCount,1);assert.equal(s.snapshot({}).products[0].sku,"KEEP");return {catalogPreserved:true};});
  await check("R08","Abrupt process exit keeps committed WAL data and rolls back open transaction",()=>{const folder=path.join(root,"crash");const modulePath=path.resolve("dist/main/core/service.js");const child=spawnSync(process.execPath,["-e","const {Service}=require(process.argv[1]);const s=new Service(process.argv[2]);s.ledger.saveProduct({sku:'COMMITTED',name:'Committed',price:100,cost:50});s.db.db.exec('BEGIN IMMEDIATE');s.db.run(\"UPDATE products SET name='UNCOMMITTED'\");process.exit(12);",modulePath,folder],{encoding:"utf8",windowsHide:true});assert.equal(child.status,12,child.stderr);const s=new Service(folder);services.push(s);assert.equal(s.snapshot({}).products[0].name,"Committed");assert.equal(s.db.one("PRAGMA integrity_check").integrity_check,"ok");return {childExit:child.status,committedData:true,uncommittedRolledBack:true};});
  await check("R09","Unknown IPC action rejects cleanly",async()=>{const s=svc("invalid");await assert.rejects(()=>s.execute("doesNotExist",{}),/Неизвестная/);return {rejected:true};});
  await check("R10","Invalid product payload rejected without insert",async()=>{const s=svc("validation");await assert.rejects(()=>s.execute("productSave",{sku:"BAD",name:"",price:-1,cost:0}));assert.equal(s.snapshot({}).productCount,0);return {count:0};});
  await check("R11","Failed split transfer retains recovery metadata and permits recovery",async()=>{
    const s=svc("journal"); const folder=path.join(root,"journal-files");fs.mkdirSync(folder);
    const input=path.join(folder,"source.csv");fs.writeFileSync(input,"SKU;Group\n001;A\n002;B\n");
    const first=path.join(folder,"out - A.csv");const second=path.join(folder,"out - B.csv");fs.writeFileSync(first,"ORIGINAL A");fs.writeFileSync(second,"ORIGINAL B");
    const opened=await s.execute("transferOpen",{role:"source"},undefined,undefined,[input]);
    const originalRename=fsp.rename;fsp.rename=async(from,to)=>{if(String(to)===second)throw new Error("INJECTED_EACCES_SECOND_OUTPUT");return originalRename(from,to);};
    try{await assert.rejects(()=>s.execute("transferRun",{session:opened.session,sources:[{id:opened.files[0].id}],def:definition},path.join(folder,"out.csv")),/INJECTED/);}finally{fsp.rename=originalRename;}
    const row=s.db.one("SELECT id,status,outputs,backup FROM transfer_runs");let rollbackError;
    try{await s.execute("transferRollback",{id:row.id});}catch(error){rollbackError=String(error.message);}
    const evidence={status:row.status,outputs:row.outputs,backup:row.backup,rollbackError,first:fs.readFileSync(first,"utf8"),backupFiles:fs.readdirSync(path.join(s.directory,"backups","files")).length};
    assert.equal(evidence.first,"ORIGINAL A","Failed transfer is not recoverable from journal: "+JSON.stringify(evidence));return evidence;
  });
} finally {
  for(const s of services){s.workflow.dispose();s.db.close();}
  const report={date:new Date().toISOString(),summary:{total:results.length,pass:results.filter(r=>r.status==="PASS").length,fail:results.filter(r=>r.status==="FAIL").length},results};
  fs.writeFileSync(new URL("./independent-probes.json",import.meta.url),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
  assert.ok(root.startsWith(path.join(os.tmpdir(),"storeflow-readiness-probe-")));
  fs.rmSync(root,{recursive:true,force:true});
}
