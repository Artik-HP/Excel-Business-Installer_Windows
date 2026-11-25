import {afterEach,describe,expect,it,vi} from "vitest";
import fs from "node:fs";
import path from "node:path";
import {randomUUID} from "node:crypto";
import ExcelJS from "exceljs";
import {Service} from "../src/core/service";
import {attention,productStory,catalogQuality} from "../src/core/insights";
import {insightsActions} from "../src/shared/insights";
import {actions} from "../src/shared/contracts";
import {roleCapabilities} from "../src/shared/permissions";

const services:Service[]=[],dirs:string[]=[];
afterEach(()=>{vi.useRealTimers();for(const s of services.splice(0)){s.workflow.dispose();s.db.close();}for(const d of dirs.splice(0))fs.rmSync(d,{recursive:true,force:true});});
function setup(unit:"pcs"|"kg"="pcs") {
  const parent=path.resolve("local-work/profiles/553-unit");fs.mkdirSync(parent,{recursive:true});
  const dir=fs.mkdtempSync(path.join(parent,"p-"));dirs.push(dir);const svc=new Service(dir);services.push(svc);
  const l=svc.ledger, a=l.saveStore({name:"A",address:"",contact:"",active:true}),b=l.saveStore({name:"B",address:"",contact:"",active:true});
  const supplier=l.saveSupplier({name:"Поставщик",contact:""});
  const p=l.saveProduct({sku:"00123",name:"Пример",unit,cost:unit==="pcs"?10000:8000,price:unit==="pcs"?15000:12000,supplier:supplier.id,minimum:unit==="pcs"?8000:0,maximum:unit==="pcs"?15000:0});
  return {svc,l,db:svc.db,a,b,p,supplier};
}
const story=(c:ReturnType<typeof setup>,extra:object={})=>productStory(c.db,insightsActions.productStory.parse({product:c.p.id,store:c.a.id,...extra}));
const problems=(c:ReturnType<typeof setup>,extra:object={},caps=roleCapabilities.owner)=>attention(c.db,insightsActions.attention.parse(extra),caps);

describe("D1/D2 linked stock explanation",()=>{
  it.each(["pcs","kg"] as const)("independent receipt/sale/partial-return oracle for %s",unit=>{
    const c=setup(unit),q=unit==="pcs"?[10000,3000,1000]:[1250,375,125];
    c.l.post({id:randomUUID(),kind:"receipt",store:c.a.id,lines:[{product:c.p.id,qty:q[0]}],created:"2026-11-01T09:00:00.000Z"});
    const sale=c.l.post({id:randomUUID(),kind:"sale",store:c.a.id,lines:[{product:c.p.id,qty:q[1]}],created:"2026-11-02T09:00:00.000Z"});
    c.l.returnSale({id:randomUUID(),sale:sale.id,lines:[{line:c.l.lines(sale.id)[0].id,qty:q[2]}]});
    const r=story(c,{limit:1});
    expect(r.current.physical).toBe(unit==="pcs"?8000:1000);
    expect(r.current.value).toBe(unit==="pcs"?80000:8000);
    expect(r.closing).toBe(r.current.physical);expect(r.total).toBe(3);expect(r.movements).toHaveLength(1);
    const m=c.svc.analytics.metrics({});
    expect([m.revenue,m.cost,m.grossProfit]).toEqual(unit==="pcs"?[30000,20000,10000]:[3000,2000,1000]);
    const period=story(c,{from:"2026-11-02T00:00:00.000Z",to:"2026-11-02T23:59:59.999Z"});
    expect([period.opening,period.change,period.closing]).toEqual([q[0],-q[1],q[0]-q[1]]);
    expect(period.current.physical).toBe(unit==="pcs"?8000:1000);
    if(unit==="pcs") {
      c.l.reserve(actions.reservationCreate.parse({id:randomUUID(),store:c.a.id,product:c.p.id,qty:2000}));
      const transfer=c.l.post({id:randomUUID(),kind:"transfer",store:c.a.id,target:c.b.id,lines:[{product:c.p.id,qty:1000}]});
      expect(story(c).current).toMatchObject({physical:7000,reserved:2000,available:5000});
      expect(productStory(c.db,insightsActions.productStory.parse({product:c.p.id,store:c.b.id})).current).toMatchObject({physical:0,incoming:1000});
      c.l.receiveTransfer(transfer.id);
      const rb=productStory(c.db,insightsActions.productStory.parse({product:c.p.id,store:c.b.id}));
      expect(rb.current.physical).toBe(1000);expect(story(c).current.value+rb.current.value).toBe(80000);
    }
  });
  it("does not leak order links or write history to a read-only viewer",async()=>{
    const c=setup(),revision=c.db.revision;
    const r=await c.svc.execute("productStory",{product:c.p.id,store:c.a.id},undefined,undefined,undefined,roleCapabilities.viewer,"viewer");
    expect(r).toMatchObject({expected:null,expectedTotal:null});expect(c.db.revision).toBe(revision);
    await expect(c.svc.execute("productStory",{product:c.p.id,store:c.a.id},undefined,undefined,undefined,[],"none")).rejects.toThrow("прав");
    expect(()=>story(c,{product:randomUUID()})).toThrow("не найдены");
    expect(()=>insightsActions.productStory.parse({product:c.p.id,store:c.a.id,from:"2026-12-01T00:00:00.000Z",to:"2026-11-01T00:00:00.000Z"})).toThrow();
  });
  it("dates inbound transfers at acceptance, and agrees with the movement journal",async()=>{
    const c=setup();vi.useFakeTimers();vi.setSystemTime(new Date("2026-11-05T12:00:00.000Z"));
    c.l.post({id:randomUUID(),kind:"receipt",store:c.a.id,lines:[{product:c.p.id,qty:1000}],created:"2026-11-01T09:00:00.000Z"});
    const transfer=c.l.post({id:randomUUID(),kind:"transfer",store:c.a.id,target:c.b.id,lines:[{product:c.p.id,qty:1000}],created:"2026-11-02T09:00:00.000Z"});c.l.receiveTransfer(transfer.id);
    const f=insightsActions.productStory.parse({product:c.p.id,store:c.b.id,to:"2026-11-03T23:59:59.999Z"});
    expect(productStory(c.db,f)).toMatchObject({closing:0,current:{physical:1000},unknownTimes:0});
    const journal=await c.svc.execute("stockMovements",{product:c.p.id,store:c.b.id,to:f.to}) as {total:number};expect(journal.total).toBe(0);
    expect(productStory(c.db,{...f,to:undefined}).movements[0].created).toBe("2026-11-05T12:00:00.000Z");
  });
});

describe("actionable attention",()=>{
  it("counts critical issues and distinct objects before limiting the page",()=>{
    const c=setup();
    c.l.post({id:randomUUID(),kind:"receipt",store:c.a.id,lines:[{product:c.p.id,qty:1000}]});
    c.l.saveProduct({sku:"EMPTY",name:"Нет запаса",minimum:1000});
    const all=problems(c), filtered=problems(c,{criticalOnly:true,limit:1});
    const critical=all.rows.filter(row=>row.severity==="critical");
    expect(critical).toHaveLength(3);
    expect(filtered).toMatchObject({total:3,objects:3,rows:critical.slice(0,1)});
    expect(problems(c,{store:c.a.id,criticalOnly:true}).total).toBe(1);
    expect(problems(c,{criticalOnly:false})).toMatchObject({total:4,rows:all.rows});
  });
  it("uses the latest terminal state per workflow and input file, preserving unrelated failures",()=>{
    const c=setup(),workflow=randomUUID();
    const add=(status:string,file:string)=>c.db.run("INSERT INTO workflow_runs(id,workflow,name,trigger_kind,created,status,def,context) VALUES(?,?,?,'manual',?,?,?,?)",randomUUID(),workflow,"Сценарий","2026-11-18T10:00:00.000Z",status,"{}",JSON.stringify({file}));
    add("failed","a.xlsx");add("failed","a.xlsx");
    expect(problems(c).rows.filter(r=>r.kind==="automation")).toHaveLength(1);
    add("failed","b.xlsx");add("done","a.xlsx");
    expect(problems(c).rows.filter(r=>r.kind==="automation")).toHaveLength(1);
    add("done","b.xlsx");expect(problems(c).rows.filter(r=>r.kind==="automation")).toHaveLength(0);
  });
  it("counts stable distinct reasons, filters stores, removes fixed records, and excludes forbidden sources",()=>{
    const c=setup();
    c.l.post({id:randomUUID(),kind:"receipt",store:c.a.id,lines:[{product:c.p.id,qty:3000,batch:{code:"EXP",expiry:"2026-01-01"}}]});
    vi.useFakeTimers();vi.setSystemTime(new Date("2026-11-18T10:00:00.000Z"));
    const reserve=c.l.reserve(actions.reservationCreate.parse({id:randomUUID(),store:c.a.id,product:c.p.id,qty:1000,until:"2026-11-18"}));
    vi.setSystemTime(new Date("2026-11-19T10:00:00.000Z"));
    const now="2026-11-18T10:00:00.000Z",run=randomUUID();
    c.db.run("INSERT INTO workflow_runs(id,workflow,name,trigger_kind,created,status,def) VALUES(?,?,?,'manual',?,'failed','{}')",run,randomUUID(),"Проверка",now);
    const all=problems(c);expect(new Set(all.rows.map(r=>r.kind))).toEqual(new Set(["low","reservation","expired","automation"]));
    expect(problems(c).rows.map(r=>r.id)).toEqual(all.rows.map(r=>r.id));
    expect(all.total).toBe(5); // the unstocked second store is also below its product minimum
    expect(all.objects).toBe(3); // A/product, B/product, global run
    const filtered=problems(c,{store:c.a.id});expect(filtered.rows.every(r=>r.store===c.a.id)).toBe(true);expect(filtered.total).toBe(3);
    expect(problems(c,{},roleCapabilities.seller).rows.some(r=>r.kind==="automation")).toBe(false);
    expect(problems(c,{issue:`reservation:${reserve.id}`}).total).toBe(1);
    c.l.releaseReservation(reserve.id);expect(problems(c,{issue:`reservation:${reserve.id}`}).total).toBe(0);
    expect(problems(c,{limit:1}).total).toBe(4);expect(problems(c,{limit:1}).rows).toHaveLength(1);
  });
  it("handles empty profiles and inclusive local-calendar expiry thresholds",()=>{
    const c=setup();c.l.saveProduct({...c.p,minimum:0,maximum:0});expect(problems(c).total).toBe(0);
    c.l.post({id:randomUUID(),kind:"receipt",store:c.a.id,lines:[{product:c.p.id,qty:1000,batch:{code:"SOON",expiry:"2026-11-25"}}]});
    const f=insightsActions.attention.parse({store:c.a.id,soonDays:7});
    const r=attention(c.db,f,undefined,new Date(2026,10,18,12));expect(r.rows[0].kind).toBe("soon");
    expect(attention(c.db,{...f,soonDays:6},undefined,new Date(2026,10,18,12)).total).toBe(0);
  });
});

describe("catalogue quality is advisory and scoped",()=>{
  it("exports only a rule summary and refuses database/config paths or database aliases",async()=>{
    const c=setup(),file=path.join(c.svc.directory,"quality.xlsx"),alias=path.join(c.svc.directory,"database-alias.xlsx");
    const before=fs.readFileSync(c.db.file);
    await expect(c.svc.execute("catalogQualityExport",{},c.db.file)).rejects.toThrow("XLSX");
    const config=path.join(c.svc.directory,"settings.json");fs.writeFileSync(config,"{\"preserved\":true}");
    await expect(c.svc.execute("catalogQualityExport",{},config)).rejects.toThrow("XLSX");
    fs.linkSync(c.db.file,alias);
    await expect(c.svc.execute("catalogQualityExport",{},alias)).rejects.toThrow("базу приложения");
    expect(fs.readFileSync(c.db.file)).toEqual(before);expect(fs.readFileSync(config,"utf8")).toBe('{"preserved":true}');
    await expect(c.svc.execute("catalogQualityExport",{},file,undefined,undefined,roleCapabilities.seller)).rejects.toThrow("прав");
    await expect(c.svc.execute("catalogQualityExport",{},file)).resolves.toBe(file);
    const book=new ExcelJS.Workbook();await book.xlsx.readFile(file);const sheet=book.worksheets[0];
    expect(sheet.rowCount).toBe(5);expect(sheet.columnCount).toBe(5);
    expect(sheet.getRow(1).values).toEqual([undefined,"Правило","Статус","Проверено применимых","Предупреждений","Время проверки"]);
    expect(JSON.stringify(sheet.getSheetValues())).not.toContain(c.p.name);
  });
  it("has four distinct applicable rules and valid exceptions; no repair writes",()=>{
    const c=setup();
    const missing=c.l.saveProduct({sku:"MISSING",name:"Без поставщика",minimum:1000});
    const price=c.l.saveProduct({sku:"NOPRICE",name:"Нет цены",supplier:c.supplier.id,minimum:1000});
    const policy=c.l.saveProduct({sku:"POLICY",name:"Без параметров",cost:100,price:200});
    c.l.post({id:randomUUID(),kind:"receipt",store:c.a.id,lines:[{product:policy.id,qty:2000},{product:c.p.id,qty:1000}]});
    c.l.post({id:randomUUID(),kind:"sale",store:c.a.id,lines:[{product:policy.id,qty:1000}]});
    c.l.saveProduct({...c.p,price:9000});
    const revision=c.db.revision,q=catalogQuality(c.db,1);
    expect(q.rules.map(r=>[r.id,r.count])).toEqual([["supplier",1],["offer",1],["margin",1],["policy",1]]);
    expect(q.rules[0].rows[0].id).toBe(missing.id);expect(q.rules[1].rows[0].id).toBe(price.id);expect(c.db.revision).toBe(revision);
    expect(()=>catalogQuality(c.db,50,roleCapabilities.seller)).toThrow("прав");
    c.l.saveProduct({...c.p,price:0});expect(catalogQuality(c.db,50).rules.find(r=>r.id==="margin")!.count).toBe(0);
    expect(catalogQuality(c.db,50).rules.find(r=>r.id==="margin")!.status).toBe("clear");
  });
});

describe("D3 snapshot purchase scenarios",()=>{
  function planSetup() {
    const c=setup();c.l.saveProduct({...c.p,cost:1250});c.l.post({id:randomUUID(),kind:"receipt",store:c.a.id,lines:[{product:c.p.id,qty:8000}]});
    c.l.saveProductSupplier({product:c.p.id,supplier:c.supplier.id,price:1250,pack:4000,moq:0,code:"",note:"",leadDays:0,primary:true});
    const params=actions.purchasePlan.parse({store:c.a.id});return {...c,params};
  }
  it("shares clock/data, explains pack/MOQ/budget, blocks excluded rows and stale writes",()=>{
    const c=planSetup();
    const base=c.svc.purchasing.plan(c.params,"owner"),line=base.groups[0].lines[0];
    expect([line.position,line.rop,line.target,line.need,line.qty,line.amount]).toEqual([8000,8000,15000,7000,8000,10000]);
    const comparison=c.svc.purchasing.comparePlan({baseline:base.token,params:{...c.params,budget:0}},"owner");
    expect(comparison.variant.generated).toBe(base.generated);expect(comparison.variant.revision).toBe(base.revision);
    expect(comparison.variant.groups[0].lines[0]).toMatchObject({qty:0,amount:0,need:7000,warnings:expect.arrayContaining(["budgetSkipped"])});
    expect(()=>c.svc.purchasing.createPlanned({token:comparison.variant.token,request:randomUUID(),supplier:c.supplier.id,lines:[{product:c.p.id,qty:1000,price:1250}]},"owner")).toThrow("допустимого плана");
    expect(()=>c.svc.purchasing.comparePlan({baseline:base.token,params:c.params},"other")).toThrow("устарел");
    expect(()=>c.svc.purchasing.comparePlan({baseline:base.token,params:{...c.params,windowDays:7}},"owner")).toThrow("период");
    c.l.saveProductSupplier({product:c.p.id,supplier:c.supplier.id,price:1250,pack:4000,moq:12000,code:"",note:"",leadDays:0,primary:true});
    expect(()=>c.svc.purchasing.createPlanned({token:base.token,request:randomUUID(),supplier:c.supplier.id,lines:[{product:c.p.id,qty:8000,price:1250}]},"owner")).toThrow("устарел");
    const moq=c.svc.purchasing.plan(c.params);expect(moq.groups[0].lines[0]).toMatchObject({qty:12000,amount:15000});
    const budget=c.svc.purchasing.plan({...c.params,budget:10000});expect(budget.groups[0].lines[0]).toMatchObject({qty:0,amount:0});
    expect(c.db.one<{n:number}>("SELECT COUNT(*) n FROM purchase_orders")!.n).toBe(0);
  });
  it("creates one draft on identical retry and checks revision inside the transaction",()=>{
    const c=planSetup(),p=c.svc.purchasing.plan(c.params);
    const input={token:p.token,request:randomUUID(),supplier:c.supplier.id,lines:[{product:c.p.id,qty:8000,price:1250}]};
    const first=c.svc.purchasing.createPlanned(input),second=c.svc.purchasing.createPlanned(input);
    expect(second.order.id).toBe(first.order.id);expect(c.db.one<{n:number}>("SELECT COUNT(*) n FROM purchase_orders")!.n).toBe(1);
    expect(c.svc.purchasing.createPlanned({...input,request:randomUUID()}).order.id).toBe(first.order.id);
    expect(()=>c.svc.purchasing.createPlanned({...input,lines:[{product:c.p.id,qty:4000,price:1250}]})).toThrow("Ключ повтора");
    const fresh=c.svc.purchasing.plan(c.params);vi.useFakeTimers();vi.setSystemTime(Date.now()+11*60_000);
    expect(()=>c.svc.purchasing.comparePlan({baseline:fresh.token,params:c.params})).toThrow("устарел");
  });
  it("rejects broken pack/MOQ edits, rolls back a write failure, and revokes an old authority epoch",async()=>{
    const c=planSetup(),p=c.svc.purchasing.plan(c.params);
    expect(()=>c.svc.purchasing.createPlanned({token:p.token,request:randomUUID(),supplier:c.supplier.id,lines:[{product:c.p.id,qty:1000,price:1250}]})).toThrow("упаковке");
    const original=c.db.run.bind(c.db),spy=vi.spyOn(c.db,"run").mockImplementation((sql,...args)=>{if(sql.startsWith("INSERT INTO purchase_lines"))throw new Error("ENOSPC fixture");return original(sql,...args);});
    expect(()=>c.svc.purchasing.createPlanned({token:p.token,request:randomUUID(),supplier:c.supplier.id,lines:[{product:c.p.id,qty:8000,price:1250}]})).toThrow("ENOSPC");spy.mockRestore();
    expect(c.db.one<{n:number}>("SELECT COUNT(*) n FROM purchase_orders")!.n).toBe(0);expect(c.db.one<{n:number}>("SELECT COUNT(*) n FROM purchase_lines")!.n).toBe(0);
    const plan=await c.svc.execute("purchasePlan",c.params,undefined,undefined,undefined,roleCapabilities.owner,"owner",1) as {token:string};
    await expect(c.svc.execute("purchasePlanCompare",{baseline:plan.token,params:c.params},undefined,undefined,undefined,roleCapabilities.owner,"owner",2)).rejects.toThrow("устарел");
    await expect(c.svc.execute("purchasePlanCreate",{token:plan.token,request:randomUUID(),supplier:c.supplier.id,lines:[{product:c.p.id,qty:8000,price:1250}]},undefined,undefined,undefined,roleCapabilities.seller,"seller",1)).rejects.toThrow("прав");
  });
});
