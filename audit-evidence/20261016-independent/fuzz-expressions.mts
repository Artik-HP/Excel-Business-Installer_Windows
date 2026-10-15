// Аудит: случайные выражения (из знакомых функций, операторов, столбцов, мусора) компилируются и вычисляются.
// Допустимо: успех или ExprError. Недопустимо: TypeError/RangeError/зависание дольше 1 с на выражение.
const root = "file:///D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/src/core/table/";
const { compile, ExprError, functionNames } = await import(root + "expr.ts");
function rng(seed: number) { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32; }
const r = rng(42);
const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
const columns = ["Артикул", "Название", "Цена", "Кол-во", "Дата"];
const rows = [
  ["007", "  чай  зелёный ", "99,99", "5", "14.10.2026"],
  ["", "", "", "", ""],
  ["x", "💥".repeat(50), "-1e999", "NaN", "31.02.2026"],
  ["A".repeat(500), "Текст", "9".repeat(40), "0", "0000-00-00"],
];
const atoms = () => pick([
  () => String(Math.floor(r() * 1000)), () => (r() * 100).toFixed(2), () => '"' + pick(["", "abc", "Тест", "a|b", "%", "\\d+", "x".repeat(30)]) + '"',
  () => "[" + pick(columns) + "]", () => "[нет такого]", () => pick(["TRUE", "FALSE", "NULL", "true"]), () => "9".repeat(1 + Math.floor(r() * 60)),
  () => pick(["", "(", ")", ",", "+", "-", "*", "/", "%", "^", "&", "=", "<>", "<=", ">=", "&&", "||", "!", "?", ":", ";", "\\"]),
])();
function expr(depth = 0): string {
  const roll = r();
  if (depth > 3 || roll < 0.25) return atoms();
  if (roll < 0.6) {
    const fn = pick(functionNames as string[]);
    const n = Math.floor(r() * 4);
    return `${fn}(${Array.from({ length: n }, () => expr(depth + 1)).join(", ")})`;
  }
  if (roll < 0.9) return `${expr(depth + 1)} ${pick(["+", "-", "*", "/", "%", "&", "=", "<>", "<", ">", "<=", ">=", "AND", "OR"])} ${expr(depth + 1)}`;
  return "(" + expr(depth + 1) + ")";
}
const bad: { source: string; error: string; ms?: number }[] = [];
const stats = { total: 0, compiled: 0, evaluated: 0, controlled: 0 };
const started = Date.now();
for (let i = 0; i < 40000; i++) {
  const source = i % 10 === 0 ? Array.from({ length: 1 + Math.floor(r() * 8) }, atoms).join(pick([" ", "", ","])) : expr();
  stats.total++;
  const t = Date.now();
  try {
    const c = compile(source, columns);
    stats.compiled++;
    for (const row of rows) c.evaluateText(row);
    stats.evaluated++;
  } catch (e) {
    if (e instanceof ExprError) stats.controlled++;
    else bad.push({ source: source.slice(0, 160), error: `${(e as Error)?.name}: ${String((e as Error)?.message).slice(0, 140)}` });
  }
  const ms = Date.now() - t;
  if (ms > 1000) bad.push({ source: source.slice(0, 160), error: "slow", ms });
}
const groups = new Map<string, { n: number; source: string }>();
for (const b of bad) { const k = b.error.replace(/\d+/g, "N").slice(0, 100); const g = groups.get(k) ?? { n: 0, source: b.source }; g.n++; groups.set(k, g); }
console.log(JSON.stringify({ seconds: Math.round((Date.now() - started) / 1000), ...stats, problems: [...groups.entries()].map(([k, v]) => ({ k, n: v.n, example: v.source })) }, null, 1));
