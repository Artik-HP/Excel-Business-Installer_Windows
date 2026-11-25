import {afterEach,expect,it} from "vitest";
import fs from "node:fs";
import path from "node:path";
import {randomUUID,createHash} from "node:crypto";
import ExcelJS from "exceljs";
import {Service} from "../src/core/service";
import type {PricelistPage} from "../src/shared/pricelist";
import type {PurchaseDetail,ReorderPlan} from "../src/shared/purchasing";
import {openTradeFiles,tradeView,editColumn,exportTables,exportOriginal} from "../src/core/trading/workbook";
import {readTradeSession,writeTradeSession,compareTradeSession} from "../src/core/trading/session-file";
import {allocationRuleSchema,type TradeDraft} from "../src/shared/trading";
import {Database} from "../src/core/database";

const services:Service[]=[],dirs:string[]=[];
afterEach(()=>{for(const s of services.splice(0)){s.workflow.dispose();s.db.close();}for(const dir of dirs.splice(0))fs.rmSync(dir,{recursive:true,force:true});});
function setup(){const parent=path.resolve("local-work/profiles/553-chains");fs.mkdirSync(parent,{recursive:true});const dir=fs.mkdtempSync(path.join(parent,"p-"));dirs.push(dir);const svc=new Service(dir);services.push(svc);return {svc,dir};}
const sha=(file:string)=>createHash("sha256").update(fs.readFileSync(file)).digest("hex");

it("D4 imports a changed price map, compares one snapshot, and receives a partial order exactly once",async()=>{
  // Oracle fixed before calls: price 13, pack 4, target 15 -> 16/208;
  // variant budget104 -> 8/104; partial receipt3 -> physical3 / expected5, one receipt.
  const {svc,dir}=setup(),l=svc.ledger;
  const store=l.saveStore({name:"D4",address:"",contact:"",active:true}),supplier=l.saveSupplier({name:"D4 supplier",contact:""});
  const product=l.saveProduct({sku:"D4-00123",name:"D4 чай",cost:1000,price:2000,minimum:8000,maximum:15000,supplier:supplier.id});
  const file=path.join(dir,"price.xlsx");
  await svc.excel.write(file,["Код","Цена","Упаковка"],[["D4-00123",12.5,4]]);
  const initial=await svc.excel.open(file),oldMap={code:"Код",price:"Цена",pack:"Упаковка"};
  const first=await svc.execute("pricelistAnalyze",{supplier:supplier.id,token:initial.token,sheet:initial.sheets[0].name,mapping:oldMap}) as PricelistPage;
  await svc.execute("pricelistApply",{id:first.summary.id,confirm:true});
  const changedFile=path.join(dir,"price2.xlsx");
  await svc.excel.write(changedFile,["Цена новая","Упаковка","Код"],[[13,4,"D4-00123"]]);
  const changed=await svc.excel.open(changedFile);
  await expect(svc.execute("pricelistAnalyze",{supplier:supplier.id,token:changed.token,sheet:changed.sheets[0].name,mapping:oldMap})).rejects.toThrow(/колон|столб/i);
  const mapped=await svc.execute("pricelistAnalyze",{supplier:supplier.id,token:changed.token,sheet:changed.sheets[0].name,mapping:{...oldMap,price:"Цена новая"}}) as PricelistPage;
  await svc.execute("pricelistApply",{id:mapped.summary.id,confirm:true});
  const base=await svc.execute("purchasePlan",{store:store.id}) as ReorderPlan;
  expect(base.groups[0].lines[0]).toMatchObject({qty:16000,amount:20800,need:15000});
  const {variant}=await svc.execute("purchasePlanCompare",{baseline:base.token,params:{store:store.id,budget:10400}}) as {variant:ReorderPlan};
  expect(variant.groups[0].lines[0]).toMatchObject({qty:8000,amount:10400});expect(variant.generated).toBe(base.generated);
  const draft=await svc.execute("purchasePlanCreate",{token:variant.token,request:randomUUID(),supplier:supplier.id,lines:[{product:product.id,qty:8000,price:1300}]}) as PurchaseDetail;
  await svc.execute("purchaseApprove",{id:draft.order.id});await svc.execute("purchaseSend",{id:draft.order.id,confirm:true});
  const input={id:draft.order.id,receipt:randomUUID(),lines:[{product:product.id,qty:3000,price:1300}]};
  await svc.execute("purchaseReceive",input);await svc.execute("purchaseReceive",input);
  const availability=await svc.execute("availability",{store:store.id,product:product.id}) as {qty:number;expected:number}[];
  expect(availability[0]).toMatchObject({qty:3000,expected:5000});
  expect(svc.db.one<{n:number}>("SELECT COUNT(*) n FROM documents WHERE kind='receipt'")!.n).toBe(1);
  expect(Database.diagnose(svc.db.file,true).issues).toEqual([]);
});

it("D5 preserves identifiers, date/number types, formula source, session diff, exports and verified recovery",async()=>{
  // Declared modes: working table stores formula text, original-copy preserves formula and source bytes.
  // Stock oracle: 10 receipts at1.00 => qty10000/value1000; writeoff1 then restore => same original ledger.
  const {svc}=setup(),l=svc.ledger;
  const base=path.resolve("local-work/example/553");fs.mkdirSync(base,{recursive:true});
  const short=fs.mkdtempSync(path.join(base,"d5-")),source=path.join(short,"in.xlsx"),saved=path.join(short,"work.sftsession"),output=path.join(short,"out.xlsx"),original=path.join(short,"original.xlsx");
  const b=new ExcelJS.Workbook(),s=b.addWorksheet("Data");s.addRows([["SKU","Store","Stock","Date","Value","Formula"],["00123","A",10,new Date("2026-11-18T00:00:00.000Z"),12.5,{formula:"E2*2",result:25}]]);s.getCell("D2").numFmt="yyyy-mm-dd";await b.xlsx.writeFile(source);
  const sourceHash=sha(source),session=await openTradeFiles([source]),view=tradeView(session);
  const draft:TradeDraft={selected:view.tables.map(t=>t.id),table:view.tables[0].id,mapping:{},rules:[allocationRuleSchema.parse({name:"D5"})],blankNumbers:"reject",scope:"store",excelVersion:"2007",search:"",onlyPurchase:false};
  expect(session.tables[0].rows[0][0]).toBe("00123");expect(session.tables[0].rows[0][4]).toBe(12.5);expect(session.tables[0].rows[0][5]).toBe("=E2*2");
  await writeTradeSession(session,draft,saved);const loaded=await readTradeSession(saved);expect(loaded.session.tables).toEqual(session.tables);
  editColumn(loaded.session,loaded.session.tables[0].id,{operation:"fill",column:"Stock",value:9});
  expect(await compareTradeSession(loaded.session,loaded.draft,saved)).toMatchObject({tables:[{status:"changed",changedRows:1}]});
  await exportTables(loaded.session,output);await exportOriginal(session,session.tables[0].id,original);
  const exported=new ExcelJS.Workbook();await exported.xlsx.readFile(output);const row=exported.worksheets[0].getRow(2);
  expect(row.getCell(1).value).toBe("00123");expect(row.getCell(3).value).toBe(9);expect(row.getCell(4).value).toBeInstanceOf(Date);expect(row.getCell(5).value).toBe(12.5);expect(row.getCell(6).value).toBe("=E2*2");
  const copy=new ExcelJS.Workbook();await copy.xlsx.readFile(original);expect(copy.worksheets[0].getCell("F2").value).toMatchObject({formula:"E2*2"});expect(sha(source)).toBe(sourceHash);
  const store=l.saveStore({name:"D5",address:"",contact:"",active:true}),product=l.saveProduct({sku:"00123",name:"D5",cost:100,price:200});l.post({id:randomUUID(),kind:"receipt",store:store.id,lines:[{product:product.id,qty:10000}]});
  const checkpoint=await svc.backupCenter.create([source]),preview=await svc.backupCenter.preview(checkpoint.id);
  l.post({id:randomUUID(),kind:"writeoff",store:store.id,lines:[{product:product.id,qty:1000}]});
  await svc.backupCenter.restore(preview.token,["database"],true);
  expect(svc.db.one("SELECT qty,value FROM balances WHERE product=? AND store=?",product.id,store.id)).toMatchObject({qty:10000,value:1000});
  expect(Database.diagnose(svc.db.file,true).issues).toEqual([]);
  fs.writeFileSync("local-work/stages/20261118-553/D5-files.json",JSON.stringify({at:new Date().toISOString(),files:[source,saved,output,original].map(file=>({file,sha256:sha(file)})),stock:{qty:10000,value:1000},office:"NOT_RUN: library round-trip only"},null,2));
});
