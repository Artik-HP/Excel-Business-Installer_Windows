import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import {fileURLToPath} from 'node:url';
import {openTradeFiles} from '../../dist/main/core/trading/workbook.js';
import {analyze} from '../../dist/main/core/trading/planner.js';
const own=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(own,'../..'),out=path.join(root,'local-work/stages/20261024-next-stage/native-dates');
if(fs.existsSync(out))throw Error('Use a new probe directory');fs.mkdirSync(out);
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const results=[];
for(const [day,expected] of [['2026-10-24',5],['2026-11-03',5],['2026-11-04',0]]){
  const file=path.join(out,day+'.xlsx'),book=new ExcelJS.Workbook();
  const sheet=book.addWorksheet('Data');sheet.addRows([['SKU','Store','Stock','Sales','Incoming','Received','Due'],['001','A',3,10,8,3,new Date(day+'T00:00:00.000Z')]]);sheet.getCell('G2').numFmt='yyyy-mm-dd';
  await book.xlsx.writeFile(file);const before=hash(file),session=await openTradeFiles([file]);
  const result=analyze(session.tables,{sku:'SKU',store:'Store',stock:'Stock',sales:'Sales',incoming:'Incoming',incomingReceived:'Received',incomingDate:'Due'},10,10,'reject','store','2026-10-24');
  const actual=result.products[0].incoming,sourceUnchanged=before===hash(file);
  if(actual!==expected||!sourceUnchanged)throw Error('Native date differs: '+JSON.stringify({day,actual,expected,sourceUnchanged}));
  results.push({day,expected,actual,sourceUnchanged,parsedDate:session.tables[0].rows[0][6],provenance:session.tables[0].dateCells});
}
fs.writeFileSync(path.join(own,'native-dates.json'),JSON.stringify({ok:true,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,level:'actual synthetic XLSX -> installed SheetJS reader -> compiled planner; not Office COM',results},null,2)+'\n');
console.log(JSON.stringify({ok:true,dates:results.length,allSourceHashesUnchanged:true}));
