import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { checkExcelFormula } = await import(src + "shared/excel-compatibility.ts");
for (const f of ["=VLOOKUP(A1,$A:$B,2,0)", "=SUM(A:A)", "=SUM($A:$A)", "=SUM(1:3)", "=SUM($1:$3)", "=SUM(Sheet1!A:A)", "=SUM(Sheet1!$A:$B)", "=SUM(Sheet1!1:3)", "=SUM(Sheet1!A1:B10)", "=SUM(ZZZ:ZZZ)", "=SUM('Мой лист'!A:C)"]) {
  const r = checkExcelFormula(f, "2007", "en");
  console.log(f.padEnd(26), r.compatible ? "OK " : "ОТКАЗ", r.compatible ? r.serialized : JSON.stringify(r.issues).slice(0, 120));
}
