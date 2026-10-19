import { describe, expect, it } from "vitest";
import { simulate } from "../src/core/trading/planner";
import { tradePredicate } from "../src/core/trading/rules";
import { tradeRecipeSchema, type TradeCell, type TradeTable } from "../src/shared/trading";
import { categories, brands, notes, evalNode, randomTree, rng, type OracleNode } from "./helpers/rule-oracle";

// Перемещение «по условиям»: фильтры источника и назначения с вложенными И/ИЛИ/НЕ.
// Движок правил сверяется с независимым вычислителем, а план — с инвариантами учёта.
const headers = ["SKU", "Store", "Stock", "Sales", "Reserve", "Minimum", "Maximum", "Pack", "Category", "Brand", "Note", "Priority", "Weight"];
const mapping = { sku: "SKU", store: "Store", stock: "Stock", sales: "Sales", reserve: "Reserve", minimum: "Minimum", maximum: "Maximum", pack: "Pack", category: "Category", brand: "Brand", priority: "Priority", weight: "Weight" };
const col = (name: string) => headers.indexOf(name);

function randomTable(r: () => number) {
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)];
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const stores = Array.from({ length: int(2, 6) }, (_, i) => "S" + i);
  const skus = Array.from({ length: int(1, 5) }, (_, i) => "K" + i + (r() < 0.3 ? "-007" : ""));
  const packOf = new Map(skus.map((k) => [k, pick([1, 1, 1, 2, 5, 6, 10])]));
  const rows: TradeCell[][] = [];
  for (const sku of skus)
    for (const store of stores) {
      if (r() < 0.12) continue;
      const stock = int(0, 60);
      rows.push([sku, store, stock, int(0, 40), r() < 0.3 ? int(0, Math.min(6, stock)) : 0, r() < 0.3 ? int(0, 5) : 0, r() < 0.2 ? int(5, 80) : 100000, packOf.get(sku)!, pick([...categories, null]), pick(brands), pick([...notes, null]), int(0, 5), int(1, 5)]);
    }
  const table: TradeTable = { id: "T", file: "f.csv", sheet: "s", headers, rows, rowNumbers: rows.map((_, i) => i + 2), formulaCells: [], warnings: [] };
  return { table, stores };
}

describe("условия отбора торговых таблиц против независимого вычислителя", () => {
  it("совпадают на случайных деревьях И/ИЛИ/НЕ и случайных таблицах", () => {
    const r = rng(20261019);
    let checks = 0;
    for (let it = 0; it < 800; it++) {
      const { table } = randomTable(r);
      const tree = randomTree(r, 0, true);
      const predicate = tradePredicate(tree as never, table);
      table.rows.forEach((row, n) => {
        const expected = evalNode(tree, row as never, headers);
        if (predicate(n) !== expected) throw new Error(`расхождение: ${JSON.stringify(tree)} строка ${JSON.stringify(row)} движок=${predicate(n)} эталон=${expected}`);
        checks++;
      });
    }
    expect(checks).toBeGreaterThan(5000);
  });

  it("артикулы с ведущими нулями различаются: «007» не равно «7», «07», «7.0»", () => {
    const table: TradeTable = {
      id: "T", file: "f.csv", sheet: "s", headers: ["SKU", "Store", "Stock"],
      rows: [["7", "A", 1], ["007", "A", 1], ["07", "A", 1], ["7.0", "A", 1], ["0007", "A", 1]],
      rowNumbers: [2, 3, 4, 5, 6], formulaCells: [], warnings: [],
    };
    const select = (rule: OracleNode) => {
      const p = tradePredicate(rule as never, table);
      return table.rows.map((row, n) => (p(n) ? row[0] : null)).filter(Boolean);
    };
    expect(select({ type: "cond", field: "SKU", op: "eq", value: "007" })).toEqual(["007"]);
    expect(select({ type: "cond", field: "SKU", op: "in", value: "007|0007" })).toEqual(["007", "0007"]);
    expect(select({ type: "cond", field: "SKU", op: "eq", value: "7" })).toEqual(["7", "7.0"]);
    expect(select({ type: "cond", field: "SKU", op: "ne", value: "007" })).toEqual(["7", "07", "7.0", "0007"]);
  });

  it("число с шумом двойной точности равно тому, что видит пользователь", () => {
    const table: TradeTable = {
      id: "T", file: "f.xlsx", sheet: "s", headers: ["SKU", "Store", "Stock"],
      rows: [["A", "S", 15.3 - 3.3 + 1e-15], ["B", "S", 0.1 + 0.2]],
      rowNumbers: [2, 3], formulaCells: [], warnings: [],
    };
    const p = tradePredicate({ type: "cond", field: "Stock", op: "eq", value: "0.3" } as never, table);
    expect([p(0), p(1)]).toEqual([false, true]);
    const q = tradePredicate({ type: "cond", field: "Stock", op: "eq", value: "12" } as never, table);
    expect(q(0)).toBe(true);
  });
});

describe("план перемещений с фильтрами", () => {
  it("перемещает только между строками, прошедшими фильтры, и сохраняет учёт (случайные наборы)", () => {
    const r = rng(7);
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)];
    const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
    let withMoves = 0;
    for (let it = 0; it < 300; it++) {
      const { table, stores } = randomTable(r);
      if (!table.rows.length) continue;
      const rules = Array.from({ length: int(1, 3) }, (_, i) => {
        const withFilter = r() < 0.8;
        return {
          name: "R" + i, priority: int(0, 5), mode: pick(["deficit", "sales", "priority", "percent", "fixed", "equal"] as const),
          sources: r() < 0.3 ? [pick(stores)] : [], targets: r() < 0.3 ? stores.filter(() => r() < 0.6) : [],
          sourceFilter: withFilter && r() < 0.7 ? randomTree(r, 0, true) : undefined,
          targetFilter: withFilter && r() < 0.7 ? randomTree(r, 0, true) : undefined,
          minimum: pick([0, 0, 1, 2]), targetStock: int(0, 30), pack: 1, fixed: int(1, 5), periodDays: 30, coverDays: pick([7, 30]), useDemand: false,
        };
      });
      let recipe;
      try { recipe = tradeRecipeSchema.parse({ version: 1, mapping, rules, blankNumbers: "reject" }); } catch { continue; }
      const snapshot = JSON.stringify(table);
      const result = simulate([table], recipe, 1);
      expect(JSON.stringify(table)).toBe(snapshot); // исходная таблица не изменена
      expect(JSON.stringify(simulate([table], recipe, 1).plan.lines)).toBe(JSON.stringify(result.plan.lines)); // расчёт детерминирован
      const rowOf = (sku: string, store: string) => table.rows.find((x) => x[0] === sku && x[1] === store)!;
      const sent = new Map<TradeCell[], number>(), received = new Map<TradeCell[], number>();
      for (const line of result.plan.lines) {
        const from = rowOf(line.sku, line.from), to = rowOf(line.sku, line.to);
        const rule = recipe.rules.find((x) => x.name === line.rule)!;
        const q = Math.round(line.quantity * 1000);
        sent.set(from, (sent.get(from) ?? 0) + q);
        received.set(to, (received.get(to) ?? 0) + q);
        expect(from).not.toBe(to);
        if (rule.sources.length) expect(rule.sources).toContain(line.from);
        if (rule.targets.length) expect(rule.targets).toContain(line.to);
        if (rule.sourceFilter) expect(evalNode(rule.sourceFilter as OracleNode, from as never, headers)).toBe(true);
        if (rule.targetFilter) expect(evalNode(rule.targetFilter as OracleNode, to as never, headers)).toBe(true);
        const pack = Number(from[col("Pack")]) * 1000;
        expect(q).toBeGreaterThan(0);
        expect(q % pack).toBe(0);
        const reserve = Number(from[col("Reserve")]) * 1000;
        const minimum = Math.max(Number(from[col("Minimum")]) * 1000, Math.round(rule.minimum * 1000));
        expect(line.sourceAfter * 1000).toBeGreaterThanOrEqual(reserve + minimum - 0.5);
      }
      for (const row of sent.keys()) expect(received.has(row)).toBe(false); // отправитель не получает
      const totals = new Map<string, [number, number]>();
      table.rows.forEach((row, n) => {
        const proposed = Math.round(Number(result.proposed[0].rows[n][col("Stock")]) * 1000);
        expect(proposed).toBe(Number(row[col("Stock")]) * 1000 + (received.get(row) ?? 0) - (sent.get(row) ?? 0));
        expect(proposed).toBeGreaterThanOrEqual(0);
        const total = totals.get(String(row[0])) ?? [0, 0];
        total[0] += Number(row[col("Stock")]) * 1000;
        total[1] += proposed;
        totals.set(String(row[0]), total);
        headers.forEach((_, c) => { if (c !== col("Stock")) expect(result.proposed[0].rows[n][c]).toBe(row[c]); });
      });
      for (const [, [before, after]] of totals) expect(after).toBe(before); // по каждому артикулу ничего не пропало и не появилось
      if (result.plan.lines.length) withMoves++;
    }
    expect(withMoves).toBeGreaterThan(50);
  });

  it("строки, не прошедшие ни один фильтр, остаются точно такими же", () => {
    const table: TradeTable = {
      id: "T", file: "f.csv", sheet: "s", headers,
      rows: [
        ["K1", "Склад", 100, 0, 0, 0, 100000, 1, "Чай", "Lipton", "", 1, 1],
        ["K1", "Магазин А", 0, 5, 0, 0, 100000, 1, "Чай", "Lipton", "", 1, 1],
        ["K1", "Магазин Б", 0, 5, 0, 0, 100000, 1, "Кофе", "Jardin", "", 1, 1],
        ["K1", "Магазин В", 0, 5, 0, 0, 100000, 1, "", "Lipton", "", 1, 1],
      ],
      rowNumbers: [2, 3, 4, 5], formulaCells: [], warnings: [],
    };
    const recipe = tradeRecipeSchema.parse({
      version: 1, mapping, blankNumbers: "reject",
      rules: [{
        name: "Только чай со склада", sources: ["Склад"], targetStock: 10,
        sourceFilter: { type: "cond", field: "Category", op: "eq", value: "чай" },
        // получатель: категория заполнена И НЕ кофе
        targetFilter: { type: "group", op: "and", rules: [
          { type: "cond", field: "Category", op: "notEmpty" },
          { type: "group", op: "or", not: true, rules: [{ type: "cond", field: "Category", op: "contains", value: "кофе" }] },
        ] },
      }],
    });
    const result = simulate([table], recipe, 1);
    expect(result.plan.lines.map((l) => [l.to, l.quantity])).toEqual([["Магазин А", 10]]);
    const stock = result.proposed[0].rows.map((r) => r[col("Stock")]);
    expect(stock).toEqual([90, 10, 0, 0]); // «Кофе» и пустая категория не получили ничего
  });
});
