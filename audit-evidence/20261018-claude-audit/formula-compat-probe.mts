// Проверка проверяющего модуля формул Excel (checkExcelFormula): совместимость по версиям, перевод русского синтаксиса,
// сериализация новых функций (_xlfn.), запрет опасного. Ожидания заданы заранее по правилам Excel, не по выводу кода.
// Запуск: npx tsx audit-evidence/20261018-claude-audit/formula-compat-probe.mts
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { checkExcelFormula } = await import(src + "shared/excel-compatibility.ts");

type Exp = { ok: boolean; serialized?: string; issue?: RegExp };
const cases: [name: string, formula: string, version: string, syntax: "en" | "ru", expect: Exp][] = [
  // ----- классические формулы: совместимы со всеми версиями -----
  ["сумма диапазона", "=SUM(A1:A10)", "2007", "en", { ok: true, serialized: "SUM(A1:A10)" }],
  ["условие с текстом", '=IF(A1>0,"да","нет")', "2007", "en", { ok: true, serialized: 'IF(A1>0,"да","нет")' }],
  ["ВПР на соседний лист", "=VLOOKUP(A2,Sheet1!A:B,2,0)", "2007", "en", { ok: true }],
  ["СУММЕСЛИ с условием в кавычках", '=SUMIF(A:A,">5",B:B)', "2007", "en", { ok: true }],
  ["округление и умножение", "=ROUND(A1*1.2,2)", "2007", "en", { ok: true, serialized: "ROUND(A1*1.2,2)" }],
  ["IFERROR (есть с 2007)", "=IFERROR(A1/B1,0)", "2007", "en", { ok: true }],
  ["склейка текста", '=A1&" "&B1', "2007", "en", { ok: true }],
  ["SUMPRODUCT с массивным условием", "=SUMPRODUCT((A1:A5>0)*(B1:B5))", "2007", "en", { ok: true }],
  ["INDEX + MATCH", "=INDEX(B:B,MATCH(A1,A:A,0))", "2007", "en", { ok: true }],
  ["абсолютные ссылки и процент", "=$A$1*10%", "2007", "en", { ok: true }],
  ["функция листа в кавычках", "='Мой лист'!A1+1", "2007", "en", { ok: true }],
  ["двойные кавычки внутри текста", '=IF(A1="он сказал ""да""",1,0)', "2007", "en", { ok: true }],
  ["блок кода в ответе нейросети", "```excel\n=SUM(A1:A3)\n```", "2007", "en", { ok: true, serialized: "SUM(A1:A3)" }],
  // ----- ограничения версий -----
  ["IFNA нет в 2010", "=IFNA(A1,0)", "2010", "en", { ok: false, issue: /IFNA.*2013/ }],
  ["IFNA есть в 2013", "=IFNA(A1,0)", "2013", "en", { ok: true, serialized: "_xlfn.IFNA(A1,0)" }],
  ["STDEV.S нет в 2007", "=STDEV.S(A1:A9)", "2007", "en", { ok: false, issue: /STDEV\.S.*2010/ }],
  ["IFS нет в 2016", "=IFS(A1>5,1,TRUE,0)", "2016", "en", { ok: false, issue: /IFS.*2019/ }],
  ["IFS есть в 2019", "=IFS(A1>5,1,TRUE,0)", "2019", "en", { ok: true, serialized: "_xlfn.IFS(A1>5,1,TRUE,0)" }],
  ["TEXTJOIN нет в 2016", '=TEXTJOIN(",",TRUE,A1:A3)', "2016", "en", { ok: false, issue: /TEXTJOIN.*2019/ }],
  ["XLOOKUP нет в 2019", "=XLOOKUP(A1,B:B,C:C)", "2019", "en", { ok: false, issue: /XLOOKUP.*2021/ }],
  ["XLOOKUP есть в 2021", "=XLOOKUP(A1,B:B,C:C)", "2021", "en", { ok: true, serialized: "_xlfn.XLOOKUP(A1,B:B,C:C)" }],
  ["FILTER в 2021 пишется с _xlws", '=FILTER(A1:A9,B1:B9>0)', "2021", "en", { ok: true, serialized: "_xlfn._xlws.FILTER(A1:A9,B1:B9>0)" }],
  ["LAMBDA нет в 2021", "=LAMBDA(x,x+1)", "2021", "en", { ok: false }],
  // ----- русский синтаксис -----
  ["ЕСЛИ с точкой с запятой", '=ЕСЛИ(A1>0;"да";"нет")', "2007", "ru", { ok: true, serialized: 'IF(A1>0,"да","нет")' }],
  ["СУММ", "=СУММ(A1:A3)", "2007", "ru", { ok: true, serialized: "SUM(A1:A3)" }],
  ["десятичная запятая в числе", "=ОКРУГЛ(A1*1,2;2)", "2007", "ru", { ok: true, serialized: "ROUND(A1*1.2,2)" }],
  ["ВПР с листом", "=ВПР(A2;Лист1!A:B;2;0)", "2007", "ru", { ok: true, serialized: "VLOOKUP(A2,Лист1!A:B,2,0)" }],
  ["ЕСЛИОШИБКА", "=ЕСЛИОШИБКА(A1/B1;0)", "2007", "ru", { ok: true, serialized: "IFERROR(A1/B1,0)" }],
  ["логические константы по-русски", "=ЕСЛИ(A1>0;ИСТИНА;ЛОЖЬ)", "2007", "ru", { ok: true, serialized: "IF(A1>0,TRUE,FALSE)" }],
  ["ЕСЛИМН (русское имя IFS)", "=ЕСЛИМН(A1>5;1;ИСТИНА;0)", "2019", "ru", { ok: true, serialized: "_xlfn.IFS(A1>5,1,TRUE,0)" }],
  ["СЦЕПИТЬ (русское имя CONCATENATE)", '=СЦЕПИТЬ(A1;" ";B1)', "2007", "ru", { ok: true, serialized: 'CONCATENATE(A1," ",B1)' }],
  ["ПОИСК (SEARCH)", '=ПОИСК("а";A1)', "2007", "ru", { ok: true, serialized: 'SEARCH("а",A1)' }],
  ["НАЙТИ (FIND)", '=НАЙТИ("а";A1)', "2007", "ru", { ok: true, serialized: 'FIND("а",A1)' }],
  ["ПРОПИСН/СТРОЧН/ПРОПНАЧ", "=ПРОПИСН(A1)&СТРОЧН(A1)&ПРОПНАЧ(A1)", "2007", "ru", { ok: true, serialized: "UPPER(A1)&LOWER(A1)&PROPER(A1)" }],
  ["ЕСЛИ с запятой в русском синтаксисе — запятая это десятичный знак, не разделитель", '=ЕСЛИ(A1>0,5;1;2)', "2007", "ru", { ok: true, serialized: "IF(A1>0.5,1,2)" }],
  // ----- запреты и ошибки -----
  ["внешняя книга", "=[Book.xlsx]Sheet1!A1", "2007", "en", { ok: false }],
  ["внешняя книга в кавычках", "='C:\\x\\[a.xlsx]Лист'!A1", "2007", "en", { ok: false, issue: /Внешние ссылки/ }],
  ["сетевая функция WEBSERVICE", '=WEBSERVICE("http://example.com")', "2013", "en", { ok: false, issue: /не проверена|not verified/i }],
  ["HYPERLINK не сертифицируется молча", '=HYPERLINK("http://example.com","x")', "2007", "en", { ok: false, issue: /не проверена|not verified/i }],
  ["CALL (макрофункция)", '=CALL("kernel32","Beep","JJ",1,1)', "2007", "en", { ok: false, issue: /не проверена|not verified/i }],
  ["незакрытая скобка", "=SUM(A1:A3", "2007", "en", { ok: false }],
  ["незакрытая кавычка", '=IF(A1="x,1,2)', "2007", "en", { ok: false, issue: /кавычки|quote/i }],
  ["лишняя закрывающая скобка", "=SUM(A1:A3))", "2007", "en", { ok: false }],
  ["нет знака равенства", "SUM(A1:A3)", "2007", "en", { ok: false }],
  ["точка с запятой в английском синтаксисе", "=SUM(A1;A2)", "2007", "en", { ok: false, issue: /запят|comma/i }],
  ["лишний аргумент IF", "=IF(1,2,3,4)", "2007", "en", { ok: false, issue: /аргумент|Argument/i }],
  ["нет аргументов у ROUND", "=ROUND()", "2007", "en", { ok: false }],
  ["ссылка за пределами листа (столбец)", "=XFE1", "2007", "en", { ok: false, issue: /вне листа|outside/i }],
  ["ссылка за пределами листа (строка)", "=A1048577", "2007", "en", { ok: false, issue: /вне листа|outside/i }],
  ["именованный диапазон требует проверки", "=SUM(Продажи)", "2007", "en", { ok: false, issue: /Именованный диапазон|Named range/i }],
  ["слишком глубокая вложенность", "=" + "(".repeat(70) + "1" + ")".repeat(70), "2007", "en", { ok: false, issue: /вложен|nesting/i }],
  ["длиннее 8192 символов", "=" + "1+".repeat(4200) + "1", "2007", "en", { ok: false }],
  ["управляющий символ", "=SUM(A1)\u0001", "2007", "en", { ok: false }],
  ["массив-константа не поддерживается и не сертифицируется", "=SUM({1,2,3})", "2007", "en", { ok: false }],
  ["формула с вложенной лямбдой не маскируется регистром", "=lambda(x,x)", "2021", "en", { ok: false }],
  ["строчные имена функций приводятся к верхнему регистру", "=sum(A1:A3)", "2007", "en", { ok: true, serialized: "SUM(A1:A3)" }],
  ["пробелы вокруг операторов", "=IF( A1 > 0 , 1 , 2 )", "2007", "en", { ok: true, serialized: "IF(A1>0,1,2)" }],
  ["пустая строка", "=", "2007", "en", { ok: false }],
];

const failed: { name: string; formula: string; version: string; syntax: string; expected: string; got: string }[] = [];
for (const [name, formula, version, syntax, expect] of cases) {
  const r = checkExcelFormula(formula, version, syntax);
  const problems: string[] = [];
  if (r.compatible !== expect.ok) problems.push(`compatible=${r.compatible}, ожидалось ${expect.ok}`);
  if (expect.serialized !== undefined && r.serialized !== expect.serialized) problems.push(`serialized=${JSON.stringify(r.serialized)}, ожидалось ${JSON.stringify(expect.serialized)}`);
  if (expect.issue && !r.issues.some((i: string) => expect.issue!.test(i))) problems.push(`нет замечания по /${expect.issue.source}/; замечания: ${JSON.stringify(r.issues).slice(0, 200)}`);
  if (problems.length) failed.push({ name, formula: formula.slice(0, 70), version, syntax, expected: JSON.stringify(expect), got: problems.join(" | ") + (r.issues.length ? ` || замечания: ${JSON.stringify(r.issues).slice(0, 160)}` : "") });
}
console.log(JSON.stringify({ total: cases.length, passed: cases.length - failed.length, failed }, null, 1));
