import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";

// O1 (проход 2, 19.10.2026): «топ-10 товаров» и «категории» главного экрана считаются одной свёрткой позиций по товарам
// (раньше — двумя одинаковыми дорогими соединениями). Ожидания считаются независимо от SQL программы: данные порождаются
// здесь, в JavaScript, и свёртки по ним тоже считаются простыми циклами.
const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const svc of services.splice(0)) {
    svc.workflow.dispose();
    svc.db.close();
  }
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** Детерминированный генератор: тест воспроизводим. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}
type Doc = { id: string; kind: "sale" | "return"; store: string; created: string; lines: { product: string; qty: number; amount: number }[] };

async function build(seed: number, options: { sales: number; products: number }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-top-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const r = rng(seed);
  const stores = [0, 1, 2].map((i) => svc.ledger.saveStore({ name: "Точка " + i, address: "", contact: "", active: true }));
  const categories = ["Чай", "Кофе", "Сладости", ""]; // пустая категория = товар без категории (NULL)
  const names = new Map<string, string>();
  const categoryOf = new Map<string, string | null>();
  const products = Array.from({ length: options.products }, (_, i) => {
    const category = categories[i % categories.length];
    const p = svc.ledger.saveProduct({ sku: "T-" + i, name: i % 7 === 0 ? "Одинаковое имя" : "Товар " + String(i).padStart(3, "0"), category, unit: "pcs", cost: 5000, price: 9000, minimum: 0 });
    names.set(p.id, p.name);
    categoryOf.set(p.id, category || null);
    return p.id;
  });
  const docs: Doc[] = [];
  const start = Date.parse("2026-01-01T08:00:00Z");
  svc.db.transaction(() => {
    for (let i = 0; i < options.sales; i++) {
      const doc: Doc = {
        id: randomUUID(),
        kind: r() < 0.12 ? "return" : "sale",
        store: stores[Math.floor(r() * 3)].id,
        created: new Date(start + i * 3_600_000).toISOString(),
        lines: [],
      };
      const lineCount = 1 + Math.floor(r() * 3);
      for (let l = 0; l < lineCount; l++) doc.lines.push({ product: products[Math.floor(r() * products.length)], qty: 1000 * (1 + Math.floor(r() * 4)), amount: 100 * (50 + Math.floor(r() * 5)) });
      docs.push(doc);
      svc.db.run("INSERT INTO documents(id,kind,store,target,status,created,total,cost,discount,note,reference,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", doc.id, doc.kind, doc.store, null, "posted", doc.created, doc.lines.reduce((s, x) => s + x.amount, 0), 0, 0, "", null, doc.id);
      for (const line of doc.lines) svc.db.run("INSERT INTO lines(id,document,product,qty,amount,cost,discount,source) VALUES(?,?,?,?,?,?,?,?)", randomUUID(), doc.id, line.product, line.qty, line.amount, 0, 0, null);
    }
  });
  return { svc, stores, docs, names, categoryOf };
}
/** Свёртки считаются простыми циклами по порождённым данным, без SQL. */
function expected(docs: Doc[], names: Map<string, string>, categoryOf: Map<string, string | null>, filter: { store?: string; from?: string; to?: string }) {
  const perProduct = new Map<string, { qty: number; revenue: number }>();
  for (const d of docs) {
    if (filter.store && d.store !== filter.store) continue;
    if (filter.from && d.created < filter.from) continue;
    if (filter.to && d.created > filter.to) continue;
    const sign = d.kind === "sale" ? 1 : -1;
    for (const l of d.lines) {
      const cell = perProduct.get(l.product) ?? { qty: 0, revenue: 0 };
      cell.qty += sign * l.qty;
      cell.revenue += sign * l.amount;
      perProduct.set(l.product, cell);
    }
  }
  const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const top = [...perProduct].map(([id, v]) => ({ name: names.get(id)!, qty: v.qty, revenue: v.revenue })).sort((a, b) => b.revenue - a.revenue || byName(a, b)).slice(0, 10);
  const categories = new Map<string | null, number>();
  for (const [id, v] of perProduct) categories.set(categoryOf.get(id) ?? null, (categories.get(categoryOf.get(id) ?? null) ?? 0) + v.revenue);
  return { top, categories: [...categories].map(([name, revenue]) => ({ name: name ?? "—", revenue })).sort((a, b) => b.revenue - a.revenue || byName(a, b)) };
}

describe("топ-10 товаров и категории главного экрана", () => {
  it.each([[11, 25], [29, 14], [73, 60]])("совпадают с независимым расчётом: набор %i, %i товаров, все периоды и точки", async (seed, productCount) => {
    const { svc, stores, docs, names, categoryOf } = await build(seed, { sales: 500, products: productCount });
    const periods = [
      {},
      { store: stores[0].id },
      { store: stores[2].id, from: "2026-01-05T00:00:00.000Z", to: "2026-01-12T23:59:59.999Z" },
      { from: "2026-01-10T00:00:00.000Z" },
      { to: "2026-01-03T00:00:00.000Z" },
      { from: "2030-01-01T00:00:00.000Z" }, // пустой период: нет ни строк, ни категорий
    ];
    for (const p of periods) {
      const m = svc.analytics.metrics(p);
      const want = expected(docs, names, categoryOf, p);
      expect(m.top, JSON.stringify(p)).toEqual(want.top);
      expect(m.categories, JSON.stringify(p)).toEqual(want.categories);
      expect(m.top.length).toBeLessThanOrEqual(10);
    }
  });

  it("при равной выручке порядок определён названием, а повторный расчёт даёт тот же результат", async () => {
    const { svc } = await build(5, { sales: 200, products: 30 });
    const a = svc.analytics.metrics({});
    svc.db.run("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", "probe", "1"); // сбрасывает кэш
    const b = svc.analytics.metrics({});
    expect(b.top).toEqual(a.top);
    expect(b.categories).toEqual(a.categories);
    for (let i = 1; i < a.top.length; i++)
      if (a.top[i - 1].revenue === a.top[i].revenue) expect(a.top[i - 1].name <= a.top[i].name).toBe(true);
  });

  it("товар без продаж в списке не появляется, возврат уменьшает выручку и количество, пустая категория показывается как «—»", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-top-small-"));
    dirs.push(dir);
    const svc = new Service(dir);
    services.push(svc);
    const store = svc.ledger.saveStore({ name: "Точка", address: "", contact: "", active: true });
    const tea = svc.ledger.saveProduct({ sku: "S-1", name: "Чай", category: "Чай", unit: "pcs", cost: 100, price: 200, minimum: 0 });
    const coffee = svc.ledger.saveProduct({ sku: "S-2", name: "Кофе", category: "", unit: "pcs", cost: 100, price: 200, minimum: 0 });
    svc.ledger.saveProduct({ sku: "S-3", name: "Без продаж", category: "Чай", unit: "pcs", cost: 100, price: 200, minimum: 0 });
    const doc = (kind: string, id: string, lines: [string, number, number][]) => {
      svc.db.run("INSERT INTO documents(id,kind,store,target,status,created,total,cost,discount,note,reference,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", id, kind, store.id, null, "posted", "2026-03-01T10:00:00.000Z", 0, 0, 0, "", null, id);
      for (const [product, qty, amount] of lines) svc.db.run("INSERT INTO lines(id,document,product,qty,amount,cost,discount,source) VALUES(?,?,?,?,?,?,?,?)", randomUUID(), id, product, qty, amount, 0, 0, null);
    };
    doc("sale", randomUUID(), [[tea.id, 3000, 30000], [coffee.id, 1000, 5000]]);
    doc("return", randomUUID(), [[tea.id, 1000, 10000]]);
    const m = svc.analytics.metrics({});
    expect(m.top).toEqual([
      { name: "Чай", qty: 2000, revenue: 20000 },
      { name: "Кофе", qty: 1000, revenue: 5000 },
    ]);
    expect(m.categories).toEqual([
      { name: "Чай", revenue: 20000 },
      { name: "—", revenue: 5000 },
    ]);
  });
});
