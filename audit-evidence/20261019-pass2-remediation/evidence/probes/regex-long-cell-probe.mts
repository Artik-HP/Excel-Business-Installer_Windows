// Проверка условия «регулярное выражение» на длинных ячейках (в Excel ячейка вмещает до 32 767 символов).
// safeTest обрезает значение до MAX_INPUT_LENGTH = 2000 символов, поэтому совпадение за этим пределом не находится и условие
// возвращает «нет» без какого-либо предупреждения. Проба показывает поведение на публичных путях: условие отбора (compileRule),
// формула REGEXMATCH и замена по шаблону.
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { compileRule } = await import(src + "core/table/rules.ts");
const { MAX_INPUT_LENGTH, safeTest, safeReplace, compileSafeRegex } = await import(src + "core/table/safe-regex.ts");
const rule = (pattern: string) => compileRule({ type: "cond", field: "Описание", op: "regex", value: pattern } as never, ["Артикул", "Описание"]);
let diffs = 0;
const show = (label: string, expected: unknown, actual: unknown) => {
  const ok = JSON.stringify(expected) === JSON.stringify(actual);
  if (!ok) diffs++;
  console.log(`${ok ? "PASS" : "DIFF"}  ${label.padEnd(78)} ожидалось ${JSON.stringify(expected)}, получено ${JSON.stringify(actual)}`);
};
console.log(`MAX_INPUT_LENGTH = ${MAX_INPUT_LENGTH}\n`);
const filler = (n: number) => "слово ".repeat(Math.ceil(n / 6)).slice(0, n);
for (const length of [1500, 2000, 2001, 3000, 10000, 32767]) {
  const tail = " гарантия";
  const cell = filler(length - tail.length) + tail; // «гарантия» — в самом конце ячейки
  show(`условие /гарантия$/ на ячейке в ${cell.length} символов (совпадение в конце)`, true, rule("гарантия$")(["A", cell]));
  show(`условие /гарантия/ на ячейке в ${cell.length} символов`, true, rule("гарантия")(["A", cell]));
}
const long = filler(5000) + " гарантия";
show("замена /гарантия/ → «ГАРАНТИЯ» в ячейке 5009 символов (ожидается замена)", true, safeReplace(compileSafeRegex("гарантия", "giu"), long, "ГАРАНТИЯ").includes("ГАРАНТИЯ"));
show("safeTest для значения, где совпадение лежит за пределом", true, safeTest(compileSafeRegex("гарантия$"), long));
console.log(`\nИТОГ: расхождений ${diffs}${diffs ? " — совпадения за пределом 2000 символов не находятся молча" : ""}`);
process.exit(diffs ? 1 : 0);
