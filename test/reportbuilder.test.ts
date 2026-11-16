import { describe, it, expect, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";
import type {
  ReportCatalog,
  ReportDefinitionInput,
  ReportResult,
  ReportView,
} from "../src/shared/analysis";

const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    try {
      s.db.close();
    } catch {
      /* already closed */
    }
  }
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});
const run = <T>(svc: Service, action: string, input: unknown, file?: string) =>
  svc.execute(action as never, input, file) as Promise<T>;
const at = (month: number, day: number, hour = 12) =>
  new Date(2026, month - 1, day, hour).toISOString();
const report = (
  svc: Service,
  definition: ReportDefinitionInput,
): Promise<ReportResult> => run<ReportResult>(svc, "reportRun", { definition });
const col = (r: ReportResult, key: string) =>
  r.columns.findIndex((c) => c.key === key);

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-rb-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const l = svc.ledger;
  const store = l.saveStore({
    name: "Центр",
    address: "",
    contact: "",
    active: true,
  });
  const other = l.saveStore({
    name: "Склад",
    address: "",
    contact: "",
    active: true,
  });
  const alpha = l.saveSupplier({ name: "Альфа", contact: "" });
  const tea = l.saveProduct({
    sku: "T-1",
    name: "Чай чёрный",
    category: "Чай",
    brand: "Lipton",
    cost: 1000,
    price: 2000,
    supplier: alpha.id,
  });
  const coffee = l.saveProduct({
    sku: "C-1",
    name: "Кофе зерновой",
    category: "Кофе",
    cost: 3000,
    price: 5000,
    supplier: alpha.id,
  });
  for (const [product, qty] of [
    [tea.id, 20000],
    [coffee.id, 10000],
  ] as const)
    l.post({
      id: randomUUID(),
      kind: "receipt",
      store: store.id,
      created: at(1, 1),
      lines: [{ product, qty }],
    });
  l.post({
    id: randomUUID(),
    kind: "receipt",
    store: other.id,
    created: at(1, 1),
    lines: [{ product: coffee.id, qty: 5000 }],
  });
  const sell = (
    product: string,
    when: string,
    qty: number,
    amount: number,
    shop = store.id,
  ) =>
    l.post({
      id: randomUUID(),
      kind: "sale",
      store: shop,
      created: when,
      lines: [{ product, qty, price: Math.round((amount * 1000) / qty) }],
    });
  sell(tea.id, at(1, 15), 3000, 6000);
  sell(tea.id, at(2, 15), 2000, 4000);
  sell(coffee.id, at(1, 20), 1000, 5000);
  sell(coffee.id, at(2, 20), 1000, 5000, other.id);
  return { dir, svc, l, store, other, alpha, tea, coffee };
}

describe("Report builder: sales", () => {
  it("groups by month with additive measures, a recomputed margin and totals", async () => {
    const { svc } = setup();
    const r = await report(svc, {
      dataset: "sales",
      groupBy: ["month"],
      measures: ["revenue", "profit", "margin", "qty"],
    });
    expect(r.columns.map((c) => c.key)).toEqual([
      "month",
      "revenue",
      "profit",
      "margin",
      "qty",
    ]);
    expect(r.columns.map((c) => c.kind)).toEqual([
      "dim",
      "money",
      "money",
      "percent",
      "qty",
    ]);
    // январь: чай 60,00 + кофе 50,00; февраль: чай 40,00 + кофе 50,00; по убыванию выручки
    expect(r.rows).toEqual([
      ["2026-01", 11000, 5000, 4545, 4000],
      ["2026-02", 9000, 4000, 4444, 3000],
    ]);
    // маржа итога — 9000 / 20000, а не сумма долей
    expect(r.totals).toEqual([null, 20000, 9000, 4500, 7000]);
    expect(r.truncated).toBe(false);
  });
  it("filters by point, category, supplier and period", async () => {
    const { svc, store, other, alpha } = setup();
    const total = async (filters: Record<string, unknown>) =>
      (
        await report(svc, {
          dataset: "sales",
          groupBy: [],
          measures: ["revenue"],
          filters,
        })
      ).rows[0][0];
    expect(await total({})).toBe(20000);
    expect(await total({ store: store.id })).toBe(15000);
    expect(await total({ store: other.id })).toBe(5000);
    expect(await total({ category: "Кофе" })).toBe(10000);
    expect(await total({ supplier: alpha.id })).toBe(20000);
    expect(await total({ from: "2026-02-01", to: "2026-02-28" })).toBe(9000);
    expect(await total({ from: "2026-02-16" })).toBe(5000);
    expect(await total({ search: "кофе" })).toBe(10000);
    expect(await total({ search: "t-1" })).toBe(10000);
  });
  it("groups by several fields, sorts and limits", async () => {
    const { svc } = setup();
    const r = await report(svc, {
      dataset: "sales",
      groupBy: ["category", "store"],
      measures: ["revenue", "documents"],
      sort: { by: "category", dir: "asc" },
      limit: 2,
    });
    expect(r.rows.map((x) => x.slice(0, 2))).toEqual([
      ["Кофе", "Склад"],
      ["Кофе", "Центр"],
    ]);
    expect(r.totals[col(r, "revenue")]).toBe(20000); // итог считается по всем строкам, а не по показанным
    const byProduct = await report(svc, {
      dataset: "sales",
      groupBy: ["product"],
      measures: ["revenue", "avgPrice"],
      sort: { by: "avgPrice", dir: "asc" },
    });
    expect(byProduct.rows[0]).toEqual(["Чай чёрный", 10000, 2000]);
  });
  it("treats search text and filter values as data, never as SQL", async () => {
    const { svc } = setup();
    for (const search of ["%", "_", "'; DROP TABLE products; --", "\\"])
      await expect(
        report(svc, {
          dataset: "sales",
          groupBy: [],
          measures: ["revenue"],
          filters: { search },
        }),
      ).resolves.toBeTruthy();
    const hostile = await report(svc, {
      dataset: "sales",
      groupBy: [],
      measures: ["revenue"],
      filters: { category: "x' OR '1'='1" },
    });
    expect(hostile.rows[0][0]).toBe(0);
    expect(svc.db.one("SELECT COUNT(*) n FROM products")).toEqual({ n: 2 });
  });
  it("rejects fields outside the white list", async () => {
    const { svc } = setup();
    const bad = (definition: ReportDefinitionInput, message: RegExp) =>
      expect(report(svc, definition)).rejects.toThrow(message);
    await bad(
      {
        dataset: "sales",
        groupBy: ["day; DROP TABLE products"],
        measures: ["revenue"],
      },
      /группировка/,
    );
    await bad(
      { dataset: "sales", groupBy: [], measures: ["revenue); DROP"] },
      /величина/,
    );
    await bad(
      { dataset: "stock", groupBy: ["month"], measures: ["qty"] },
      /группировка/,
    );
    await bad(
      { dataset: "stock", groupBy: [], measures: ["revenue"] },
      /величина/,
    );
    await bad(
      { dataset: "sales", groupBy: ["day", "day"], measures: ["revenue"] },
      /повторяться/,
    );
    await bad(
      { dataset: "sales", groupBy: [], measures: ["revenue", "revenue"] },
      /повторяться/,
    );
    await bad(
      {
        dataset: "sales",
        groupBy: ["day"],
        measures: ["revenue"],
        sort: { by: "cost", dir: "asc" },
      },
      /Сортировка/,
    );
    await bad({ dataset: "sales", groupBy: [], measures: [] }, /./);
    await bad({ dataset: "nope" as never, groupBy: [], measures: ["x"] }, /./);
  });
});

describe("Report builder: other datasets", () => {
  it("reports the stock by category with a weighted average cost", async () => {
    const { svc } = setup();
    const r = await report(svc, {
      dataset: "stock",
      groupBy: ["category"],
      measures: ["qty", "value", "avgCost", "products"],
      sort: { by: "category", dir: "asc" },
    });
    // кофе: 10 + 5 − 1 − 1 = 13 шт × 30,00; чай: 20 − 5 = 15 шт × 10,00
    expect(r.rows).toEqual([
      ["Кофе", 13000, 39000, 3000, 1],
      ["Чай", 15000, 15000, 1000, 1],
    ]);
    expect(r.totals).toEqual([null, 28000, 54000, 1929, 2]);
  });
  it("splits movements into in, out and net by operation", async () => {
    const { svc } = setup();
    const r = await report(svc, {
      dataset: "movements",
      groupBy: ["kind"],
      measures: ["qtyIn", "qtyOut", "net", "movements"],
      sort: { by: "kind", dir: "asc" },
    });
    expect(r.rows).toEqual([
      ["receipt", 35000, 0, 35000, 3],
      ["sale", 0, 7000, -7000, 4],
    ]);
    const sales = await report(svc, {
      dataset: "movements",
      groupBy: ["product"],
      measures: ["valueNet"],
      filters: { kind: "sale" },
    });
    expect(sales.rows.find((x) => x[0] === "Кофе зерновой")?.[1]).toBe(-6000);
  });
  it("compares ordered and received amounts of supplier orders", async () => {
    const { svc, store, alpha, tea } = setup();
    const o = svc.purchasing.save({
      supplier: alpha.id,
      store: store.id,
      note: "",
      lines: [{ product: tea.id, qty: 10000, price: 1000 }],
    });
    // черновик в отчёт не входит
    expect(
      (
        await report(svc, {
          dataset: "purchases",
          groupBy: [],
          measures: ["orderedAmount"],
        })
      ).rows[0][0],
    ).toBe(0);
    svc.purchasing.approve(o.order.id);
    svc.purchasing.send(o.order.id);
    svc.purchasing.receive({
      id: o.order.id,
      receipt: randomUUID(),
      invoice: "",
      lines: [{ product: tea.id, qty: 4000, price: 1000 }],
    });
    const r = await report(svc, {
      dataset: "purchases",
      groupBy: ["supplier", "status"],
      measures: ["orderedAmount", "receivedAmount", "fulfilment", "orders"],
    });
    expect(r.rows).toEqual([["Альфа", "partial", 10000, 4000, 4000, 1]]);
  });
  it("lists what each dataset offers", async () => {
    const { svc } = setup();
    const catalog = await run<ReportCatalog>(svc, "reportCatalog", {});
    expect(Object.keys(catalog).sort()).toEqual([
      "movements",
      "purchases",
      "sales",
      "stock",
    ]);
    expect(catalog.sales.dimensions.map((d) => d.key)).toContain("month");
    expect(catalog.sales.measures.find((m) => m.key === "margin")?.kind).toBe(
      "percent",
    );
    expect(catalog.stock.measures.map((m) => m.key)).not.toContain("revenue");
  });
});

describe("Saved views and export", () => {
  it("saves, replaces by name, lists and deletes views", async () => {
    const { svc } = setup();
    const definition = {
      dataset: "sales" as const,
      groupBy: ["month"],
      measures: ["revenue"],
    };
    let views = await run<ReportView[]>(svc, "reportViewSave", {
      name: "Выручка по месяцам",
      definition,
    });
    expect(views).toHaveLength(1);
    expect(views[0].definition).toMatchObject({
      dataset: "sales",
      chart: "table",
      limit: 500,
    });
    const first = views[0].id;
    views = await run<ReportView[]>(svc, "reportViewSave", {
      name: "Выручка по месяцам",
      definition: { ...definition, groupBy: ["category"] },
    });
    expect(views).toHaveLength(1);
    expect(views[0].definition.groupBy).toEqual(["category"]);
    expect(views[0].id).toBe(first);
    views = await run<ReportView[]>(svc, "reportViewSave", {
      name: "Остатки",
      definition: { dataset: "stock", groupBy: ["store"], measures: ["value"] },
    });
    expect(views.map((v) => v.name)).toEqual(["Выручка по месяцам", "Остатки"]);
    await expect(
      run(svc, "reportViewSave", {
        name: "Плохое",
        definition: { dataset: "stock", groupBy: ["day"], measures: ["qty"] },
      }),
    ).rejects.toThrow(/группировка/);
    views = await run<ReportView[]>(svc, "reportViewDelete", { id: first });
    expect(views.map((v) => v.name)).toEqual(["Остатки"]);
  });
  it("skips a damaged stored view instead of breaking the list", async () => {
    const { svc } = setup();
    svc.db.run(
      "INSERT INTO report_views(id,name,definition,created,updated) VALUES(?,?,?,?,?)",
      randomUUID(),
      "Сломанное",
      '{"dataset":"sales","groupBy":["удалённое поле"],"measures":["revenue"]}',
      new Date().toISOString(),
      new Date().toISOString(),
    );
    await run(svc, "reportViewSave", {
      name: "Рабочее",
      definition: { dataset: "stock", groupBy: [], measures: ["qty"] },
    });
    expect(
      (await run<ReportView[]>(svc, "reportViews", {})).map((v) => v.name),
    ).toEqual(["Рабочее"]);
  });
  it("exports a report with readable headers and a total row", async () => {
    const { svc, dir } = setup();
    const out = path.join(dir, "отчёт.csv");
    await run(
      svc,
      "reportExport",
      {
        definition: {
          dataset: "sales",
          groupBy: ["month"],
          measures: ["revenue", "margin", "qty"],
        },
      },
      out,
    );
    const lines = fs
      .readFileSync(out, "utf8")
      .replace(/^﻿/, "")
      .trim()
      .split(/\r?\n/)
      .map((l) => l.split(";"));
    expect(lines[0]).toEqual(["Месяц", "Выручка", "Маржа, %", "Количество"]);
    // CSV с «;» читается русским Excel: дробные числа пишутся с запятой (настройка csvDecimal, «авто»)
    expect(lines[1]).toEqual(["2026-01", "110", "45,45", "4"]);
    expect(lines.at(-1)).toEqual(["Итого", "200", "45", "7"]);
  });
  it("creates the views table in the latest schema", () => {
    const { svc } = setup();
    expect(
      svc.db.one("SELECT name FROM sqlite_master WHERE name='report_views'"),
    ).toBeTruthy();
  });
});
