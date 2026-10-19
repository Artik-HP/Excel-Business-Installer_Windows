import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { sortKey } from "../src/core/text-order";
import { Service } from "../src/core/service";

// Крайние случаи ключа сортировки (F11): пустые значения, пробелы, смешанные строки, одинаковые ключи.
const order = (names: string[]) =>
  [...names].sort((a, b) => {
    const x = sortKey(a);
    const y = sortKey(b);
    return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
  });

describe("крайние случаи ключа сортировки", () => {
  it("пустое значение и пробелы идут первыми и не ломают порядок остальных", () => {
    expect(sortKey("")).toBe("");
    expect(sortKey("   ")).toBe("");
    expect(order(["Чай", "", "  ", "Абрикос"])).toEqual(["", "  ", "Абрикос", "Чай"]);
  });
  it("пробелы по краям и серии пробелов не влияют на порядок", () => {
    expect(sortKey("  Чай   зелёный ")).toBe(sortKey("Чай зелёный"));
    expect(order([" Яблоко", "Банан", "\tАбрикос"])).toEqual(["\tАбрикос", "Банан", " Яблоко"]);
  });
  it("смешанные строки: цифры, латиница и кириллица в одном названии", () => {
    expect(order(["Кабель 10 м", "Кабель 2 м", "Кабель USB-C 1 м", "кабель usb-c 10 м", "Cable 5"])).toEqual([
      "Cable 5",
      "Кабель 2 м",
      "Кабель 10 м",
      "Кабель USB-C 1 м",
      "кабель usb-c 10 м",
    ]);
    expect(order(["A10", "a2", "A1", "a20"])).toEqual(["A1", "a2", "A10", "a20"]);
    expect(order(["Товар 007", "Товар 7", "Товар 08"])).toEqual(["Товар 007", "Товар 7", "Товар 08"]);
  });
  it("одинаковые ключи упорядочиваются предсказуемо по исходной строке", () => {
    expect(sortKey("Яблоко")).toBe(sortKey("яблоко"));
    expect(order(["яблоко", "Яблоко", "ЯБЛОКО"])).toEqual(["ЯБЛОКО", "Яблоко", "яблоко"]);
    expect(order(["яблоко", "ЯБЛОКО", "Яблоко"])).toEqual(["ЯБЛОКО", "Яблоко", "яблоко"]);
  });
  it("порядок букв Е, Ё, Є и Ґ закреплён: г < ґ < д, е < є < ё < ж, и < і < ї < й", () => {
    expect(order(["ж", "ё", "є", "е", "д", "ґ", "г", "й", "ї", "і", "и"])).toEqual(["г", "ґ", "д", "е", "є", "ё", "ж", "и", "і", "ї", "й"]);
  });
  it("очень длинные числа и длинные строки не вызывают ошибок", () => {
    expect(order(["9".repeat(60), "9".repeat(59)])).toEqual(["9".repeat(59), "9".repeat(60)]);
    expect(() => sortKey("я".repeat(100000))).not.toThrow();
  });
});

describe("в списках приложения порядок воспроизводим", () => {
  const dirs: string[] = [];
  const services: Service[] = [];
  afterEach(() => {
    for (const s of services.splice(0)) {
      s.workflow.dispose();
      s.db.close();
    }
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  it("одинаковые по ключу названия выдаются в одном и том же порядке при каждом запросе и на каждой странице", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-order-edge-"));
    dirs.push(dir);
    const svc = new Service(dir);
    services.push(svc);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
    const names = ["яблоко", "Яблоко", "ЯБЛОКО", "Чай 10", "Чай 9", "Чай 100", "ёж", "Еж", "еда"];
    for (const [i, n] of names.entries()) await x("productSave", { sku: "E-" + String(i).padStart(2, "0"), name: n, price: 100, cost: 50 });
    const first = (await x("snapshot", {})).products.map((p: { sku: string }) => p.sku);
    for (let k = 0; k < 3; k++) expect((await x("snapshot", {})).products.map((p: { sku: string }) => p.sku)).toEqual(first);
    // порядок названий: еда < Еж/ёж (е < ё) < Чай 9 < Чай 10 < Чай 100 < яблоко-варианты
    const names2 = (await x("snapshot", {})).products.map((p: { name: string }) => p.name);
    expect(names2.slice(0, 3)).toEqual(["еда", "Еж", "ёж"]);
    expect(names2.slice(3, 6)).toEqual(["Чай 9", "Чай 10", "Чай 100"]);
    expect(names2.slice(6)).toEqual(["ЯБЛОКО", "Яблоко", "яблоко"]);
  });

  it("сценарии автоматизации, сохранённые отчёты и шаблоны торговых правил идут по алфавиту", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-order-lists-"));
    dirs.push(dir);
    const svc = new Service(dir);
    services.push(svc);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
    const names = ["яблоки ежедневно", "Банан", "ёлка", "Еда", "Апельсины", "Zeta", "alpha"];
    const expected = ["alpha", "Zeta", "Апельсины", "Банан", "Еда", "ёлка", "яблоки ежедневно"];
    for (const name of names)
      await x("workflowSave", {
        workflow: { name, enabled: false, trigger: { kind: "manual" }, steps: [{ id: randomUUID(), kind: "notify", message: "Готово" }] },
      });
    expect((await x("workflowList", {})).map((w: { name: string }) => w.name)).toEqual(expected);
    for (const name of names)
      await x("reportViewSave", { name, definition: { dataset: "sales", groupBy: ["month"], measures: ["revenue"] } });
    expect((await x("reportViews", {})).map((v: { name: string }) => v.name)).toEqual(expected);
    const recipe = {
      version: 1,
      mapping: { sku: "SKU", store: "Store", stock: "Stock" },
      blankNumbers: "reject",
      rules: [{ name: "Правило", mode: "deficit", sources: ["A"], targets: ["B"], minimum: 0, targetStock: 5, pack: 1 }],
    };
    for (const name of names) await x("tradeTemplateSave", { name, recipe });
    expect((await x("tradeTemplates", {})).map((t: { name: string }) => t.name)).toEqual(expected);
  });

  it("печатный прайс-лист идёт по категории и названию без учёта регистра и с «ё» на своём месте", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-order-doc-"));
    dirs.push(dir);
    const svc = new Service(dir);
    services.push(svc);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
    const rows = [
      ["Яблоки", "яблоко красное"],
      ["Яблоки", "Яблоко зелёное"],
      ["Овощи", "морковь"],
      ["Овощи", "Огурец"],
      ["Фрукты", "Ёжевика"],
      ["Фрукты", "Ежевика садовая"],
    ];
    for (const [i, [category, name]] of rows.entries()) await x("productSave", { sku: "P-" + i, name, category, price: 100 + i, cost: 50 });
    const built = await x("docBuild", { source: { kind: "priceList", priceKind: "retail", inStockOnly: false, barcode: false }, lang: "ru" });
    const table = built.model.blocks.find((b: { type: string }) => b.type === "table").table;
    const cell = (c: string | { text: string }) => (typeof c === "string" ? c : c.text);
    const printed = table.rows.map((r: (string | { text: string })[]) => `${cell(r[3])}: ${cell(r[2])}`);
    expect(printed).toEqual([
      "Овощи: морковь",
      "Овощи: Огурец",
      "Фрукты: Ежевика садовая",
      "Фрукты: Ёжевика",
      "Яблоки: Яблоко зелёное",
      "Яблоки: яблоко красное",
    ]);
  });
});
