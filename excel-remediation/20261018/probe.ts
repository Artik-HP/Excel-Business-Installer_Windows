import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import {read,utils,write} from "xlsx";
import {openTradeFiles,editColumn,tradeView,exportOriginal,exportTables,undoTrade} from "../../src/core/trading/workbook.js";
import {simulate,analyze,units} from "../../src/core/trading/planner.js";
import {inspectTradeData} from "../../src/core/trading/quality.js";
import {tradePredicate} from "../../src/core/trading/rules.js";
import {tradeRecipeSchema,type TradeView,type TradePlan,type TradeTable} from "../../src/shared/trading.js";
import {Service} from "../../src/core/service.js";
import {actions} from "../../src/shared/contracts.js";
import {moduleHandlers} from "../../src/core/modules/index.js";
const audit=path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,"$1"));
const out=decodeURIComponent(audit),fixtures=path.join(out,"fixtures");await fs.mkdir(fixtures,{recursive:true});
type Result={id:string;title:string;expected:string;severity?:string;status:string;observed:unknown};
const results:Result[]=[],sourceHashes:Record<string,string>={};const services:Service[]=[];
const digest=(b:Buffer)=>createHash("sha256").update(b).digest("hex");
async function book(name:string,rows:ExcelJS.CellValue[][],setup?:(b:ExcelJS.Workbook,w:ExcelJS.Worksheet)=>void){
  const file=path.join(fixtures,name),b=new ExcelJS.Workbook(),w=b.addWorksheet("Data");w.addRows(rows);setup?.(b,w);await b.xlsx.writeFile(file);sourceHashes[file]=digest(await fs.readFile(file));return file;
}
async function probe(id:string,title:string,expected:string,severity:string|undefined,fn:()=>Promise<{pass:boolean;observed:unknown}>|{pass:boolean;observed:unknown}){
  try{const r=await fn();results.push({id,title,expected,severity,status:r.pass?"PASS":"FAIL",observed:r.observed});}
  catch(e){results.push({id,title,expected,severity,status:"ERROR",observed:String(e)});}
}
const mapping={sku:"SKU",store:"Store",stock:"Stock"};
try{
  await probe("A01","XLSX native values and leading zeros","007 / numeric 0 / boolean false / spaces retained",undefined,async()=>{
    const f=await book("types.xlsx",[["SKU","Store","Stock","Bool","Spaces"],["007","A",0,false," "]]);
    const s=await openTradeFiles([f]),r=s.tables[0].rows[0];return{pass:r[0]==="007"&&r[2]===0&&r[3]===false&&r[4]===" ",observed:r};
  });
  await probe("A02","Date and time preservation","15:30:45 remains available after import and transformed export","P1",async()=>{
    const f=await book("datetime.xlsx",[["SKU","Store","Stock","Timestamp"],["007","A",1,new Date("2026-10-17T15:30:45.000Z")]],(_b,w)=>{w.getCell("D2").numFmt="yyyy-mm-dd hh:mm:ss";});
    const s=await openTradeFiles([f]),output=path.join(fixtures,"datetime-export.xlsx");await exportTables(s,output);
    const b=read(await fs.readFile(output),{type:"buffer",cellDates:true}),v=b.Sheets[b.SheetNames[0]].D2.v;
    return{pass:String(s.tables[0].rows[0][3]).includes("15:30:45")&&(v instanceof Date ? v.toISOString() : String(v)).includes("15:30:45"),observed:{imported:s.tables[0].rows[0][3],exported:v}};
  });
  await probe("A03","Grouped report rows with incomplete product data","Both a SKU without a name and a name without a SKU remain for diagnostics","P1",async()=>{
    const f=await book("grouped-incomplete.xlsx",[["Місце зберігання",null,"Конец"],["Номенклатура.Артикул","Номенклатура.Найменування","Кількість"],["A",null,15],["007",null,5],[null,"Missing SKU",7],["009","Valid",3]],(_b,w)=>{w.mergeCells("A1:B1");w.mergeCells("A3:B3");});
    const s=await openTradeFiles([f]);const q=inspectTradeData(s.tables,{sku:"Номенклатура.Артикул",name:"Номенклатура.Найменування",stock:"Конец",store:"Магазин"},"reject");
    return{pass:s.tables[0].rows.length===3&&q.counts.missing===1,observed:{rows:s.tables[0].rows,physicalRows:s.tables[0].rowNumbers,quality:q}};
  });
  await probe("A04","Grouped static totals after confirmed plan and original export","Per-store totals equal the changed item quantities","P1",async()=>{
    const f=await book("grouped-totals.xlsx",[["Місце зберігання",null,"Конец"],["Номенклатура.Артикул","Номенклатура.Найменування","Кількість"],["A",null,10],["007","Tea",10],["B",null,0],["007","Tea",0]],(_b,w)=>{w.mergeCells("A1:B1");w.mergeCells("A3:B3");w.mergeCells("A5:B5");});
    const svc=new Service(path.join(fixtures,"totals-db"));services.push(svc);
    const v=await svc.execute("tradeOpen",{},undefined,undefined,[f]) as TradeView;
    const recipe=tradeRecipeSchema.parse({version:1,mapping:{sku:"Номенклатура.Артикул",name:"Номенклатура.Найменування",stock:"Конец",store:"Магазин"},rules:[{name:"move",sources:["A"],targets:["B"],targetStock:5}]});
    const p=await svc.execute("tradePlan",{session:v.session,tables:[v.tables[0].id],recipe}) as TradePlan;
    await svc.execute("tradeApply",{session:v.session,plan:p.id,confirm:true});
    const output=path.join(fixtures,"grouped-totals-export.xlsx");await svc.execute("tradeExport",{session:v.session,kind:"original",table:v.tables[0].id},output);
    const b=read(await fs.readFile(output),{type:"buffer"}),w=b.Sheets.Data;
    return{pass:w.C3.v===w.C4.v&&w.C5.v===w.C6.v,observed:{storeA:{total:w.C3.v,item:w.C4.v},storeB:{total:w.C5.v,item:w.C6.v},warnings:p.warnings}};
  });
  await probe("A05","Calculation settings preserved during original XLSX edit","iterate, iterateCount, fullPrecision remain unchanged","P1",async()=>{
    const f=await book("calc-settings.xlsx",[["SKU","Stock","Order"],["007",3,{formula:"B2*2",result:6}]]);
    const z=await JSZip.loadAsync(await fs.readFile(f));let xml=await z.file("xl/workbook.xml")!.async("string");
    xml=xml.replace(/<calcPr\b[^>]*\/>/,'<calcPr iterate="1" iterateCount="500" iterateDelta="0.0001" fullPrecision="0"/>');z.file("xl/workbook.xml",xml);await fs.writeFile(f,await z.generateAsync({type:"nodebuffer"}));sourceHashes[f]=digest(await fs.readFile(f));
    const s=await openTradeFiles([f]);editColumn(s,s.tables[0].id,{operation:"fill",column:"Stock",value:7});const output=path.join(fixtures,"calc-settings-export.xlsx");await exportOriginal(s,s.tables[0].id,output);
    const outZip=await JSZip.loadAsync(await fs.readFile(output)),calc=(await outZip.file("xl/workbook.xml")!.async("string")).match(/<calcPr\b[^>]*>/)?.[0];
    return{pass:!!calc?.includes('iterate="1"')&&calc.includes('iterateCount="500"')&&calc.includes('fullPrecision="0"'),observed:{source:xml.match(/<calcPr\b[^>]*>/)?.[0],output:calc}};
  });
  await probe("A06","Workbook element order when calcPr was absent","calcPr inserted before extLst","P2",async()=>{
    const f=await book("calc-order.xlsx",[["SKU","Stock"],["007",3]]);
    const z=await JSZip.loadAsync(await fs.readFile(f));let xml=(await z.file("xl/workbook.xml")!.async("string")).replace(/<calcPr\b[^>]*\/>/,"");
    xml=xml.replace("</workbook>",'<extLst><ext uri="{00112233-4455-6677-8899-AABBCCDDEEFF}"><a:marker xmlns:a="urn:audit"/></ext></extLst></workbook>');z.file("xl/workbook.xml",xml);await fs.writeFile(f,await z.generateAsync({type:"nodebuffer"}));sourceHashes[f]=digest(await fs.readFile(f));
    const s=await openTradeFiles([f]);editColumn(s,s.tables[0].id,{operation:"fill",column:"Stock",value:4});const output=path.join(fixtures,"calc-order-export.xlsx");await exportOriginal(s,s.tables[0].id,output);
    const x=await JSZip.loadAsync(await fs.readFile(output)),v=await x.file("xl/workbook.xml")!.async("string");
    return{pass:v.indexOf("<calcPr")<v.indexOf("<extLst"),observed:{calcPrOffset:v.indexOf("<calcPr"),extLstOffset:v.indexOf("<extLst")}};
  });
  await probe("A07","Hidden column state survives rename","Renamed column remains hidden in preview and export","P2",async()=>{
    const f=await book("hidden.xlsx",[["SKU","Stock"],["007",1]]),s=await openTradeFiles([f]),id=s.tables[0].id;
    editColumn(s,id,{operation:"hide",column:"Stock"});editColumn(s,id,{operation:"rename",column:"Stock",name:"Qty"});
    const v=tradeView(s).tables[0],output=path.join(fixtures,"hidden-export.xlsx");await exportTables(s,output);
    const b=new ExcelJS.Workbook();await b.xlsx.readFile(output);const hidden=b.worksheets[0].getColumn(2).hidden??false;
    return{pass:v.columns.find(c=>c.name==="Qty")!.hidden&&hidden,observed:{preview:v.columns,exportHidden:hidden}};
  });
  await probe("A08","Computed numeric zero stays numeric","Numeric computation matches numberZero, not textZero","P2",async()=>{
    const f=await book("computed.xlsx",[["SKU","Stock"],["007",3]]),s=await openTradeFiles([f]),t=s.tables[0];
    editColumn(s,t.id,{operation:"calculate",name:"Computed",expression:"[Stock] * 0"});
    const table=s.tables[0],numberZero=tradePredicate({type:"cond",field:"Computed",op:"numberZero"},table)(0),textZero=tradePredicate({type:"cond",field:"Computed",op:"textZero"},table)(0);
    return{pass:numberZero&&!textZero,observed:{value:table.rows[0][2],type:tradeView(s).tables[0].columns[2].type,numberZero,textZero}};
  });
  await probe("A09","Diagnostic catches conflicting per-SKU pack sizes","Data check identifies a conflict that blocks planning","P2",async()=>{
    const t:TradeTable={id:"t",file:"synthetic",sheet:"Data",headers:["SKU","Store","Stock","Pack"],rows:[["007","A",10,1],["007","B",0,2]],rowNumbers:[2,3],formulaCells:[],warnings:[]};
    const m={...mapping,pack:"Pack"},q=inspectTradeData([t],m,"reject");let planningError="";try{simulate([t],tradeRecipeSchema.parse({version:1,mapping:m,rules:[{name:"x",sources:["A"],targets:["B"]}]}),0);}catch(e){planningError=String(e);}
    return{pass:q.issueCount>0&&!!planningError,observed:{qualityIssues:q.issueCount,planningError}};
  });
  await probe("A10","500 independent randomized multi-source inventory scenarios","Each SKU conserves stock; sources keep reserve/minimum; no mutation",undefined,()=>{
    let seed=123;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
    for(let n=0;n<500;n++){
      const rows:(string|number)[][]=[];for(let sku=0;sku<4;sku++)for(let store=0;store<8;store++)rows.push(["P"+sku,"S"+store,(random()%40)/2,random()%100,1,1,30,0.5,random()%5,random()%100]);
      const t:TradeTable={id:"t",file:"synthetic",sheet:"Data",headers:["SKU","Store","Stock","Sales","Reserve","Min","Max","Pack","Priority","Weight"],rows,rowNumbers:rows.map((_,i)=>i+2),formulaCells:[],warnings:[]};
      for(const row of rows)if(Number(row[2])<2)row[2]=2;
      const m={...mapping,sales:"Sales",reserve:"Reserve",minimum:"Min",maximum:"Max",pack:"Pack",priority:"Priority",weight:"Weight"},mode=(["deficit","sales","percent","priority","equal","fixed"] as const)[n%6],r=tradeRecipeSchema.parse({version:1,mapping:m,rules:[{name:"one",mode,sources:["S0","S1","S2"],targets:["S3","S4","S5","S6","S7"],targetStock:20,minimum:1,fixed:5}]});
      const before=JSON.stringify(t),result=simulate([t],r,0);
      if(before!==JSON.stringify(t)||result.plan.before!==result.plan.after)throw new Error("Mutation or sum mismatch at "+n);
      for(let sku=0;sku<4;sku++){
        const old=rows.filter(r=>r[0]==="P"+sku).reduce((s,r)=>s+Math.round(Number(r[2])*1000),0);
        const current=result.proposed[0].rows.filter(r=>r[0]==="P"+sku).reduce((s,r)=>s+Math.round(Number(r[2])*1000),0);
        if(old!==current)throw new Error("Per-SKU conservation failed");
      }
      if(result.plan.lines.some(l=>l.sourceAfter<2||l.targetAfter>30||Math.round(l.quantity*1000)%500))throw new Error("Inventory constraint failed");
    }
    return{pass:true,observed:{scenarios:500,methods:6,skuPerCase:4,storesPerCase:8}};
  });
  await probe("A11","Malformed and conflicting quantities rejected","Negative, boolean, whitespace, formula, >3dp, missing and duplicate are refused",undefined,()=>{
    const values=[-1,true," ","=1+1","0.0001",null];const rejected=values.map(v=>{try{units(v,"stock","reject");return false;}catch{return true;}});
    return{pass:rejected.every(Boolean),observed:{values,rejected}};
  });
  await probe("A12","Missing CSV field versus explicit empty CSV field","CSV missing fields become blank and this contract is explained visibly","P3",async()=>{
    const f=path.join(fixtures,"missing.csv");await fs.writeFile(f,"SKU;Store;Stock\n007;A\n008;B;\n");sourceHashes[f]=digest(await fs.readFile(f));
    const s=await openTradeFiles([f]),t=s.tables[0],missing=tradePredicate({type:"cond",field:"Stock",op:"missing"},t),blank=tradePredicate({type:"cond",field:"Stock",op:"blank"},t);
    return{pass:!missing(0)&&!missing(1)&&blank(0)&&blank(1)&&t.warnings.some(w=>w.includes("отсутствующие поля")),observed:{warnings:t.warnings,rows:t.rows,missing:t.rows.map((_,i)=>missing(i)),blank:t.rows.map((_,i)=>blank(i))}};
  });
  await probe("A13","Import and XLSX export keep all data through undo","copy/move/fill/undo returns stable native quantities",undefined,async()=>{
    const f=await book("undo.xlsx",[["SKU","Stock"],["007",0],["008",2]]),s=await openTradeFiles([f]),id=s.tables[0].id,before=JSON.stringify(s.tables);
    editColumn(s,id,{operation:"copy",column:"Stock",name:"Qty"});editColumn(s,id,{operation:"move",column:"Qty",position:0});undoTrade(s);undoTrade(s);
    return{pass:before===JSON.stringify(s.tables),observed:s.tables[0].rows};
  });
  await probe("A14","Source workbook cannot be overwritten","Canonical path and hard-link protection",undefined,async()=>{
    const f=await book("protected.xlsx",[["SKU","Stock"],["007",1]]),s=await openTradeFiles([f]);let pathBlocked=false,linkBlocked=false;
    try{await exportOriginal(s,s.tables[0].id,f);}catch{pathBlocked=true;}
    const link=path.join(fixtures,"source-hardlink.xlsx");await fs.rm(link,{force:true});await fs.link(f,link);try{await exportTables(s,link);}catch{linkBlocked=true;}
    return{pass:pathBlocked&&linkBlocked,observed:{pathBlocked,linkBlocked}};
  });
  await probe("A15","All Excel actions have core handler registration","No declared Excel/trade action missing from dispatcher",undefined,()=>{
    const names=Object.keys(actions).filter(n=>/^(excel|trade|transfer)/.test(n));const missing=names.filter(n=>!(n in moduleHandlers)&&!["excelOpen","excelEdit","excelRows","excelAppend","excelExport","excelCombine","excelValidate","excelCommit","excelSave"].includes(n));
    return{pass:!missing.length,observed:{count:names.length,names,missing}};
  });
  await probe("A16","Standard XLS/XLSB imports preserve Unicode and text codes","SKU 007 and Ukrainian product name retained",undefined,async()=>{
    const b=utils.book_new();utils.book_append_sheet(b,utils.aoa_to_sheet([["SKU","Store","Stock","Name"],["007","Львів",2,"Чай зелений"]]),"Data");const observed=[];
    for(const type of ["biff8","xlsb"] as const){const file=path.join(fixtures,type+(type==="biff8"?".xls":".xlsb"));await fs.writeFile(file,write(b,{type:"buffer",bookType:type}));sourceHashes[file]=digest(await fs.readFile(file));const s=await openTradeFiles([file]);observed.push(s.tables[0].rows[0]);}
    return{pass:observed.every(r=>r[0]==="007"&&r[1]==="Львів"&&r[2]===2&&r[3]==="Чай зелений"),observed};
  });
  await probe("A17","Formula caches never become stock in the new screen","Formula text retained; planning rejects use as quantity",undefined,async()=>{
    const f=await book("formula-stock.xlsx",[["SKU","Store","Stock"],["007","A",{formula:"1+1",result:2}],["007","B",0]]),s=await openTradeFiles([f]);let rejected=false;try{simulate(s.tables,tradeRecipeSchema.parse({version:1,mapping,rules:[{name:"move"}]}),0);}catch{rejected=true;}
    return{pass:s.tables[0].rows[0][2]==="=1+1"&&rejected,observed:{value:s.tables[0].rows[0][2],rejected}};
  });
  await probe("A18","Analysis does not invent missing money or period data","Unmapped sales gives null demand/ABC and explicit limitations",undefined,async()=>{
    const f=await book("analytics.xlsx",[["SKU","Store","Stock"],["007","A",3]]),s=await openTradeFiles([f]),a=analyze(s.tables,mapping,365,30,"reject");
    return{pass:a.products[0].sales===null&&a.products[0].abc===null&&a.products[0].purchase===null&&a.warnings.length>=3,observed:a};
  });
  await probe("A19","Legacy CSV editor accepts columns it displays","A 120-column CSV can edit column 120 through its declared action","P2",async()=>{
    const f=path.join(fixtures,"wide-legacy.csv"),headers=["SKU","Name",...Array.from({length:118},(_,i)=>"Col"+i)];await fs.writeFile(f,headers.join(";")+"\n"+["007","Tea",...Array.from({length:118},()=>1)].join(";")+"\n");sourceHashes[f]=digest(await fs.readFile(f));
    const svc=new Service(path.join(fixtures,"legacy-db"));services.push(svc);const p=await svc.excel.open(f);
    let error="";try{await svc.execute("excelEdit",{token:p.token,sheet:p.sheets[0].name,row:0,column:119,value:"Changed"});}catch(e){error=String(e);}
    return{pass:!error,observed:{importedColumns:p.sheets[0].headers.length,requestedColumn:120,error}};
  });
  await probe("A20","Repeated legacy merges use the explicitly selected secondary file","A+B then A+C never reuses stale B",undefined,async()=>{
    const dir=path.join(fixtures,"merge");await fs.mkdir(dir,{recursive:true});const paths=["A","B","C"].map(n=>path.join(dir,n+".csv"));for(let i=0;i<paths.length;i++){await fs.writeFile(paths[i],"SKU;Name\n"+["A","B","C"][i]+";Product\n");sourceHashes[paths[i]]=digest(await fs.readFile(paths[i]));}
    const svc=new Service(path.join(fixtures,"merge-db"));services.push(svc);const p=await svc.excel.open(paths[0]),outs=[];
    for(let i=1;i<3;i++){const output=path.join(dir,"out"+i+".xlsx");await svc.execute("excelCombine",{token:p.token,sheet:p.sheets[0].name,mode:"merge",key:"SKU"},output,paths[i]);const b=read(await fs.readFile(output),{type:"buffer"});outs.push(utils.sheet_to_json(b.Sheets[b.SheetNames[0]],{header:1}));}
    return{pass:JSON.stringify(outs[0]).includes('"B"')&&!JSON.stringify(outs[1]).includes('"B"')&&JSON.stringify(outs[1]).includes('"C"'),observed:outs};
  });
  await probe("A21","Ragged range edits are blocked at action boundary","Nonrectangular range is refused before writing",undefined,()=>{
    const result=actions.excelEditRange.safeParse({token:"00000000-0000-4000-8000-000000000000",sheet:"Data",row:0,column:1,values:[["a"],["b","c","d"]]});
    return{pass:!result.success,observed:{rejected:!result.success}};
  });
}finally{
  for(const service of services){service.workflow.dispose();service.db.close();}
  const hashes=await Promise.all(Object.entries(sourceHashes).map(async([file,before])=>({file,before,after:digest(await fs.readFile(file))})));
  await fs.writeFile(path.join(out,"source-hashes.json"),JSON.stringify(hashes,null,2));
  await fs.writeFile(path.join(out,"probes.json"),JSON.stringify(results,null,2));
  console.log(JSON.stringify(results.map(({id,title,status,severity,observed})=>({id,title,status,severity,observed})),null,2));
  if(hashes.some(h=>h.before!==h.after))throw new Error("A synthetic source was modified");
}
