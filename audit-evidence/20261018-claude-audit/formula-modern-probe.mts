// Как проверка формул сериализует «новые» функции (то, что реально попадёт в XML книги).
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { checkExcelFormula } = await import(src + "shared/excel-compatibility.ts");
const cases: [string, string][] = [
  ["=XLOOKUP(A2,Sheet1!A:A,Sheet1!B:B,\"нет\")", "2021"],
  ["=FILTER(A2:B10,B2:B10>5)", "2021"],
  ["=SORT(A2:A10)", "2021"],
  ["=UNIQUE(A2:A10)", "2021"],
  ["=LET(x,A1*2,x+1)", "2021"],
  ["=LET(rate,0.2,price,B2,price*(1+rate))", "2021"],
  ["=SEQUENCE(5)", "2021"],
  ["=IFS(A1>5,\"a\",TRUE,\"b\")", "2019"],
  ["=TEXTJOIN(\", \",TRUE,A1:A5)", "2019"],
  ["=CONCAT(A1,B1)", "2019"],
  ["=AGGREGATE(9,6,A1:A9)", "2010"],
  ["=NETWORKDAYS.INTL(A1,B1,1)", "2010"],
  ["=STDEV.S(A1:A9)", "2010"],
  ["=IFNA(VLOOKUP(A1,B:C,2,0),\"-\")", "2013"],
  ["=SUMIFS(C:C,A:A,\">0\",B:B,\"x\")", "2007"],
  ["=A1&\" \"&B1", "2007"],
  ["=IF(A1>=10,\"много\",IF(A1>=5,\"средне\",\"мало\"))", "2007"],
  ["=VLOOKUP(A2;Лист1!A:C;3;ЛОЖЬ)", "2007"],
  ["=SUM(A1:A5)/COUNT(A1:A5)*100", "2007"],
  ["=ROUND(A1*1,2)", "2007"],
  ["=TEXT(A1,\"dd.mm.yyyy\")", "2007"],
  ["=A1^2", "2007"],
  ["=-A1", "2007"],
  ["=A1%", "2007"],
  ["=SUM(A1:A5)", "2007"],
  ["=SUM(A1:A5,)", "2007"],
  ["=\"текст с \"\"кавычками\"\"\"", "2007"],
  ["=A1<>B1", "2007"],
  ["=INDIRECT(\"A\"&ROW())", "2007"],
  ["=OFFSET(A1,1,1)", "2007"],
  ["=SUM(Sheet1!A1:A5)", "2007"],
  ["=SUM('Мой лист'!A1:A5)", "2007"],
  ["=HYPERLINK(\"http://x\",\"x\")", "2007"],
  ["=WEBSERVICE(\"http://x\")", "2021"],
];
for (const [f, v] of cases) {
  const r = checkExcelFormula(f, v as "2007", /[А-Яа-я]/.test(f) && f.includes(";") ? "ru" : "en");
  console.log(`${r.compatible ? "OK  " : "NO  "} [${v}] ${f}\n       → ${r.serialized}${r.issues.length ? "\n       ⚠ " + r.issues.join(" | ") : ""}`);
}
