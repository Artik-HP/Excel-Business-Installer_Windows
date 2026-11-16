// Сколько вложенных вызовов и скобок допускает язык выражений (в Excel — 64 уровня вложенности функций).
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { compile } = await import(src + "core/table/expr.ts");
const ok = (expr: string, headers: string[] = ["A"]) => {
  try {
    compile(expr, headers);
    return true;
  } catch (e) {
    return (e as Error).message;
  }
};
// лестница вложенных IF: IF(A=1,"a1",IF(A=2,"a2",...,"z"))
const ladder = (n: number) => {
  let s = '"last"';
  for (let i = n; i >= 1; i--) s = `IF([A] = ${i}, "v${i}", ${s})`;
  return s;
};
const parens = (n: number) => "(".repeat(n) + "1" + ")".repeat(n);
const nested = (fn: string, n: number) => {
  let s = "1";
  for (let i = 0; i < n; i++) s = `${fn}(${s})`;
  return s;
};
const report = (label: string, make: (n: number) => string) => {
  let best = 0;
  for (let n = 1; n <= 80; n++) if (ok(make(n)) === true) best = n;
  console.log(`${label}: максимум уровней, которые принимаются — ${best}; на ${best + 1} → ${ok(make(best + 1))}`);
  return best;
};
const ifs = report("вложенные IF", ladder);
report("вложенные скобки", parens);
report("вложенные ABS", (n) => nested("ABS", n));
const chain = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1)).join(" + ");
let longest = 0;
for (const n of [10, 50, 100, 500, 2000]) if (ok(chain(n)) === true) longest = n;
console.log("длинная сумма a + b + c …: принимается до", longest, "слагаемых; на 5000 →", ok(chain(5000)));
const andChain = (n: number) => Array.from({ length: n }, (_, i) => `[A] <> ${i}`).join(" AND ");
console.log("цепочка AND из 200 условий:", ok(andChain(200)));
process.exit(ifs >= 7 ? 0 : 1);
