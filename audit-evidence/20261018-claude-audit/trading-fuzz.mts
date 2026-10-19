// Инвариантный фаззинг планировщика торговых таблиц (simulate): случайные таблицы и правила, независимые проверки результата.
// Ожидаемое поведение — по docs/TRADING.md: сумма по артикулу сохраняется, упаковка соблюдается, у источника остаётся резерв + минимум,
// у получателя не превышается максимум, полученное не отправляется повторно, расчёт детерминирован, вход не изменяется.
// Запуск: npx tsx audit-evidence/20261018-claude-audit/trading-fuzz.mts [число_итераций]
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { simulate } = await import(src + "core/trading/planner.ts");
const { tradeRecipeSchema } = await import(src + "shared/trading.ts");

const iterations = Number(process.argv[2] ?? 3000);
function rng(seed: number) { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32; }
const r = rng(20261018);
const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)];
const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

const headers = ["SKU", "Store", "Stock", "Sales", "Reserve", "Minimum", "Maximum", "Pack", "Priority", "Weight"];
const mapping = { sku: "SKU", store: "Store", stock: "Stock", sales: "Sales", reserve: "Reserve", minimum: "Minimum", maximum: "Maximum", pack: "Pack", priority: "Priority", weight: "Weight" };
const modes = ["deficit", "sales", "priority", "percent", "fixed", "equal"] as const;

type Problem = { iteration: number; check: string; detail: string };
const problems: Problem[] = [];
const stats = { runs: 0, withMoves: 0, moves: 0, domainErrors: 0, byError: {} as Record<string, number> };

for (let it = 0; it < iterations; it++) {
  const stores = Array.from({ length: int(2, 7) }, (_, i) => "S" + i);
  const skus = Array.from({ length: int(1, 6) }, (_, i) => "K" + i + (r() < 0.3 ? "-007" : ""));
  const packBySku = new Map(skus.map((k) => [k, pick([1, 1, 1, 2, 5, 6, 10])]));
  const rows: (string | number | null)[][] = [];
  for (const sku of skus)
    for (const store of stores) {
      if (r() < 0.15) continue; // не у всех магазинов есть артикул
      const pack = packBySku.get(sku)!;
      const stock = int(0, 60);
      rows.push([sku, store, stock, int(0, 40), r() < 0.3 ? int(0, Math.min(6, stock)) : 0, r() < 0.3 ? int(0, 5) : 0, r() < 0.2 ? int(5, 80) : 100000, pack, int(0, 5), int(1, 5)]);
    }
  if (!rows.length) continue;
  const table = { id: "T", file: "f.csv", sheet: "s", headers, rows: rows as never, rowNumbers: rows.map((_, i) => i + 2), formulaCells: [], warnings: [] };
  const snapshot = JSON.stringify(table);
  const ruleCount = int(1, 3);
  const rules = Array.from({ length: ruleCount }, (_, i) => {
    const mode = pick(modes);
    return {
      name: "R" + i, priority: int(0, 5), mode,
      sources: r() < 0.5 ? [pick(stores)] : [],
      targets: r() < 0.5 ? stores.filter(() => r() < 0.6) : [],
      minimum: pick([0, 0, 1, 2]), targetStock: int(0, 30), pack: 1, fixed: int(1, 5), periodDays: 30, coverDays: pick([7, 30]),
      useDemand: false,
    };
  });
  let recipe;
  try { recipe = tradeRecipeSchema.parse({ version: 1, mapping, rules, blankNumbers: "reject" }); } catch { continue; }
  stats.runs++;
  let result;
  try {
    result = simulate([table], recipe, 1);
  } catch (e) {
    const message = String((e as Error).message);
    // ожидаемые отказы предметной области: понятные русские сообщения; всё остальное — дефект
    if (/[А-Яа-я]/.test(message) && !/Нарушен баланс|Нарушен доступный остаток/.test(message)) {
      stats.domainErrors++;
      stats.byError[message.slice(0, 60)] = (stats.byError[message.slice(0, 60)] ?? 0) + 1;
      continue;
    }
    problems.push({ iteration: it, check: "внутренняя ошибка или нарушение собственного инварианта", detail: message });
    continue;
  }
  const { plan, proposed } = result;
  const issue = (check: string, detail: string) => problems.push({ iteration: it, check, detail });
  if (JSON.stringify(table) !== snapshot) issue("вход изменён", "исходная таблица мутирована расчётом");
  // детерминированность
  const again = simulate([table], recipe, 1);
  if (JSON.stringify(again.plan.lines) !== JSON.stringify(plan.lines)) issue("недетерминированность", "два расчёта дали разные маршруты");
  // сумма по артикулу
  const sums = (rowsOf: (string | number | null)[][]) => { const m = new Map<string, number>(); for (const row of rowsOf) m.set(String(row[0]), (m.get(String(row[0])) ?? 0) + Math.round(Number(row[2]) * 1000)); return m; };
  const before = sums(table.rows as never), after = sums(proposed[0].rows as never);
  for (const [sku, v] of before) if (after.get(sku) !== v) issue("сумма по артикулу изменилась", `${sku}: ${v / 1000} → ${(after.get(sku) ?? 0) / 1000}`);
  if (Math.round(plan.before * 1000) !== Math.round(plan.after * 1000)) issue("баланс плана", `${plan.before} ≠ ${plan.after}`);
  // изменены только остатки
  proposed[0].rows.forEach((row: (string | number | null)[], n: number) => row.forEach((v, c) => { if (c !== 2 && v !== (table.rows as never as (string | number | null)[][])[n][c]) issue("изменён не остаток", `строка ${n} столбец ${c}`); }));
  // свойства маршрутов
  const sentBy = new Map<string, number>(), receivedBy = new Map<string, number>();
  for (const line of plan.lines) {
    stats.moves++;
    const packUnits = packBySku.get(line.sku)!;
    if (!(line.quantity > 0)) issue("нулевое или отрицательное количество", JSON.stringify(line));
    if (line.from === line.to) issue("маршрут в тот же магазин", JSON.stringify(line));
    if (Math.round(line.quantity * 1000) % Math.round(packUnits * 1000) !== 0) issue("не кратно упаковке", `${line.sku}: ${line.quantity} при упаковке ${packUnits}`);
    sentBy.set(line.sku + "|" + line.from, (sentBy.get(line.sku + "|" + line.from) ?? 0) + 1);
    receivedBy.set(line.sku + "|" + line.to, (receivedBy.get(line.sku + "|" + line.to) ?? 0) + 1);
  }
  for (const key of sentBy.keys()) if (receivedBy.has(key)) issue("магазин и отправляет, и получает один артикул", key);
  // остаток источника и потолок получателя
  proposed[0].rows.forEach((row: (string | number | null)[], n: number) => {
    const orig = (table.rows as never as (string | number | null)[][])[n];
    const [sku, store, stock0] = [String(orig[0]), String(orig[1]), Number(orig[2])];
    const stock1 = Number(row[2]);
    if (stock1 < 0) issue("отрицательный остаток после плана", `${sku}/${store}: ${stock1}`);
    if (stock1 < stock0 && stock1 < Number(orig[4]) + Number(orig[5])) issue("источник ушёл ниже резерва + минимума", `${sku}/${store}: стало ${stock1}, резерв ${orig[4]} + минимум ${orig[5]}`);
    if (stock1 > stock0 && Number(orig[6]) !== 100000 && stock1 > Number(orig[6])) issue("получатель выше максимума", `${sku}/${store}: стало ${stock1}, максимум ${orig[6]}`);
  });
  if (plan.lines.length) stats.withMoves++;
}
console.log(JSON.stringify({ iterations, ...stats, problemCount: problems.length, problems: problems.slice(0, 15) }, null, 1));
