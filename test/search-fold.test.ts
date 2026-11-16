import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { searchFold } from "../src/core/search-fold";
import { Service } from "../src/core/service";

// Регрессия независимого аудита 18.10.2026: поиск по каталогу различал «е» и «ё», хотя русскоязычные
// пользователи пишут «черный», «зеленый», «мед»; сопоставление прайс-листов и помощник «ё» уже сворачивали.
describe("свёртка текста для поиска", () => {
  it("приводит к нижнему регистру, склеивает «е» и «ё», нормализует совместимые формы", () => {
    expect(searchFold("ЧАЙ ЗЕЛЁНЫЙ")).toBe("чай зеленый");
    expect(searchFold("Ёж")).toBe("еж");
    expect(searchFold("ｓａｌｅ")).toBe("sale");
    expect(searchFold("Їжак")).toBe("їжак");
  });
});

describe("поиск по каталогу, остаткам, отчётам и командам бота", () => {
  const dirs: string[] = [];
  const services: Service[] = [];
  afterEach(() => {
    for (const s of services.splice(0)) {
      s.workflow.dispose();
      s.db.close();
    }
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  it("запрос с «е» находит названия с «ё» и наоборот", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-fold-"));
    dirs.push(dir);
    const svc = new Service(dir);
    services.push(svc);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
    const store = await x("storeSave", { name: "Магазин" });
    const green = await x("productSave", { sku: "TEA-1", name: "Чай зелёный", price: 100, cost: 50 });
    const honey = await x("productSave", { sku: "HON-1", name: "Мёд липовый", price: 100, cost: 50 });
    await x("productSave", { sku: "SUG-1", name: "Сахар", price: 100, cost: 50 });
    await x("post", { id: randomUUID(), kind: "receipt", store: store.id, lines: [{ product: green.id, qty: 5000 }, { product: honey.id, qty: 2000 }] });
    const names = (list: { name: string }[]) => list.map((p) => p.name);

    expect(names((await x("snapshot", { search: "зеленый" })).products)).toEqual(["Чай зелёный"]);
    expect(names((await x("snapshot", { search: "ЗЕЛЁНЫЙ" })).products)).toEqual(["Чай зелёный"]);
    expect(names((await x("snapshot", { search: "мед" })).products)).toEqual(["Мёд липовый"]);
    expect(names(await x("productSearch", { search: "мед" }))).toEqual(["Мёд липовый"]);
    expect(names((await x("snapshot", { search: "зеленый" })).balances)).toEqual(["Чай зелёный"]);
    // конструктор отчётов
    const report = (await x("reportRun", { definition: { dataset: "stock", groupBy: ["product"], measures: ["qty"], filters: { search: "мед" } } })) as { rows: (string | number | null)[][] };
    expect(report.rows.map((r) => r[0])).toEqual(["Мёд липовый"]);
    // команда бота /stock
    expect(await x("telegramRead", { command: "stock", search: "мед" })).toContain("Мёд липовый");
    expect(await x("telegramRead", { command: "stock", search: "мед" })).not.toContain("Чай");
    // служебные символы по-прежнему ищутся как обычные
    expect((await x("snapshot", { search: "%" })).products).toEqual([]);
  });
});
