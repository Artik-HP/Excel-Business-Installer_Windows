import { describe, expect, it } from "vitest";
import { planSmartMove } from "../src/core/smart-move/engine";
import {
  smartMoveSpecSchema,
  type SmartMoveSpecInput,
} from "../src/shared/smart-move";
import type { RuleNode } from "../src/shared/rules";
import { columns, dataset, prng, row, stores, u } from "./helpers/smart-move";

const M = (n: number) => "Магазин " + n;
const five = stores(M(1), M(2), M(3), M(4), M(5));
const cond = (
  field: string,
  op: Extract<RuleNode, { type: "cond" }>["op"],
  value?: string,
  extra: Partial<Extract<RuleNode, { type: "cond" }>> = {},
): RuleNode => ({ type: "cond", field, op, ...(value === undefined ? {} : { value }), ...extra });
const and = (...rules: RuleNode[]): RuleNode => ({ type: "group", op: "and", rules });
const or = (...rules: RuleNode[]): RuleNode => ({ type: "group", op: "or", rules });
const not = (rule: RuleNode): RuleNode => ({ type: "group", op: "and", not: true, rules: [rule] });
const only = (...s: string[]) => ({ mode: "only" as const, stores: s });
const run = (rows: ReturnType<typeof row>[], spec: SmartMoveSpecInput, list = five) =>
  planSmartMove(dataset(rows, list), spec);
const byTarget = (plan: ReturnType<typeof run>) =>
  Object.fromEntries(
    [...new Set(plan.lines.map((l) => l.toName))].map((t) => [
      t,
      plan.lines.filter((l) => l.toName === t).reduce((n, l) => n + l.qty / 1000, 0),
    ]),
  );
/** Артикул A: источники 1 и 3 без прихода, у 4 приход есть; получатели 2, 4, 5 с разными продажами. */
const base = () => [
  row(M(1), "A", { stock: 10, sales: 1 }),
  row(M(2), "A", { stock: 0, sales: 8 }),
  row(M(3), "A", { stock: 6, sales: 2 }),
  row(M(4), "A", { stock: 4, sales: 0, receipt: 5 }),
  row(M(5), "A", { stock: 2, sales: 5 }),
];

describe("Smart move engine: selection conditions", () => {
  it("T1 selects rows by a single condition", () => {
    const plan = run(base(), {
      filter: cond("Остаток", "gt", "5"),
      sources: only(M(1), M(3), M(4)),
    });
    expect(plan.ok).toBe(true);
    expect(plan.summary.selectedRows).toBe(2);
    expect(new Set(plan.lines.map((l) => l.fromName))).toEqual(new Set([M(1), M(3)]));
  });

  it("T2 combines conditions with AND", () => {
    const plan = run(base(), {
      filter: and(cond("Остаток", "gt", "3"), cond("Приход", "empty")),
      sources: only(M(1), M(3), M(4)),
    });
    expect(plan.summary.selectedRows).toBe(2);
    expect(plan.lines.every((l) => [M(1), M(3)].includes(l.fromName))).toBe(true);
  });

  it("T3 combines conditions with OR", () => {
    const plan = run(base(), {
      filter: or(cond("Остаток", "gte", "10"), cond("Остаток", "eq", "2")),
    });
    expect(plan.summary.selectedRows).toBe(2);
    expect(new Set(plan.lines.map((l) => l.fromName))).toEqual(new Set([M(1), M(5)]));
  });

  it("T4 evaluates nested groups with NOT", () => {
    const rows = [
      ...base(),
      row(M(1), "B", { stock: 7, category: "Акционные товары" }),
      row(M(3), "B", { stock: 7, category: "Чай" }),
      row(M(4), "B", { stock: 7, category: "Чай" }),
    ];
    const plan = run(rows, {
      sources: only(M(1), M(3), M(4)),
      filter: and(
        or(cond("Магазин", "eq", M(1)), cond("Магазин", "eq", M(3)), cond("Магазин", "eq", M(4))),
        cond("Приход", "empty"),
        cond("Остаток", "gt", "0"),
        not(cond("Категория", "eq", "Акционные товары")),
      ),
    });
    const selectedB = plan.lines.filter((l) => l.sku === "B").map((l) => l.fromName);
    expect(new Set(selectedB)).toEqual(new Set([M(3), M(4)]));
    expect(selectedB).not.toContain(M(1));
    expect(plan.lines.some((l) => l.sku === "A" && l.fromName === M(4))).toBe(false);
  });

  it("T5 distinguishes empty cell, zero, spaces, empty formula result and missing column", () => {
    const rows = [
      row(M(1), "E1", { stock: 3, receipt: null }),
      row(M(1), "E2", { stock: 3, receipt: "" }),
      row(M(1), "E3", { stock: 3, receipt: "   " }),
      row(M(1), "E4", { stock: 3, receipt: 0 }),
      row(M(1), "E5", { stock: 3, receipt: "0" }),
      row(M(1), "E6", { stock: 3, receipt: 4 }),
    ];
    const selected = (c: RuleNode) =>
      run(rows, { sources: only(M(1)), filter: c }).lines.map((l) => l.sku).filter((s, i, a) => a.indexOf(s) === i).sort();
    expect(selected(cond("Приход", "empty"))).toEqual(["E1", "E2", "E3"]);
    expect(selected(cond("Приход", "blank"))).toEqual(["E1", "E2"]);
    expect(selected(cond("Приход", "whitespace"))).toEqual(["E3"]);
    expect(selected(cond("Приход", "numberZero"))).toEqual(["E4"]);
    expect(selected(cond("Приход", "textZero"))).toEqual(["E5"]);
    expect(selected(cond("Приход", "notZero"))).toEqual(["E6"]);
    expect(selected(cond("Приход", "eq", "0"))).toEqual(["E4", "E5"]);
  });

  it("resolves synonyms of column names and reports unknown columns", () => {
    const rows = base();
    const synonym = run(rows, { filter: cond("Реализация", "lte", "1") });
    expect(synonym.ok).toBe(true);
    expect(new Set(synonym.lines.map((l) => l.fromName))).toEqual(new Set([M(1), M(4)]));
    const receipt = run(rows, { filter: cond("Поступление", "empty"), sources: only(M(1), M(4)) });
    expect(new Set(receipt.lines.map((l) => l.fromName))).toEqual(new Set([M(1)]));
    const bad = run(rows, { filter: cond("Несуществующий", "eq", "1") });
    expect(bad.ok).toBe(false);
    expect(bad.lines).toEqual([]);
    expect(bad.problems.join(" ")).toContain("Несуществующий");
  });

  it("compares two columns and supports custom user columns", () => {
    const rows = [
      row(M(1), "A", { stock: 9, sales: 2, extra: { "Склад-код": "X1" } }),
      row(M(2), "A", { stock: 1, sales: 6 }),
      row(M(3), "A", { stock: 5, sales: 5 }),
    ];
    const plan = run(rows, {
      sources: only(M(1), M(2), M(3)),
      filter: cond("Остаток", "gt", undefined, { valueField: "Продажи" }),
    });
    expect(plan.summary.selectedRows).toBe(1);
    expect(plan.lines.every((l) => l.fromName === M(1))).toBe(true);
    const withColumn = dataset(rows, five, {
      columns: [...columns, { name: "Склад-код", label: "Склад-код", type: "text", aliases: [] }],
    });
    const custom = planSmartMove(withColumn, { sources: only(M(1), M(2), M(3)), filter: cond("Склад-код", "eq", "X1") });
    expect(custom.summary.selectedRows).toBe(1);
    // столбец, которого нет в данных, — понятная ошибка, а не молчаливое «ничего не найдено»
    const missing = run(rows, { filter: cond("Склад-код", "eq", "X1") });
    expect(missing.ok).toBe(false);
    expect(missing.problems[0]).toContain("Склад-код");
  });
});

describe("Smart move engine: stores", () => {
  it("T6 uses only the listed source stores", () => {
    const plan = run(base(), {
      sources: only(M(1), M(3), M(4)),
      filter: cond("Приход", "empty"),
    });
    expect(new Set(plan.lines.map((l) => l.fromName))).toEqual(new Set([M(1), M(3)]));
    expect(plan.lines.map((l) => l.toName)).not.toContain(M(1));
    expect(plan.lines.map((l) => l.toName)).not.toContain(M(3));
  });

  it("T7 considers every store as a source when none is named", () => {
    const rows = [
      row(M(1), "A", { stock: 10, sales: 0 }),
      row(M(2), "A", { stock: 10, sales: 0 }),
      row(M(3), "A", { stock: 0, sales: 0 }),
    ];
    const plan = run(rows, { filter: cond("Остаток", "gte", "10") }, stores(M(1), M(2), M(3)));
    expect(plan.summary.selectedRows).toBe(2);
    expect(new Set(plan.lines.map((l) => l.fromName))).toEqual(new Set([M(1), M(2)]));
    expect(new Set(plan.lines.map((l) => l.toName))).toEqual(new Set([M(3)]));
  });

  it("T8 picks recipients automatically and never sends to an operation source of the same SKU", () => {
    const plan = run(base(), { sources: only(M(1)) });
    expect(plan.lines.every((l) => l.fromName === M(1))).toBe(true);
    expect(plan.lines.some((l) => l.toName === M(1))).toBe(false);
    // получатели — все остальные магазины, включая M3 и M4 (они не отправляют этот артикул)
    expect(new Set(plan.lines.map((l) => l.toName))).toEqual(new Set([M(2), M(3), M(4), M(5)]));
  });

  it("limits recipients to the target stores and excludes them with except", () => {
    const rows = base();
    const only2 = run(rows, { sources: only(M(1)), targets: only(M(2)) });
    expect(only2.lines.map((l) => l.toName)).toEqual([M(2)]);
    const except = run(rows, { sources: only(M(1)), targets: { mode: "except", stores: [M(2), M(3)] } });
    expect(new Set(except.lines.map((l) => l.toName))).toEqual(new Set([M(4), M(5)]));
  });

  it("rejects unknown stores and an empty scope", () => {
    const plan = run(base(), { sources: only("Нет такого") });
    expect(plan.ok).toBe(false);
    expect(plan.problems.join(" ")).toContain("Нет такого");
  });

  it("never creates a cycle: a store does not send and receive one SKU in one plan", () => {
    const rows = [
      row(M(1), "A", { stock: 10, sales: 5 }),
      row(M(2), "A", { stock: 10, sales: 1 }),
      row(M(3), "A", { stock: 0, sales: 9 }),
    ];
    const plan = run(rows, {}, stores(M(1), M(2), M(3)));
    const senders = new Set(plan.lines.map((l) => l.from));
    const receivers = new Set(plan.lines.map((l) => l.to));
    for (const s of senders) expect(receivers.has(s)).toBe(false);
  });
});

describe("Smart move engine: strategies", () => {
  const targetStock = (n: number) => ({ constraints: { targetStock: u(n) } });
  const src = { sources: only(M(1), M(3)), filter: cond("Приход", "empty") };

  it("T9 serves the stores with the lowest sales of this SKU first", () => {
    const plan = run(base(), { ...src, ...targetStock(8), strategy: { preset: "lowestSales" } });
    // продажи: M4=0, M5=5, M2=8; ёмкость до 8: M4=4, M5=6, M2=8
    expect(byTarget(plan)).toEqual({ [M(4)]: 4, [M(5)]: 6, [M(2)]: 6 });
    const order = [...new Map(plan.lines.map((l) => [l.toName, l.rank])).entries()].sort((a, b) => a[1] - b[1]);
    expect(order.map((x) => x[0])).toEqual([M(4), M(5), M(2)]);
    expect(plan.summary.leftover).toBe(0);
    expect(plan.lines[0].reason).toContain("место");
  });

  it("uses sales of the exact SKU, not the total turnover of the store", () => {
    const rows = [
      row(M(1), "A", { stock: 10 }),
      // магазин 2 продаёт много других товаров, но именно A — мало
      row(M(2), "A", { stock: 0, sales: 1 }),
      row(M(2), "Z", { stock: 5, sales: 500 }),
      row(M(3), "A", { stock: 0, sales: 7 }),
      row(M(3), "Z", { stock: 5, sales: 1 }),
    ];
    const plan = run(rows, { sources: only(M(1)), filter: cond("Артикул", "eq", "A"), ...targetStock(4) }, stores(M(1), M(2), M(3)));
    expect(plan.lines[0].toName).toBe(M(2));
    expect(plan.lines[0].qty).toBe(u(4));
  });

  it("T10 serves the stores with the highest sales first", () => {
    const plan = run(base(), { ...src, ...targetStock(8), strategy: { preset: "highestSales" } });
    expect(byTarget(plan)).toEqual({ [M(2)]: 8, [M(5)]: 6, [M(4)]: 2 });
  });

  it("T11 distributes one SKU across several recipients without exceeding any capacity", () => {
    const plan = run(base(), { ...src, ...targetStock(6), strategy: { preset: "lowestSales" } });
    const t = byTarget(plan);
    expect(t[M(4)]).toBe(2);
    expect(t[M(5)]).toBe(4);
    expect(t[M(2)]).toBe(6);
    expect(plan.summary.leftover).toBe(u(4));
    expect(plan.leftovers[0].reason).toContain("заполнены");
  });

  it("without any capacity shares the quantity evenly and gives the remainder in rank order", () => {
    const plan = run(base(), { ...src, strategy: { preset: "lowestSales" } });
    // 16 штук на 3 получателей: по 5, лишняя — первому по порядку (минимальные продажи)
    expect(byTarget(plan)).toEqual({ [M(4)]: 6, [M(5)]: 5, [M(2)]: 5 });
  });

  it("supports equal, proportional-to-sales, priority and percent strategies", () => {
    const rows = [
      row(M(1), "A", { stock: 12 }),
      row(M(2), "A", { stock: 0, sales: 1, priority: 1, weight: 50 }),
      row(M(3), "A", { stock: 0, sales: 2, priority: 3, weight: 30 }),
      row(M(4), "A", { stock: 0, sales: 3, priority: 2, weight: 20 }),
    ];
    const list = stores(M(1), M(2), M(3), M(4));
    const go = (strategy: SmartMoveSpecInput["strategy"], extra: Partial<SmartMoveSpecInput> = {}) =>
      byTarget(run(rows, { sources: only(M(1)), strategy, ...extra }, list));
    expect(go({ preset: "equal" })).toEqual({ [M(2)]: 4, [M(3)]: 4, [M(4)]: 4 });
    expect(go({ preset: "proportionalSales" })).toEqual({ [M(3)]: 4, [M(4)]: 6, [M(2)]: 2 });
    expect(
      go({ preset: "percent" }, { storeParams: { percent: { [M(2)]: 50, [M(3)]: 30, [M(4)]: 20 } } }),
    ).toEqual({ [M(2)]: 6, [M(3)]: 4, [M(4)]: 2 });
    const prio = go(
      { preset: "priority" },
      { storeParams: { priority: { [M(2)]: 1, [M(3)]: 3, [M(4)]: 2 } }, constraints: { maxAtTarget: u(5) } },
    );
    expect(prio).toEqual({ [M(3)]: 5, [M(4)]: 5, [M(2)]: 2 });
  });

  it("supports lowest stock, largest deficit, target stock, forecast demand and turnover", () => {
    const rows = [
      row(M(1), "A", { stock: 40 }),
      row(M(2), "A", { stock: 5, sales: 30 }),
      row(M(3), "A", { stock: 1, sales: 3 }),
      row(M(4), "A", { stock: 10, sales: 60 }),
    ];
    const list = stores(M(1), M(2), M(3), M(4));
    const go = (preset: Parameters<typeof planSmartMove>[1]["strategy"], c: object = {}) =>
      byTarget(run(rows, { sources: only(M(1)), strategy: preset, constraints: c }, list));
    expect(go({ preset: "lowestStock" }, { targetStock: u(8) })).toEqual({ [M(3)]: 7, [M(2)]: 3 });
    expect(go({ preset: "largestDeficit" }, { targetStock: u(12) })).toEqual({ [M(3)]: 11, [M(2)]: 7, [M(4)]: 2 });
    // пропорционально дефициту до 20: M2=15, M3=19, M4=10 → всего 44 > 40
    const fill = go({ preset: "targetStock" }, { targetStock: u(20) });
    expect(Object.values(fill).reduce((n, v) => n + v, 0)).toBe(40);
    expect(fill[M(3)]).toBeGreaterThan(fill[M(2)]);
    expect(fill[M(2)]).toBeGreaterThan(fill[M(4)]);
    // спрос на 30 дней: M2 30, M3 3, M4 60 → сверх запаса 25, 2, 50
    const demand = go({ preset: "forecastDemand" }, { coverDays: 30 });
    expect(demand).toEqual({ [M(4)]: 26, [M(2)]: 13, [M(3)]: 1 });
    // оборачиваемость: M4 6, M2 6, M3 3
    const turnover = go({ preset: "turnover" }, { targetStock: u(15) });
    expect(Object.keys(turnover)[0]).toBe(M(2));
  });

  it("combines strategies by shares: 70% lowest stock, 30% proportional to sales", () => {
    const rows = [
      row(M(1), "A", { stock: 10 }),
      row(M(2), "A", { stock: 0, sales: 8 }),
      row(M(4), "A", { stock: 4, sales: 0 }),
      row(M(5), "A", { stock: 2, sales: 5 }),
    ];
    const plan = run(
      rows,
      {
        sources: only(M(1)),
        strategy: {
          kind: "split",
          parts: [
            { share: 70, strategy: { preset: "lowestStock" } },
            { share: 30, strategy: { preset: "proportionalSales" } },
          ],
        },
      },
      stores(M(1), M(2), M(4), M(5)),
    );
    expect(byTarget(plan)).toEqual({ [M(2)]: 5, [M(4)]: 2, [M(5)]: 3 });
    expect(plan.lines.find((l) => l.toName === M(2))!.reason).toContain("доли");
    expect(plan.lines.reduce((n, l) => n + l.qty, 0)).toBe(u(10));
  });

  it("combines sort keys: first low sales, then among equals low stock; hard conditions via target filter", () => {
    const rows = [
      row(M(1), "A", { stock: 30 }),
      row(M(2), "A", { stock: 4, sales: 3 }),
      row(M(3), "A", { stock: 1, sales: 3 }),
      row(M(4), "A", { stock: 0, sales: 9 }),
      row(M(5), "A", { stock: 9, sales: 1 }),
    ];
    const keys = [
      { metric: "sales" as const, dir: "asc" as const },
      { metric: "stock" as const, dir: "asc" as const },
    ];
    const strategy = { kind: "ranked" as const, keys, fill: "sequential" as const };
    const all = run(rows, { sources: only(M(1)), constraints: { targetStock: u(10) }, strategy });
    // продажи 1 (M5), затем равные продажи 3: остаток 1 (M3) раньше остатка 4 (M2), последним M4
    expect(all.lines.map((l) => [l.toName, l.qty / 1000])).toEqual([
      [M(5), 1],
      [M(3), 9],
      [M(2), 6],
      [M(4), 10],
    ]);
    const filtered = run(rows, {
      sources: only(M(1)),
      constraints: { targetStock: u(10) },
      targetFilter: cond("Продажи", "lt", "5"),
      strategy,
    });
    expect(filtered.lines.map((l) => l.toName)).toEqual([M(5), M(3), M(2)]);
    expect(filtered.skipped.find((x) => x.code === "targetFilter")!.count).toBe(1);
  });

  it("supports a weighted blend of several metrics", () => {
    const rows = [
      row(M(1), "A", { stock: 20 }),
      row(M(2), "A", { stock: 0, sales: 10 }),
      row(M(3), "A", { stock: 8, sales: 0 }),
      row(M(4), "A", { stock: 4, sales: 5 }),
    ];
    const plan = run(
      rows,
      {
        sources: only(M(1)),
        constraints: { targetStock: u(9) },
        strategy: {
          kind: "blend",
          parts: [
            { metric: "sales", dir: "desc", weight: 60 },
            { metric: "stock", dir: "asc", weight: 40 },
          ],
          fill: "sequential",
        },
      },
      stores(M(1), M(2), M(3), M(4)),
    );
    expect(plan.lines.map((l) => l.toName)).toEqual([M(2), M(4), M(3)]);
  });

  it("ranks by a custom numeric column", () => {
    const rows = [
      row(M(1), "A", { stock: 5 }),
      row(M(2), "A", { stock: 0, extra: { Вес: "7" } }),
      row(M(3), "A", { stock: 0, extra: { Вес: "30" } }),
      row(M(4), "A", { stock: 0, extra: { Вес: "" } }),
    ];
    const plan = run(
      rows,
      {
        sources: only(M(1)),
        constraints: { targetStock: u(2) },
        strategy: { kind: "ranked", keys: [{ metric: { field: "Вес" }, dir: "desc" }], fill: "sequential" },
      },
      stores(M(1), M(2), M(3), M(4)),
    );
    expect(plan.lines.map((l) => l.toName)).toEqual([M(3), M(2), M(4)]);
    expect(plan.warnings.join(" ")).toContain("Вес");
  });

  it("rejects a strategy that needs a missing parameter", () => {
    expect(() => smartMoveSpecSchema.parse({ strategy: { preset: "largestDeficit" } })).toThrow(/целевой запас/);
    expect(() =>
      smartMoveSpecSchema.parse({
        strategy: { kind: "split", parts: [{ share: 60, strategy: { preset: "equal" } }, { share: 30, strategy: { preset: "equal" } }] },
      }),
    ).toThrow(/100/);
  });
});

describe("Smart move engine: priority and share values", () => {
  const rows = (extra: { priority?: number | null; weight?: number | null }) => [
    row(M(1), "A", { stock: 10 }),
    row(M(2), "A", { stock: 0, ...extra }),
    row(M(3), "A", { stock: 0, ...extra }),
  ];
  const spec = (preset: "priority" | "percent", more: Partial<SmartMoveSpecInput> = {}): SmartMoveSpecInput => ({
    sources: only(M(1)),
    strategy: { preset },
    ...more,
  });

  it("the schema accepts priority and percent strategies; the engine reports a missing source of values", () => {
    expect(() => smartMoveSpecSchema.parse(spec("priority"))).not.toThrow();
    expect(() => smartMoveSpecSchema.parse(spec("percent"))).not.toThrow();
    const noPriority = run(rows({}), spec("priority"), stores(M(1), M(2), M(3)));
    expect(noPriority.ok).toBe(false);
    expect(noPriority.problems.join(" ")).toMatch(/приоритет/i);
    const noPercent = run(rows({}), spec("percent"), stores(M(1), M(2), M(3)));
    expect(noPercent.ok).toBe(false);
    expect(noPercent.problems.join(" ")).toMatch(/долей|доли/);
  });

  it("values carried by the rows themselves (mapped table columns) are enough", () => {
    const withPriority = [
      row(M(1), "A", { stock: 10 }),
      row(M(2), "A", { stock: 0, priority: 1 }),
      row(M(3), "A", { stock: 0, priority: 9 }),
    ];
    const plan = run(withPriority, spec("priority", { constraints: { maxAtTarget: u(4) } }), stores(M(1), M(2), M(3)));
    expect(plan.ok).toBe(true);
    expect(plan.lines[0].toName).toBe(M(3));
    const withShare = [
      row(M(1), "A", { stock: 10 }),
      row(M(2), "A", { stock: 0, weight: 75 }),
      row(M(3), "A", { stock: 0, weight: 25 }),
    ];
    const share = run(withShare, spec("percent"), stores(M(1), M(2), M(3)));
    expect(share.ok).toBe(true);
    // 10 штук делятся 75/25 целыми штуками: 7,5 → 8 достаётся тому, у кого доля больше
    expect(byTarget(share)).toEqual({ [M(2)]: 8, [M(3)]: 2 });
  });
});

describe("Smart move engine: quantities and constraints", () => {
  const src = { sources: only(M(1)) };

  it("keeps the minimum stock at the source and the reserve", () => {
    const rows = [row(M(1), "A", { stock: 10, reserved: 3 }), row(M(2), "A", { stock: 0 })];
    const plan = run(rows, { ...src, constraints: { keepMin: u(2) } }, stores(M(1), M(2)));
    expect(plan.lines).toHaveLength(1);
    expect(plan.lines[0].qty).toBe(u(5));
    expect(plan.lines[0].sourceAfter).toBe(u(5));
  });

  it("T13 skips zero stock and fully reserved rows and explains why", () => {
    const rows = [row(M(1), "A", { stock: 0 }), row(M(1), "B", { stock: 4, reserved: 4 }), row(M(1), "C", { stock: 2 })];
    const plan = run(rows, src, stores(M(1), M(2)));
    expect(plan.lines.map((l) => l.sku)).toEqual(["C"]);
    const codes = Object.fromEntries(plan.skipped.map((s) => [s.code, s.count]));
    expect(codes.noStock).toBe(1);
    expect(codes.reserved).toBe(1);
  });

  it("T14 clamps or skips when the requested quantity exceeds the free stock", () => {
    const rows = [row(M(1), "A", { stock: 4 }), row(M(1), "B", { stock: 9 }), row(M(2), "A", {}), row(M(2), "B", {})];
    const clamp = run(rows, { ...src, quantity: { mode: "fixed", qty: u(5) } }, stores(M(1), M(2)));
    expect(clamp.lines.map((l) => [l.sku, l.qty / 1000])).toEqual([["A", 4], ["B", 5]]);
    expect(clamp.skipped.find((s) => s.code === "shortage")!.examples[0].detail).toContain("запрошено 5");
    const skip = run(rows, { ...src, quantity: { mode: "fixed", qty: u(5) }, constraints: { shortage: "skip" } }, stores(M(1), M(2)));
    expect(skip.lines.map((l) => l.sku)).toEqual(["B"]);
  });

  it("moves a percentage of the free stock", () => {
    const rows = [row(M(1), "A", { stock: 10, reserved: 2 }), row(M(2), "A", {})];
    const plan = run(rows, { ...src, quantity: { mode: "percent", percent: 50 } }, stores(M(1), M(2)));
    expect(plan.lines[0].qty).toBe(u(4));
  });

  it("respects pack multiples and the unit step of piece goods", () => {
    const rows = [row(M(1), "A", { stock: 20, pack: 6 }), row(M(2), "A", {}), row(M(3), "A", {})];
    const plan = run(rows, src, stores(M(1), M(2), M(3)));
    expect(plan.lines.reduce((n, l) => n + l.qty, 0)).toBe(u(18));
    expect(plan.lines.every((l) => l.qty % u(6) === 0)).toBe(true);
    expect(plan.summary.leftover).toBe(0);
    const weight = [row(M(1), "W", { stock: 5.5, unit: "kg" }), row(M(2), "W", { unit: "kg" })];
    const kg = run(weight, src, stores(M(1), M(2)));
    expect(kg.lines[0].qty).toBe(5500);
    const fractionless = run([row(M(1), "P", { stock: 3 }), row(M(2), "P", {})], src, stores(M(1), M(2)));
    expect(fractionless.lines[0].qty % 1000).toBe(0);
  });

  it("applies minimum batch by dropping the weakest recipients and reports the remainder", () => {
    const rows = [row(M(1), "A", { stock: 5 }), ...[2, 3, 4].map((n) => row(M(n), "A", { sales: n }))];
    const plan = run(rows, { ...src, constraints: { minBatch: u(2) }, strategy: { preset: "lowestSales" } }, stores(M(1), M(2), M(3), M(4)));
    expect(plan.lines.every((l) => l.qty >= u(2))).toBe(true);
    expect(plan.lines.reduce((n, l) => n + l.qty, 0)).toBe(u(5));
    const tiny = run([row(M(1), "A", { stock: 1 }), row(M(2), "A", {})], { ...src, constraints: { minBatch: u(2) } }, stores(M(1), M(2)));
    expect(tiny.lines).toEqual([]);
  });

  it("limits the number of recipients per SKU", () => {
    const plan = run(base(), { ...src, constraints: { maxRecipients: 2 }, strategy: { preset: "lowestSales" } });
    // продажи: M4=0, M3=2 — два лучших; M5=5 и M2=8 не получают ничего
    expect(new Set(plan.lines.map((l) => l.toName))).toEqual(new Set([M(4), M(3)]));
    expect(plan.lines.reduce((n, l) => n + l.qty, 0)).toBe(u(10));
  });

  it("counts goods in transit and honours the recipient maximum", () => {
    const rows = [
      row(M(1), "A", { stock: 20 }),
      row(M(2), "A", { stock: 2, incoming: 4 }),
      row(M(3), "A", { stock: 0, maximum: 3 }),
    ];
    const plan = run(rows, { ...src, constraints: { targetStock: u(10), maxAtTarget: u(12) } }, stores(M(1), M(2), M(3)));
    // M2: свободно 2 + в пути 4 = 6, до целевых 10 ещё 4; M3: собственный максимум 3
    expect(byTarget(plan)).toEqual({ [M(2)]: 4, [M(3)]: 3 });
    expect(plan.summary.leftover).toBe(u(13));
    expect(() => smartMoveSpecSchema.parse({ constraints: { targetStock: u(10), maxAtTarget: u(8) } })).toThrow(/Максимум/);
  });

  it("never drops a row below its own minimum stock when the data provides one", () => {
    const plain = run([row(M(1), "A", { stock: 10 }), row(M(2), "A", {})], src, stores(M(1), M(2)));
    const guarded = run([row(M(1), "A", { stock: 10, minimum: 4 }), row(M(2), "A", {})], src, stores(M(1), M(2)));
    expect(plain.lines[0].qty).toBe(u(10));
    expect(guarded.lines[0].qty).toBe(u(6));
  });

  it("reports leftovers with a reason when there is nobody to receive", () => {
    const rows = [row(M(1), "A", { stock: 5 })];
    const plan = run(rows, { ...src, targets: only(M(1)) }, stores(M(1), M(2)));
    expect(plan.lines).toEqual([]);
    expect(plan.leftovers).toHaveLength(1);
    expect(plan.leftovers[0].qty).toBe(u(5));
    expect(plan.leftovers[0].reason).toContain("получател");
  });
});

describe("Smart move engine: missing data", () => {
  const rows = () => [
    row(M(1), "A", { stock: 9 }),
    row(M(2), "A", { sales: 4 }),
    row(M(3), "A", { sales: null }),
    row(M(4), "A", { sales: 1 }),
  ];
  const list = () => stores(M(1), M(2), M(3), M(4));

  it("T12 never turns unknown sales into zero: unknown stores go last with a warning", () => {
    const plan = run(rows(), { sources: only(M(1)), constraints: { targetStock: u(3) }, strategy: { preset: "lowestSales" } }, list());
    expect(plan.lines.map((l) => l.toName)).toEqual([M(4), M(2), M(3)]);
    const last = plan.lines.at(-1)!;
    expect(last.flags.some((f) => f.startsWith("missing"))).toBe(true);
    expect(last.reason).toContain("нет данных");
    expect(plan.warnings.join(" ")).toContain("Нет данных");
    expect(plan.warnings.join(" ")).toContain(M(3));
  });

  it("can exclude, reject or (explicitly) zero unknown values", () => {
    const spec = (missingData: "exclude" | "reject" | "zero") => ({
      sources: only(M(1)),
      constraints: { targetStock: u(3) },
      strategy: { preset: "lowestSales" as const },
      missingData,
    });
    expect(run(rows(), spec("exclude"), list()).lines.map((l) => l.toName)).toEqual([M(4), M(2)]);
    const reject = run(rows(), spec("reject"), list());
    expect(reject.ok).toBe(false);
    expect(reject.lines).toEqual([]);
    expect(reject.problems.join(" ")).toContain(M(3));
    const zero = run(rows(), spec("zero"), list());
    // 0 < 1 < 4: магазин без данных стал первым только потому, что пользователь явно разрешил
    expect(zero.lines.map((l) => l.toName)).toEqual([M(3), M(4), M(2)]);
    expect(zero.warnings.join(" ")).toContain("принято за 0");
  });

  it("blocks planning when the data source reports a problem", () => {
    const plan = planSmartMove(dataset(rows(), list(), { problems: ["Лист «Магазин 7» повреждён"] }), { sources: only(M(1)) });
    expect(plan.ok).toBe(false);
    expect(plan.lines).toEqual([]);
    expect(plan.problems[0]).toContain("повреждён");
  });
});

describe("Smart move engine: determinism and invariants", () => {
  it("returns an identical plan for shuffled input and repeated runs", () => {
    const rnd = prng(7);
    const names = [1, 2, 3, 4, 5, 6].map(M);
    const rows = [];
    for (let s = 0; s < 12; s++)
      for (const n of names)
        if (rnd() < 0.8) rows.push(row(n, "SKU" + s, { stock: Math.floor(rnd() * 20), sales: Math.floor(rnd() * 6) }));
    const spec: SmartMoveSpecInput = { constraints: { targetStock: u(9) }, filter: cond("Остаток", "gt", "6") };
    const a = planSmartMove(dataset(rows, stores(...names)), spec);
    const shuffled = [...rows].sort(() => rnd() - 0.5);
    const b = planSmartMove(dataset(shuffled, stores(...[...names].reverse())), spec);
    const c = planSmartMove(dataset(rows, stores(...names)), spec);
    expect(a.lines.length).toBeGreaterThan(0);
    expect(b.hash).toBe(a.hash);
    expect(c.hash).toBe(a.hash);
    expect(b.lines.map((l) => [l.sku, l.from, l.to, l.qty])).toEqual(a.lines.map((l) => [l.sku, l.from, l.to, l.qty]));
  });

  it("T15 property: any random plan keeps balances non-negative, conserves quantity and respects limits", () => {
    const strategies: SmartMoveSpecInput["strategy"][] = [
      { preset: "lowestSales" },
      { preset: "highestSales" },
      { preset: "lowestStock" },
      { preset: "equal" },
      { preset: "proportionalSales" },
      { kind: "split", parts: [{ share: 40, strategy: { preset: "equal" } }, { share: 60, strategy: { preset: "highestSales" } }] },
    ];
    for (let seed = 1; seed <= 60; seed++) {
      const rnd = prng(seed);
      const names = Array.from({ length: 2 + Math.floor(rnd() * 6) }, (_, i) => M(i + 1));
      const rows = [];
      for (let s = 0; s < 6; s++)
        for (const n of names)
          if (rnd() < 0.85)
            rows.push(
              row(n, "S" + s, {
                stock: Math.floor(rnd() * 15),
                reserved: Math.floor(rnd() * 3),
                incoming: Math.floor(rnd() * 3),
                sales: rnd() < 0.15 ? null : Math.floor(rnd() * 9),
                pack: rnd() < 0.3 ? 1 + Math.floor(rnd() * 3) : null,
              }),
            );
      const target = rnd() < 0.5 ? u(4 + Math.floor(rnd() * 8)) : undefined;
      const spec: SmartMoveSpecInput = {
        strategy: strategies[seed % strategies.length],
        quantity: rnd() < 0.3 ? { mode: "percent", percent: 10 + Math.floor(rnd() * 90) } : { mode: "all" },
        constraints: { keepMin: u(Math.floor(rnd() * 3)), ...(target ? { targetStock: target } : {}), minBatch: u(Math.floor(rnd() * 3)) },
      };
      const plan = planSmartMove(dataset(rows, stores(...names)), spec);
      expect(plan.ok).toBe(true);
      const stock = new Map(rows.map((r) => [r.store + "|" + r.sku, r]));
      const out = new Map<string, number>(),
        inn = new Map<string, number>();
      const roles = new Map<string, { s: Set<string>; r: Set<string> }>();
      for (const l of plan.lines) {
        expect(l.qty).toBeGreaterThan(0);
        expect(l.qty % 1000).toBe(0);
        expect(l.from).not.toBe(l.to);
        out.set(l.from + "|" + l.sku, (out.get(l.from + "|" + l.sku) ?? 0) + l.qty);
        inn.set(l.to + "|" + l.sku, (inn.get(l.to + "|" + l.sku) ?? 0) + l.qty);
        const role = roles.get(l.sku) ?? { s: new Set(), r: new Set() };
        role.s.add(l.from);
        role.r.add(l.to);
        roles.set(l.sku, role);
      }
      for (const { s, r } of roles.values()) for (const x of s) expect(r.has(x)).toBe(false);
      for (const [k, qty] of out) {
        const r = stock.get(k)!;
        expect(qty).toBeLessThanOrEqual(r.stock - r.reserved - spec.constraints!.keepMin!);
        expect(r.stock - qty).toBeGreaterThanOrEqual(0);
      }
      if (target)
        for (const [k, qty] of inn) {
          const r = stock.get(k);
          const free = r ? Math.max(0, r.stock - r.reserved) + r.incoming : 0;
          expect(free + qty).toBeLessThanOrEqual(target);
        }
      const sent = [...out.values()].reduce((n, v) => n + v, 0);
      const got = [...inn.values()].reduce((n, v) => n + v, 0);
      expect(sent).toBe(got);
      expect(got).toBe(plan.summary.quantity);
      const total = plan.summary.stores.reduce((n, s) => n + s.after - s.before, 0);
      expect(total).toBe(0);
    }
  });
});

describe("Smart move engine: advice does not override the user's rule", () => {
  it("warns when 'lowest sales first' leaves a sold-out store that still sells without goods", () => {
    const rows = [
      row(M(1), "A", { stock: 6 }),
      row(M(2), "A", { stock: 0, sales: 9 }), // закончился и хорошо продаётся
      row(M(3), "A", { stock: 20, sales: 0 }), // много товара, продаж нет
    ];
    const spec: SmartMoveSpecInput = { sources: only(M(1)), constraints: { targetStock: u(26) }, strategy: { preset: "lowestSales" } };
    const plan = planSmartMove(dataset(rows, stores(M(1), M(2), M(3))), spec);
    // правило пользователя выполнено буквально: всё получает магазин с наименьшими продажами
    expect(plan.lines.map((l) => [l.toName, l.qty / 1000])).toEqual([[M(3), 6]]);
    expect(plan.warnings.join(" ")).toContain("Рекомендация");
    expect(plan.warnings.join(" ")).toContain(M(2));
    // другое правило и обычный случай без рекомендации
    const other = planSmartMove(dataset(rows, stores(M(1), M(2), M(3))), { ...spec, strategy: { preset: "highestSales" } });
    expect(other.warnings.join(" ")).not.toContain("Рекомендация");
    expect(other.lines.map((l) => l.toName)).toEqual([M(2)]);
  });
});

describe("Smart move engine: very large plans", () => {
  it("T22 reports an oversized plan as a problem instead of failing, and stays fast on a big table", () => {
    const rows = Array.from({ length: 50_001 }, (_, i) => row(M(1), "S" + i, { stock: 1 }));
    const started = performance.now();
    const plan = planSmartMove(dataset(rows, stores(M(1), M(2))), { sources: only(M(1)), targets: only(M(2)) });
    expect(plan.ok).toBe(false);
    expect(plan.lines).toEqual([]);
    expect(plan.problems.join(" ")).toContain("50000");
    expect(performance.now() - started).toBeLessThan(20_000);
    const ok = planSmartMove(dataset(rows.slice(0, 5000), stores(M(1), M(2))), { sources: only(M(1)), targets: only(M(2)) });
    expect(ok.ok).toBe(true);
    expect(ok.lines).toHaveLength(5000);
  });
});
