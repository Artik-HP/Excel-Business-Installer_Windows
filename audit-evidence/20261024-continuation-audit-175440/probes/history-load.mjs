import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { demandHistory } from '../../../src/core/trading/demand-history.ts';
const ev=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const history=Array.from({length:60},(_,i)=>{const month=`${2020+Math.floor(i/12)}-${String(i%12+1).padStart(2,'0')}`;return {month,column:month};});
const rows=Array.from({length:25000},(_,i)=>[`SKU-${String(Math.floor(i/5)).padStart(5,'0')}`,`S${i%5}`,0,...history.map((_,m)=>(m%12+1)*10)]);
const table={id:randomUUID(),file:'synthetic-memory',sheet:'History',headers:['SKU','Store','Stock',...history.map(x=>x.column)],rows,rowNumbers:rows.map((_,i)=>i+2),formulaCells:[],warnings:[]};
const results=[];
for(const scope of ['store','network']) {
  const start=performance.now();
  const result=demandHistory([table],{sku:'SKU',store:'Store',stock:'Stock'},history,scope,'reject');
  const expected=scope==='store'?25000:5000;
  const errors=result.products.filter(x=>x.xyz!=='Z'||x.cv!==53.11||!x.seasonality||x.seasonality[0]!==0.1538||x.seasonality[11]!==1.8462).length;
  results.push({scope,rows:rows.length,months:history.length,cells:rows.length*table.headers.length,products:result.products.length,expectedProducts:expected,milliseconds:Math.round(performance.now()-start),errors,ok:errors===0&&result.products.length===expected});
}
await fs.writeFile(path.join(ev,'logs/history-load.json'),JSON.stringify({results,rss:process.memoryUsage().rss},null,2));
console.log(JSON.stringify(results,null,2));
if(results.some(x=>!x.ok))process.exitCode=1;
