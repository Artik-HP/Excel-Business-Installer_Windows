// Пограничные значения встроенного языка выражений (столбцы «вычислить», фильтры, конструктор переноса):
// результат сравнивается с поведением Excel там, где оно определено однозначно; технических сообщений быть не должно.
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { compile } = await import(src + "core/table/expr.ts");
const { Decimal } = await import(src + "core/table/decimal.ts");

const run = (expr: string, headers: string[] = [], row: string[] = []) => {
  try {
    const v = compile(expr, headers).evaluate(row);
    return v instanceof Decimal ? v.toString() : typeof v === "string" ? JSON.stringify(v) : String(v);
  } catch (e) {
    return "ОШИБКА: " + (e instanceof Error ? e.message : String(e));
  }
};
// [выражение, ожидание как в Excel (или null — только смотрим на результат)]
const cases: [string, string | null][] = [
  ["ROUND(2.5)", "3"],
  ["ROUND(0 - 2.5)", "-3"],
  ["ROUND(1.005, 2)", "1.01"],
  ["ROUND(2.675, 2)", "2.68"],
  ["ROUND(1234.5678, 0 - 2)", "1200"],
  ["ROUND(0.5)", "1"],
  ["ROUND(0 - 0.5)", "-1"],
  ["INT(0 - 2.5)", "-3"],
  ["INT(2.9)", "2"],
  ["FLOOR(0 - 1.1)", "-2"],
  ["CEIL(0 - 1.9)", "-1"],
  ["ABS(0 - 3)", "3"],
  ["MOD(10, 3)", "1"],
  ["MOD(0 - 7, 3)", "2"],
  ["MOD(5, 0)", null],
  ["POWER(2, 10)", "1024"],
  ["POWER(2, 0 - 1)", "0.5"],
  ["POWER(0, 0)", null],
  ["POWER(10, 30)", null],
  ["1 / 3", null],
  ["10 / 4", "2.5"],
  ["1 / 0", null],
  ["0.1 + 0.2", "0.3"],
  ["0.1 * 3", "0.3"],
  ["100 * 1.1", "110"],
  ["1e3", null],
  ["2 + 3 * 4", "14"],
  ["(2 + 3) * 4", "20"],
  ["2 * 3 % 4", null],
  ["0 - 5 % 3", null],
  ["LEFT(\"привет\", 3)", "\"при\""],
  ["LEFT(\"abc\", 0)", "\"\""],
  ["LEFT(\"abc\", 10)", "\"abc\""],
  ["RIGHT(\"abc\", 2)", "\"bc\""],
  ["MID(\"abcdef\", 2, 3)", "\"bcd\""],
  ["MID(\"abcdef\", 0, 3)", null],
  ["MID(\"abcdef\", 10, 3)", "\"\""],
  ["LEN(\"\")", "0"],
  ["LEN(\"😀\")", null],
  ["UPPER(\"straße\")", null],
  ["PROPER(\"hello wORLD o'neil\")", null],
  ["TRIM(\"  a   b  \")", "\"a b\""],
  ["SUBSTITUTE(\"aaa\", \"a\", \"b\", 2)", "\"aba\""],
  ["SUBSTITUTE(\"abc\", \"\", \"x\")", null],
  ["REPT(\"ab\", 3)", "\"ababab\""],
  ["REPT(\"ab\", 0 - 1)", null],
  ["REPT(\"ab\", 100000000)", null],
  ["SUM(1, 2, 3)", "6"],
  ["SUM(\"1\", \"2\")", null],
  ["SUM(\"\")", null],
  ["AVG(1, 2, 4)", null],
  ["MIN(3, 1, 2)", "1"],
  ["MAX(3, 1, 2)", "3"],
  ["MIN(\"a\")", null],
  ["NUM(\"12,5\")", null],
  ["NUM(\"1 234,56\")", null],
  ["NUM(\"abc\", 0)", "0"],
  ["NUM(\"abc\")", null],
  ["IF(1 > 2, \"a\", \"b\")", "\"b\""],
  ["IF(\"\", 1, 2)", null],
  ["IFERROR(1 / 0, 0)", "0"],
  ["COALESCE(\"\", \"x\")", null],
  ["AND(1 = 1, 2 = 2)", "true"],
  ["OR(1 = 2, 2 = 2)", "true"],
  ["NOT(1 = 1)", "false"],
  ["\"10\" = 10", null],
  ["\"abc\" < \"abd\"", "true"],
  ["\"a\" + 1", null],
  ["\"a\" & 1", null],
  ["DATE(2026, 2, 30)", null],
  ["DATE(2026, 13, 1)", null],
  ["YEAR(\"2026-10-18\")", "2026"],
  ["MONTH(\"18.10.2026\")", null],
  ["DAY(\"2026-02-29\")", null],
  ["ADDDAYS(\"2026-02-27\", 3)", "\"2026-03-02\""],
  ["DATEDIFF(\"2026-01-01\", \"2026-03-01\")", null],
  ["FORMATDATE(\"2026-10-18\", \"dd.MM.yyyy\")", "\"18.10.2026\""],
  ["PAD(\"7\", 3, \"0\")", "\"007\""],
  ["DIGITS(\"+38 (050) 111-22-33\")", "\"380501112233\""],
  ["REGEXMATCH(\"abc123\", \"[0-9]+\")", "true"],
  ["REGEXMATCH(\"abc\", \"(\")", null],
  ["REGEXREPLACE(\"a1b22\", \"[0-9]+\", \"#\")", "\"a#b#\""],
  ["REGEXMATCH(\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!\", \"(a+)+$\")", null],
  ["SPLIT(\"a,b,c\", \",\", 2)", null],
  ["NOSUCH(1)", null],
  ["1 +", null],
  ["[Нет такого]", null],
  ["((((((((((1))))))))))", "1"],
  ["", null],
];
let bad = 0;
const technical = /undefined|NaN|\[object|TypeError|RangeError|Cannot|stack|at .*:\d+/i;
for (const [expr, want] of cases) {
  const started = Date.now();
  const got = run(expr);
  const ms = Date.now() - started;
  const mismatch = want !== null && got !== want;
  const tech = technical.test(got);
  const slow = ms > 500;
  if (mismatch || tech || slow) bad++;
  console.log(`${mismatch ? "ОТЛИЧАЕТСЯ" : tech ? "ТЕХНИЧЕСКОЕ" : slow ? "МЕДЛЕННО " : "         "} ${expr.padEnd(52)} → ${got}${want !== null && got !== want ? "   (Excel: " + want + ")" : ""}${slow ? ` [${ms} мс]` : ""}`);
}
console.log(bad ? `\nзамечаний: ${bad}` : "\nзамечаний нет");
