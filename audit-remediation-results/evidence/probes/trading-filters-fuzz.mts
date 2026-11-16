// Дифференциальный фаззинг условий отбора и планировщика торговых таблиц.
// 1) Случайные деревья И/ИЛИ/НЕ над текстовыми и числовыми условиями сверяются с независимым вычислителем,
//    написанным по документации (docs/TRADING.md), а не по коду движка.
// 2) Планировщик (simulate) с этими фильтрами проверяется по инвариантам: сумма по артикулу сохраняется,
//    остатки не отрицательные, кратность упаковки, отправители проходят фильтр источника, получатели — фильтр
//    назначения, резерв и минимум источника, максимум получателя, строка не бывает и отправителем и получателем,
//    вход не изменён, расчёт детерминирован.
// Запуск: npx tsx audit-remediation-results/evidence/probes/trading-filters-fuzz.mts [итераций] [seed]
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { simulate } = await import(src + "core/trading/planner.ts");
const { tradePredicate } = await import(src + "core/trading/rules.ts");
const { tradeRecipeSchema } = await import(src + "shared/trading.ts");

const iterations = Number(process.argv[2] ?? 3000);
const seed = Number(process.argv[3] ?? 20261019);
function rng(s0: number) {
  let s = s0 >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}
const r = rng(seed);
const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)];
const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

type Cell = string | number | null;
const headers = ["SKU", "Store", "Stock", "Sales", "Reserve", "Minimum", "Maximum", "Pack", "Category", "Brand", "Note", "Priority", "Weight"];
const mapping = { sku: "SKU", store: "Store", stock: "Stock", sales: "Sales", reserve: "Reserve", minimum: "Minimum", maximum: "Maximum", pack: "Pack", category: "Category", brand: "Brand", priority: "Priority", weight: "Weight" };
const col = (n: string) => headers.indexOf(n);

// ---------- независимый вычислитель условий (по документации) ----------
const norm = (s: unknown) => String(s ?? "").normalize("NFKC").toLowerCase().replaceAll("ё", "е").replace(/\s+/g, " ").trim();
const plainNumber = (s: string) => /^[+-]?(0|[1-9]\d*)([.,]\d+)?$/.test(s.replace(/\s/g, ""));
const asNumber = (s: string) => Number(s.replace(/\s/g, "").replace(",", "."));
// равенство: числа без ведущих нулей — по значению, всё остальное — как текст без регистра
function same(cell: unknown, constant: string): boolean {
  const a = String(cell ?? "").trim();
  const b = constant.trim();
  if (plainNumber(a) && plainNumber(b)) return asNumber(a) === asNumber(b);
  return norm(a) === norm(b);
}
type Node =
  | { type: "cond"; field: string; op: string; value?: string; value2?: string; not?: boolean }
  | { type: "group"; op: "and" | "or"; not?: boolean; rules: Node[] };
function evalNode(node: Node, row: Cell[]): boolean {
  if (node.type === "group") {
    const parts = node.rules.map((n) => evalNode(n, row));
    const v = node.rules.length === 0 ? true : node.op === "and" ? parts.every(Boolean) : parts.some(Boolean);
    return node.not ? !v : v;
  }
  const cell = row[col(node.field)];
  const text = String(cell ?? "");
  const words = (node.value ?? "").split(/[|;\n]/).map((w) => w.trim()).filter(Boolean);
  let v = false;
  switch (node.op) {
    case "eq": v = same(cell, node.value ?? ""); break;
    case "ne": v = !same(cell, node.value ?? ""); break;
    case "in": v = words.some((w) => same(cell, w)); break;
    case "notIn": v = !words.some((w) => same(cell, w)); break;
    case "contains": v = words.some((w) => norm(text).includes(norm(w))); break;
    case "startsWith": v = words.some((w) => norm(text).startsWith(norm(w))); break;
    case "empty": v = text.trim() === ""; break;
    case "notEmpty": v = text.trim() !== ""; break;
    case "gt": case "gte": case "lt": case "lte": {
      if (!plainNumber(text.trim()) || !plainNumber(node.value ?? "")) { v = false; break; }
      const a = asNumber(text), b = asNumber(node.value!);
      v = node.op === "gt" ? a > b : node.op === "gte" ? a >= b : node.op === "lt" ? a < b : a <= b;
      break;
    }
    case "between": {
      if (!plainNumber(text.trim()) || !plainNumber(node.value ?? "") || !plainNumber(node.value2 ?? "")) { v = false; break; }
      const a = asNumber(text);
      v = a >= asNumber(node.value!) && a <= asNumber(node.value2!);
      break;
    }
    default: throw new Error("op " + node.op);
  }
  return node.not ? !v : v;
}

// ---------- генераторы ----------
const categories = ["Чай", "чай", "Кофе", "Сок", "Чай чёрный", "Чай зелёный", "", "  ", "Сладости"];
const brands = ["Lipton", "lipton", "Jardin", "A-1", "007", "7", "07", "", "Ahmad"];
const notes = ["", " ", "акция", "Акция!", "новинка", "ё", "е"];
function cond(): Node {
  const k = int(0, 5);
  if (k === 0) return { type: "cond", field: "Category", op: pick(["eq", "ne", "contains", "startsWith"]), value: pick(["чай", "Кофе", "Чай чёрный", "чай|сок", "сладости"]), not: r() < 0.15 };
  if (k === 1) return { type: "cond", field: "Category", op: pick(["empty", "notEmpty"]), not: r() < 0.15 };
  if (k === 2) return { type: "cond", field: "Brand", op: pick(["eq", "ne", "in", "notIn"]), value: pick(["lipton", "007", "7", "007|jardin", "A-1", "07|7"]), not: r() < 0.15 };
  if (k === 3) return { type: "cond", field: pick(["Stock", "Sales", "Reserve"]), op: pick(["gt", "gte", "lt", "lte", "eq", "ne"]), value: String(int(0, 40)), not: r() < 0.15 };
  if (k === 4) return { type: "cond", field: pick(["Stock", "Sales"]), op: "between", value: String(int(0, 15)), value2: String(int(10, 45)), not: r() < 0.15 };
  return { type: "cond", field: "Note", op: pick(["empty", "notEmpty", "contains"]), value: pick(["акция", "ё"]), not: r() < 0.15 };
}
function tree(depth = 0): Node {
  if (depth >= 2 || r() < 0.35) return cond();
  return { type: "group", op: pick(["and", "or"] as const), not: r() < 0.2, rules: Array.from({ length: int(0, 3) }, () => tree(depth + 1)) };
}

type Problem = { it: number; check: string; detail: string };
const problems: Problem[] = [];
const stats = { runs: 0, withMoves: 0, moves: 0, domainErrors: 0, predicateChecks: 0, predicateMismatches: 0, filteredRuns: 0 };
const add = (it: number, check: string, detail: string) => { if (problems.length < 25) problems.push({ it, check, detail }); };

for (let it = 0; it < iterations; it++) {
  const stores = Array.from({ length: int(2, 6) }, (_, i) => "S" + i);
  const skus = Array.from({ length: int(1, 5) }, (_, i) => "K" + i + (r() < 0.3 ? "-007" : ""));
  const packOf = new Map(skus.map((k) => [k, pick([1, 1, 1, 2, 5, 6, 10])]));
  const rows: Cell[][] = [];
  for (const sku of skus)
    for (const store of stores) {
      if (r() < 0.12) continue;
      const stock = int(0, 60);
      rows.push([sku, store, stock, int(0, 40), r() < 0.3 ? int(0, Math.min(6, stock)) : 0, r() < 0.3 ? int(0, 5) : 0, r() < 0.2 ? int(5, 80) : 100000, packOf.get(sku)!, pick(categories), pick(brands), pick(notes), int(0, 5), int(1, 5)]);
    }
  if (!rows.length) continue;
  const table = { id: "T", file: "f.csv", sheet: "s", headers, rows: rows as never, rowNumbers: rows.map((_, i) => i + 2), formulaCells: [], warnings: [] };
  const snapshot = JSON.stringify(table);
  const rules = Array.from({ length: int(1, 3) }, (_, i) => {
    const withFilter = r() < 0.8;
    return {
      name: "R" + i, priority: int(0, 5), mode: pick(["deficit", "sales", "priority", "percent", "fixed", "equal"] as const),
      sources: r() < 0.3 ? [pick(stores)] : [], targets: r() < 0.3 ? stores.filter(() => r() < 0.6) : [],
      sourceFilter: withFilter && r() < 0.7 ? tree() : undefined, targetFilter: withFilter && r() < 0.7 ? tree() : undefined,
      minimum: pick([0, 0, 1, 2]), targetStock: int(0, 30), pack: 1, fixed: int(1, 5), periodDays: 30, coverDays: pick([7, 30]), useDemand: false,
    };
  });
  let recipe;
  try { recipe = tradeRecipeSchema.parse({ version: 1, mapping, rules, blankNumbers: "reject" }); } catch { continue; }
  stats.runs++;

  // 1) условия: движок против независимого вычислителя
  for (const rule of recipe.rules) {
    for (const f of [rule.sourceFilter, rule.targetFilter]) {
      if (!f) continue;
      stats.filteredRuns++;
      let pred;
      try { pred = tradePredicate(f, table as never); } catch (e) { add(it, "compileRule", String((e as Error).message)); continue; }
      rows.forEach((row, n) => {
        stats.predicateChecks++;
        const expected = evalNode(f as Node, row);
        if (pred(n) !== expected) { stats.predicateMismatches++; add(it, "predicate", `${JSON.stringify(f)} строка ${JSON.stringify(row)} движок=${pred(n)} эталон=${expected}`); }
      });
    }
  }

  // 2) планировщик
  let result;
  try { result = simulate([table as never], recipe, 1); } catch (e) {
    const message = String((e as Error).message);
    if (/[А-Яа-я]/.test(message) && !/Нарушен баланс|Нарушен доступный остаток/.test(message)) {
      stats.domainErrors++;
      const key = message.replace(/«[^»]*»/g, "«…»").replace(/\d+/g, "N").slice(0, 70);
      (stats as Record<string, unknown>).errorKinds = (stats as Record<string, Record<string, number>>).errorKinds ?? {};
      const kinds = (stats as Record<string, Record<string, number>>).errorKinds;
      kinds[key] = (kinds[key] ?? 0) + 1;
      continue;
    }
    add(it, "exception", message); continue;
  }
  if (JSON.stringify(table) !== snapshot) add(it, "input mutated", "входная таблица изменена");
  const again = simulate([table as never], recipe, 1);
  if (JSON.stringify(again.plan.lines) !== JSON.stringify(result.plan.lines)) add(it, "determinism", "два расчёта дали разные маршруты");
  const lines = result.plan.lines;
  if (lines.length) { stats.withMoves++; stats.moves += lines.length; }
  const rowOf = (sku: string, store: string) => rows.find((x) => x[0] === sku && x[1] === store)!;
  const sent = new Map<Cell[], number>(), received = new Map<Cell[], number>();
  const ruleByName = new Map(recipe.rules.map((x) => [x.name, x]));
  for (const l of lines) {
    const from = rowOf(l.sku, l.from), to = rowOf(l.sku, l.to);
    const rule = ruleByName.get(l.rule)!;
    const q = Math.round(l.quantity * 1000);
    sent.set(from, (sent.get(from) ?? 0) + q);
    received.set(to, (received.get(to) ?? 0) + q);
    if (from === to) add(it, "self", JSON.stringify(l));
    if (rule.sources.length && !rule.sources.includes(l.from)) add(it, "sources-list", JSON.stringify(l));
    if (rule.targets.length && !rule.targets.includes(l.to)) add(it, "targets-list", JSON.stringify(l));
    if (rule.sourceFilter && !evalNode(rule.sourceFilter as Node, from)) add(it, "source-filter", `${JSON.stringify(l)} фильтр ${JSON.stringify(rule.sourceFilter)}`);
    if (rule.targetFilter && !evalNode(rule.targetFilter as Node, to)) add(it, "target-filter", `${JSON.stringify(l)} фильтр ${JSON.stringify(rule.targetFilter)}`);
    const pack = Number(from[7]) * 1000;
    if (q <= 0 || q % pack !== 0) add(it, "pack", `${JSON.stringify(l)} упаковка ${pack / 1000}`);
    const stockFrom = Number(from[2]) * 1000, reserve = Number(from[4]) * 1000, minimum = Math.max(Number(from[5]) * 1000, Math.round(rule.minimum * 1000));
    if (l.sourceAfter * 1000 < reserve + minimum - 0.5) add(it, "reserve+minimum", `${JSON.stringify(l)} резерв ${reserve / 1000} минимум ${minimum / 1000}`);
    if (l.sourceAfter < 0 || l.targetAfter < l.targetBefore) add(it, "sign", JSON.stringify(l));
    void stockFrom;
  }
  for (const row of sent.keys()) if (received.has(row)) add(it, "sender-and-receiver", JSON.stringify(row));
  // итог: сумма по артикулу и итоговые остатки
  const proposed = result.proposed[0].rows;
  const totals = new Map<string, [number, number]>();
  rows.forEach((row, n) => {
    const expected = Number(row[2]) * 1000 + (received.get(row) ?? 0) - (sent.get(row) ?? 0);
    const got = Math.round(Number(proposed[n][2]) * 1000);
    if (got !== expected) add(it, "proposed-stock", `строка ${JSON.stringify(row)} ожидалось ${expected / 1000} получено ${got / 1000}`);
    if (got < 0) add(it, "negative", JSON.stringify(row));
    const rowMax = Number(row[6]) * 1000;
    if ((received.get(row) ?? 0) > 0 && got > Math.max(rowMax, Number(row[2]) * 1000)) add(it, "maximum", `строка ${JSON.stringify(row)} итог ${got / 1000} максимум ${rowMax / 1000}`);
    const t = totals.get(String(row[0])) ?? [0, 0];
    t[0] += Number(row[2]) * 1000; t[1] += got; totals.set(String(row[0]), t);
    for (let c = 0; c < headers.length; c++) if (c !== 2 && proposed[n][c] !== row[c]) add(it, "other-column-changed", `${headers[c]} в ${JSON.stringify(row)}`);
  });
  for (const [sku, [a, b]] of totals) if (a !== b) add(it, "conservation", `${sku}: ${a / 1000} -> ${b / 1000}`);
}

console.log(JSON.stringify({ seed, iterations, ...stats, problems: problems.length }, null, 2));
for (const p of problems) console.log("ПРОБЛЕМА", p.it, p.check, p.detail.slice(0, 400));
process.exit(problems.length ? 1 : 0);
