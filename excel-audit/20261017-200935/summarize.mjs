import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
const root=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(root,"../..");
const read=async(name)=>JSON.parse((await fs.readFile(path.join(root,name),"utf8")).replace(/^\uFEFF/,""));
const digest=(bytes)=>createHash("sha256").update(bytes).digest("hex");
const units=await read("unit-results.json"),probes=await read("probes.json"),native=await read("native-excel.json");
const sourceUI=await read("ui-source-results.json"),rerun=await read("automation-rerun.json");
const ui=await read("audit-ui-results.json"),followup=await read("audit-ui-followup-results.json");
const real=await read("real-files.json"),synthetic=await read("source-hashes.json"),screens=await read("screenshots-preserved-source.json");
const originals=[];
for(const item of real){const file=path.join("C:/Users/artik/Downloads",item.file),after=digest(await fs.readFile(file));originals.push({file,before:item.sha256,after,unchanged:after===item.sha256});}
const fixtures=[];
for(const item of synthetic){const after=digest(await fs.readFile(item.file));fixtures.push({...item,current:after,unchanged:item.before===after});}
const screenshots=[];
for(const item of screens){const after=digest(await fs.readFile(item.source));screenshots.push({file:item.source,before:item.before,after,unchanged:item.before.toLowerCase()===after});}
const oldStatus=(await fs.readFile(path.join(root,"baseline-status.txt"),"utf8")).replace(/^\uFEFF/,"").split(/\r?\n/).filter(Boolean);
const finalStatus=(await fs.readFile(path.join(root,"final-status.txt"),"utf8")).replace(/^\uFEFF/,"").split(/\r?\n/).filter(Boolean);
const added=finalStatus.filter(line=>!oldStatus.includes(line));
const removed=oldStatus.filter(line=>!finalStatus.includes(line));
const integrity={checkedAt:new Date().toISOString(),originals,fixtures,screenshots,statusChanges:{added,removed},allOriginalsUnchanged:originals.every(i=>i.unchanged),allSyntheticSourcesUnchanged:fixtures.every(i=>i.unchanged),allDocumentationScreenshotsRestored:screenshots.every(i=>i.unchanged)};
await fs.writeFile(path.join(root,"integrity.json"),JSON.stringify(integrity,null,2));
const rows=[];
const uiFiles=(await fs.readdir(path.join(repo,"test/ui"))).filter(f=>f.endsWith(".spec.ts"));
const files=[...units.testResults.map(t=>t.name),...uiFiles.map(f=>path.join(repo,"test/ui",f))];
const corpus=await Promise.all(files.map(async(file)=>({file,text:await fs.readFile(file,"utf8")})));
for(const action of probes.find(p=>p.id==="A15").observed.names){
  const refs=corpus.filter(c=>new RegExp('(?:"|\x27|`)'+action+'(?:"|\x27|`)').test(c.text)).map(c=>path.relative(repo,c.file).replaceAll("\\","/"));
  rows.push(`| ${action} | да, A15 | ${refs.length?refs.join(", "):"Прямое строковое упоминание не найдено; возможен вызов через общий помощник"} |`);
}
await fs.writeFile(path.join(root,"ACTION_REGISTRY.md"),"# Реестр 48 действий Excel / trade / transfer\n\nA15 проверяет фактическую регистрацию обработчика в Service/moduleHandlers. Ссылки в последнем столбце найдены по тексту файлов из текущего полного набора тестов и UI. Это навигационный индекс, а не утверждение о независимой проверке каждого действия через UI или всех его параметров. Результаты областей смотрите в FUNCTION_TEST_MATRIX.md.\n\n| Действие | Обработчик зарегистрирован | Файлы тестов с прямым упоминанием |\n|---|---|---|\n"+rows.join("\n")+"\n");
const summary={checkedAt:new Date().toISOString(),version:"0.4.0",scope:"StoreFlow Excel module audit; no product fixes",conclusion:"OPEN_HIGH_PRIORITY_DATA_INTEGRITY_FINDINGS",findings:{total:10,P1:5,P2:5,limitations:1},unit:{passed:units.numPassedTests,failed:units.numFailedTests,files:units.testResults.length},sourceUI:sourceUI.stats,isolatedRerun:rerun.stats,additionalPackagedUI:{passed:ui.stats.expected+followup.stats.expected,failed:ui.stats.unexpected+followup.stats.unexpected,skipped:ui.stats.skipped+followup.stats.skipped},probes:{passed:probes.filter(p=>p.status==="PASS").length,failed:probes.filter(p=>p.status==="FAIL").length,errors:probes.filter(p=>p.status==="ERROR").length},nativeExcel:{version:"12.0 / Excel 2007",opened:native.filter(n=>n.opened).length,rejected:native.filter(n=>n.opened===false).length,orderOnlyControlOpens:native.find(n=>n.file==="calc-order-control.xlsx")?.opened},benchmark:await read("benchmark.json"),package:await read("package-verification.json"),integrity:{originalsUnchanged:integrity.allOriginalsUnchanged,syntheticSourcesUnchanged:integrity.allSyntheticSourcesUnchanged,screenshotsRestored:integrity.allDocumentationScreenshotsRestored}};
await fs.writeFile(path.join(root,"summary.json"),JSON.stringify(summary,null,2));
if(!integrity.allOriginalsUnchanged||!integrity.allSyntheticSourcesUnchanged||!integrity.allDocumentationScreenshotsRestored)throw new Error("Audit integrity verification failed");
console.log(JSON.stringify({findings:summary.findings,unit:summary.unit,ui:summary.additionalPackagedUI,probes:summary.probes,nativeExcel:summary.nativeExcel,integrity:summary.integrity},null,2));
