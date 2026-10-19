// Проверка всех 52 функций языка формул: выражение → ожидаемый результат (по семантике Excel; ожидания заданы
// заранее, не подгонялись под вывод). «ERR:текст» — ожидается ошибка выражения с этим фрагментом сообщения.
// Запуск: npx tsx audit-evidence/20261016-claude-verify/formula-probe.mts
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { compile, ExprError, functionNames } = await import(src + "core/table/expr.ts");

type Case = [fn: string, expr: string, expected: string, row?: string[], columns?: string[]];
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
const cases: Case[] = [
  // ----- текст -----
  ["UPPER", 'UPPER("чай abc")', "ЧАЙ ABC"],
  ["LOWER", 'LOWER("ЧАЙ Tea")', "чай tea"],
  ["PROPER", 'PROPER("иван петров-сидоров o\'neil")', "Иван Петров-Сидоров O'Neil"],
  ["TRIM", 'TRIM("  a   b  ")', "a b"],
  ["CLEAN", 'CLEAN(CONCAT("a", "b"))', "ab"],
  ["LEN", 'LEN("привет")', "6"],
  ["LEN", 'LEN("")', "0"],
  ["LEFT", 'LEFT("abcdef", 2)', "ab"],
  ["LEFT", 'LEFT("abc")', "a"],
  ["LEFT", 'LEFT("abc", 10)', "abc"],
  ["RIGHT", 'RIGHT("abcdef", 2)', "ef"],
  ["RIGHT", 'RIGHT("abc")', "c"],
  ["RIGHT", 'RIGHT("abc", 0)', ""],
  ["MID", 'MID("abcdef", 2, 3)', "bcd"],
  ["MID", 'MID("abc", 5, 2)', ""],
  ["SUBSTITUTE", 'SUBSTITUTE("a-b-c", "-", "+")', "a+b+c"],
  ["SUBSTITUTE", 'SUBSTITUTE("a-b-c", "-", "+", 2)', "a-b+c"],
  ["SUBSTITUTE", 'SUBSTITUTE("a-b-c", "-", "+", 9)', "a-b-c"],
  ["CONCAT", 'CONCAT("a", 1, "b")', "a1b"],
  ["REPT", 'REPT("ab", 3)', "ababab"],
  ["REPT", 'REPT("a", 0 - 1)', "ERR:повтор"],
  ["PAD", 'PAD("7", 3)', "007"],
  ["PAD", 'PAD("7", 3, "*")', "**7"],
  ["PAD", 'PAD("12345", 3)', "12345"],
  ["DIGITS", 'DIGITS("+38 (050) 123-45-67")', "380501234567"],
  ["NORMALIZE", 'NORMALIZE("ＡＢＣ  １２３")', "ABC 123"],
  ["CONTAINS", 'CONTAINS("Чай Зелёный", "ЗЕЛЁНЫЙ")', "TRUE"],
  ["CONTAINS", 'CONTAINS("abc", "x")', "FALSE"],
  ["STARTSWITH", 'STARTSWITH("Чай", "ча")', "TRUE"],
  ["STARTSWITH", 'STARTSWITH("Чай", "ай")', "FALSE"],
  ["ENDSWITH", 'ENDSWITH("Чай", "АЙ")', "TRUE"],
  ["REGEXMATCH", 'REGEXMATCH("SKU-123", "^SKU-\\d+$")', "TRUE"],
  ["REGEXMATCH", 'REGEXMATCH("sku-x", "^SKU-\\d+$")', "FALSE"],
  ["REGEXEXTRACT", 'REGEXEXTRACT("SKU-123-B", "(\\d+)")', "123"],
  ["REGEXEXTRACT", 'REGEXEXTRACT("abc", "(\\d+)")', ""],
  ["REGEXREPLACE", 'REGEXREPLACE("a1b22", "\\d+", "#")', "a#b#"],
  ["SPLIT", 'SPLIT("a;b;c", ";", 2)', "b"],
  ["SPLIT", 'SPLIT("a;b", ";", 5)', ""],
  ["TEXT", "TEXT(3.14159, 2)", "3.14"],
  ["TEXT", "TEXT(2, 2)", "2.00"],
  ["TEXT", "TEXT(2.5)", "2.5"],
  ["TEXT", "TEXT(1234.5, 0)", "1235"],
  // ----- числа -----
  ["ROUND", "ROUND(2.5)", "3"],
  ["ROUND", "ROUND(0 - 2.5)", "-3"],
  ["ROUND", "ROUND(2.345, 2)", "2.35"],
  ["ROUND", "ROUND(1234, 0 - 2)", "1200"],
  ["ROUND", "ROUND(1250, 0 - 2)", "1300"],
  ["FLOOR", "FLOOR(2.5)", "2"],
  ["FLOOR", "FLOOR(0 - 2.5)", "-3"],
  ["CEIL", "CEIL(2.1)", "3"],
  ["CEIL", "CEIL(0 - 2.1)", "-2"],
  ["INT", "INT(2.9)", "2"],
  ["INT", "INT(0 - 2.5)", "-3"],
  ["ABS", "ABS(0 - 3.5)", "3.5"],
  ["MOD", "MOD(10, 3)", "1"],
  ["MOD", "MOD(0 - 7, 3)", "2"], // Excel/Google Sheets: знак результата = знаку делителя
  ["MOD", "MOD(7, 0 - 3)", "-2"],
  ["MOD", "MOD(5, 0)", "ERR:Деление на ноль"],
  ["POWER", "POWER(2, 10)", "1024"],
  ["POWER", "POWER(2, 0 - 2)", "0.25"],
  ["POWER", "POWER(0, 0)", "1"],
  ["MIN", "MIN(3, 1, 2)", "1"],
  ["MAX", "MAX(3, 1, 2)", "3"],
  ["SUM", "SUM(1, 2, 3.5)", "6.5"],
  ["SUM", "SUM(0.1, 0.2)", "0.3"],
  ["AVG", "AVG(1, 2, 4)", "2.33333333"],
  ["AVG", "AVG(2, 4)", "3"],
  ["NUM", 'NUM("12,5")', "12.5"],
  ["NUM", 'NUM("abc", 0)', "0"],
  ["NUM", 'NUM("abc")', "ERR:"],
  // ----- логика -----
  ["IF", 'IF(1 > 0, "да", "нет")', "да"],
  ["IF", 'IF(1 > 2, "да")', ""],
  ["IFERROR", 'IFERROR(1 / 0, "x")', "x"],
  ["IFERROR", 'IFERROR(5, "x")', "5"],
  ["COALESCE", 'COALESCE("", "  ", "z")', "z"],
  ["COALESCE", 'COALESCE("", "")', ""],
  ["AND", "AND(1 > 0, 2 > 1)", "TRUE"],
  ["AND", "AND(1 > 0, 2 < 1)", "FALSE"],
  ["OR", "OR(1 > 2, 2 > 1)", "TRUE"],
  ["OR", "OR(1 > 2, 2 < 1)", "FALSE"],
  ["NOT", "NOT(1 > 2)", "TRUE"],
  ["ISBLANK", 'ISBLANK("  ")', "TRUE"],
  ["ISBLANK", 'ISBLANK("a")', "FALSE"],
  ["ISNUMBER", 'ISNUMBER("12,5")', "TRUE"],
  ["ISNUMBER", 'ISNUMBER("abc")', "FALSE"],
  // ----- даты -----
  ["TODAY", "TODAY()", today],
  ["DATE", "DATE(2026, 2, 28)", "2026-02-28"],
  ["DATE", "DATE(2024, 2, 29)", "2024-02-29"],
  ["DATE", "DATE(2026, 2, 30)", "ERR:Несуществующая дата"],
  ["DATE", "DATE(2026, 13, 1)", "ERR:"],
  ["PARSEDATE", 'PARSEDATE("28.02.2026")', "2026-02-28"],
  ["PARSEDATE", 'PARSEDATE("2026-02-28")', "2026-02-28"],
  ["PARSEDATE", 'PARSEDATE("не дата")', "ERR:Не дата"],
  ["YEAR", 'YEAR("2026-02-28")', "2026"],
  ["MONTH", 'MONTH("2026-02-28")', "2"],
  ["DAY", 'DAY("2026-02-28")', "28"],
  ["ADDDAYS", 'ADDDAYS("2026-02-28", 1)', "2026-03-01"],
  ["ADDDAYS", 'ADDDAYS("2024-02-28", 1)', "2024-02-29"],
  ["ADDDAYS", 'ADDDAYS("2026-01-01", 0 - 1)', "2025-12-31"],
  ["DATEDIFF", 'DATEDIFF("2026-03-01", "2026-02-01")', "28"],
  ["DATEDIFF", 'DATEDIFF("2026-02-01", "2026-03-01")', "-28"],
  ["FORMATDATE", 'FORMATDATE("2026-02-28", "DD.MM.YYYY")', "28.02.2026"],
  ["FORMATDATE", 'FORMATDATE("2026-02-28", "YYYY/MM/DD")', "2026/02/28"],
  // ----- столбцы и операторы (вместе с функциями) -----
  ["IF", 'IF(NUM([Цена]) > 100, "дорого", "дёшево")', "дорого", ["150"], ["Цена"]],
  ["SUM", "SUM(NUM([A]), NUM([B]))", "3.5", ["1,25", "2,25"], ["A", "B"]],
];

type Row = { fn: string; expr: string; expected: string; actual: string; ok: boolean };
const rows: Row[] = [];
for (const [fn, expr, expected, data = [], columns = []] of cases) {
  let actual: string;
  try {
    actual = compile(expr, columns).evaluateText(data);
  } catch (e) {
    actual = (e instanceof ExprError ? "ERR:" : "CRASH:") + (e as Error).message;
  }
  const ok = expected.startsWith("ERR:") ? actual.startsWith("ERR:") && actual.includes(expected.slice(4)) : actual === expected;
  rows.push({ fn, expr, expected, actual, ok });
}
const covered = new Set(rows.map((r) => r.fn));
const missing = (functionNames as readonly string[]).filter((n) => !covered.has(n));
const failed = rows.filter((r) => !r.ok);
console.log(JSON.stringify({ functionsInRegistry: functionNames.length, functionsCovered: covered.size, missing, cases: rows.length, passed: rows.length - failed.length, failed }, null, 1));
