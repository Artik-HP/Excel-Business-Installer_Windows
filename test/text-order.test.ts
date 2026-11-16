import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { sortKey } from "../src/core/text-order";
import { Service } from "../src/core/service";

// Регрессия независимого аудита 18.10.2026: SQLite сортировал названия двоично, и списки выглядели так:
// «Banana, Zebra, apple, Ёлка, Єнот, Банан, Яблоко, абрикос, ананас, Ґанок».
const byKey = (names: string[]) => [...names].sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0));

describe("ключ сортировки названий", () => {
  it("не зависит от регистра", () => {
    expect(sortKey("Яблоко")).toBe(sortKey("яблоко"));
    expect(sortKey("ÉCOLE")).toBe(sortKey("école"));
    expect(sortKey("ПРОВЕРКА ЁЛКИ")).toBe(sortKey("проверка ёлки"));
  });
  it("ставит русские и украинские буквы на свои места", () => {
    const expected = ["Абрикос", "ананас", "Банан", "Вишня", "гриб", "Ґанок", "Дыня", "Еда", "ежевика", "Єнот", "Ёлка", "Жук", "Зима", "Игла", "игрушка", "Їжак", "Йогурт", "Кофе", "Яблоко"];
    expect(byKey([...expected].reverse())).toEqual(expected);
    expect(byKey([...expected].sort(() => 0.5 - Math.random()))).toEqual(expected);
  });
  it("латиница стоит раньше кириллицы, цифры и знаки — раньше букв", () => {
    expect(byKey(["Яблоко", "Zebra", "apple", "Banana", "1 шт", "(набор)"])).toEqual(["(набор)", "1 шт", "apple", "Banana", "Zebra", "Яблоко"]);
  });
  it("числа внутри названия сравниваются по значению", () => {
    expect(byKey(["Товар 100", "Товар 2", "Товар 10", "Товар 1"])).toEqual(["Товар 1", "Товар 2", "Товар 10", "Товар 100"]);
    expect(byKey(["SKU-10", "SKU-9", "sku-100"])).toEqual(["SKU-9", "SKU-10", "sku-100"]);
  });
  it("латинские буквы с диакритикой стоят рядом с основной буквой", () => {
    expect(byKey(["zebra", "éclair", "eagle", "Äpfel", "apple"])).toEqual(["Äpfel", "apple", "eagle", "éclair", "zebra"]);
    expect(byKey(["zebra", "éclair", "eagle", "ant"])).toEqual(["ant", "eagle", "éclair", "zebra"]);
  });
  it("не падает на пустых, нестроковых и необычных значениях", () => {
    expect(sortKey(null)).toBe("");
    expect(sortKey(undefined)).toBe("");
    expect(sortKey(42)).toBe("");
    expect(sortKey("")).toBe("");
    expect(() => sortKey("😀 товар " + "9".repeat(80) + " \u0000 ℌ ﬁ")).not.toThrow();
    expect(sortKey("9".repeat(80)).length).toBe(80);
  });
});

describe("списки приложения идут в алфавитном порядке", () => {
  const dirs: string[] = [];
  const services: Service[] = [];
  afterEach(() => {
    for (const s of services.splice(0)) {
      s.workflow.dispose();
      s.db.close();
    }
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  const names = ["Яблоко", "абрикос", "Банан", "ананас", "Ёлка", "ежевика", "Еда", "Жук", "Єнот", "Ґанок", "apple", "Zebra", "Banana"];
  const expected = ["apple", "Banana", "Zebra", "абрикос", "ананас", "Банан", "Ґанок", "Еда", "ежевика", "Єнот", "Ёлка", "Жук", "Яблоко"];

  it("товары, точки, поставщики, категории, остатки и отчёты", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-order-"));
    dirs.push(dir);
    const svc = new Service(dir);
    services.push(svc);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
    const store = await x("storeSave", { name: "Магазин" });
    for (const n of names) {
      await x("storeSave", { name: "Точка " + n });
      await x("supplierSave", { name: n, contact: "" });
    }
    const products = [];
    for (const [i, n] of names.entries()) products.push(await x("productSave", { sku: "S-" + (i + 1), name: n, category: n, price: 100, cost: 50 }));
    await x("post", { id: randomUUID(), kind: "receipt", store: store.id, lines: products.map((p) => ({ product: p.id, qty: 1000 })) });
    const snap = await x("snapshot", {});
    expect(snap.products.map((p: { name: string }) => p.name)).toEqual(expected);
    expect(snap.categories).toEqual(expected);
    expect(snap.suppliers.map((s: { name: string }) => s.name)).toEqual(expected);
    expect(snap.stores.map((s: { name: string }) => s.name)).toEqual(["Магазин", ...expected.map((n) => "Точка " + n)]);
    expect(snap.balances.map((b: { name: string }) => b.name)).toEqual(expected);
    // выгрузка «Склад» и каталог идут в том же порядке
    const stock = svc.analytics.report("stock", {});
    expect(stock.rows.filter((r) => r[0] === "Магазин").map((r) => r[2])).toEqual(expected);
    expect(svc.analytics.report("catalog", {}).rows.map((r) => r[1])).toEqual(expected);
    // сортировка по артикулу — естественная: S-2 раньше S-10
    const bySku = await x("snapshot", { sort: "sku" });
    expect(bySku.products.map((p: { sku: string }) => p.sku)).toEqual(Array.from({ length: names.length }, (_, i) => "S-" + (i + 1)));
    // по цене сортировка прежняя
    const byPrice = await x("snapshot", { sort: "price" });
    expect(byPrice.products).toHaveLength(names.length);
  });
});
