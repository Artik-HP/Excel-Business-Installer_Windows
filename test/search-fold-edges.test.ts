import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { foldQuery, likePattern, matchesSearch, searchFold } from "../src/shared/search-fold";
import * as coreFold from "../src/core/search-fold";
import { Service } from "../src/core/service";

// Крайние случаи единого поиска (F12): регистр, «е»/«ё», украинские буквы, пробелы, цифры, нормализация Unicode.
describe("единый алгоритм поиска", () => {
  it("ядро и окно используют один и тот же алгоритм", () => {
    expect(coreFold.searchFold).toBe(searchFold);
    expect(coreFold.likePattern).toBe(likePattern);
  });
  it("«чай черный» находит «Чай чёрный» в обе стороны и без учёта регистра", () => {
    expect(matchesSearch("Чай чёрный", "чай черный")).toBe(true);
    expect(matchesSearch("Чай черный", "ЧАЙ ЧЁРНЫЙ")).toBe(true);
    expect(matchesSearch("ЁЛКА", "елка")).toBe(true);
  });
  it("украинские буквы не смешиваются с русскими, смешиваются только «е» и «ё»", () => {
    expect(searchFold("ЇжакІЄҐ")).toBe("їжакіє" + "ґ");
    expect(matchesSearch("Їжак", "ежак")).toBe(false);
    expect(matchesSearch("Київ", "кивив")).toBe(false);
    expect(matchesSearch("Ґанок", "ганок")).toBe(false);
    expect(matchesSearch("Єнот", "енот")).toBe(false);
    expect(matchesSearch("Іграшка", "играшка")).toBe(false);
    expect(matchesSearch("Мій", "мии")).toBe(false);
    expect(matchesSearch("Київ", "київ")).toBe(true);
  });
  it("поиск по части слова и по цифрам", () => {
    expect(matchesSearch("Чай чёрный байховый 100 г", "хов")).toBe(true);
    expect(matchesSearch("Чай чёрный байховый 100 г", "100 г")).toBe(true);
    expect(matchesSearch("Товар 10", "товар 1")).toBe(true);
    expect(matchesSearch("Товар 10", "товар 2")).toBe(false);
    expect(matchesSearch("Чай", "")).toBe(true);
  });
  it("пробелы по краям отбрасываются, серии пробелов внутри запроса сжимаются", () => {
    expect(foldQuery("  Чай   ЧЁРНЫЙ \n")).toBe("чай черный");
    expect(likePattern("  Чай   ЧЁРНЫЙ ")).toBe("%чай черный%");
    expect(matchesSearch("Чай чёрный", "  чай   черный ")).toBe(true);
    expect(likePattern("   ")).toBe("%%");
  });
  it("служебные символы LIKE ищутся как обычные", () => {
    expect(likePattern("50%")).toBe("%50\\%%");
    expect(likePattern("а_б")).toBe("%а\\_б%");
    expect(likePattern("a\\b")).toBe("%a\\\\b%");
  });
  it("нормализация Unicode: разложенные и совместимые формы", () => {
    // «е» + комбинирующая диэрезис = «ё»
    expect(searchFold("Ёлка")).toBe("елка");
    expect(matchesSearch("Ёлка", "ёлка")).toBe(true);
    // полноширинные латинские буквы и лигатуры
    expect(searchFold("ＳＡＬＥ ﬁle")).toBe("sale file");
  });
});

describe("поиск в службе: пробелы по краям и регистр", () => {
  const dirs: string[] = [];
  const services: Service[] = [];
  afterEach(() => {
    for (const s of services.splice(0)) {
      s.workflow.dispose();
      s.db.close();
    }
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  it("запрос с лишними пробелами находит товар в каталоге, остатках и командах", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-fold-edge-"));
    dirs.push(dir);
    const svc = new Service(dir);
    services.push(svc);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
    const store = await x("storeSave", { name: "Магазин" });
    const tea = await x("productSave", { sku: "T-1", name: "Чай чёрный байховый", price: 100, cost: 50 });
    await x("productSave", { sku: "T-2", name: "Їжак іграшковий", price: 100, cost: 50 });
    await x("post", { id: crypto.randomUUID(), kind: "receipt", store: store.id, lines: [{ product: tea.id, qty: 1000 }] });
    for (const query of ["  чай   черный  ", "ЧАЙ ЧЁРНЫЙ", "байхов", "t-1"]) {
      const snap = await x("snapshot", { search: query });
      expect(snap.products.map((p: { sku: string }) => p.sku)).toEqual(["T-1"]);
      expect(snap.balances.map((b: { sku: string }) => b.sku)).toEqual(["T-1"]);
    }
    expect((await x("snapshot", { search: "ежак" })).products).toEqual([]);
    expect((await x("snapshot", { search: "їжак" })).products.map((p: { sku: string }) => p.sku)).toEqual(["T-2"]);
    expect(await x("telegramRead", { command: "stock", search: "  черный " })).toContain("T-1");
  });

  it("партии и сравнение цен поставщиков находят «ё» по «е» и терпят пробелы", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-fold-lots-"));
    dirs.push(dir);
    const svc = new Service(dir);
    services.push(svc);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
    const store = await x("storeSave", { name: "Магазин" });
    const honey = await x("productSave", { sku: "H-1", name: "Мёд липовый", price: 100, cost: 50 });
    const sugar = await x("productSave", { sku: "S-1", name: "Сахар", price: 100, cost: 50 });
    await x("post", {
      id: crypto.randomUUID(),
      kind: "receipt",
      store: store.id,
      lines: [
        { product: honey.id, qty: 3000, batch: { code: "Партия-Ёлка", serials: [] } },
        { product: sugar.id, qty: 3000, batch: { code: "Партия-Сахар", serials: [] } },
      ],
    });
    const lots = async (search: string) =>
      (await x("lotBalances", { search })).map((l: { code: string }) => l.code);
    expect(await lots("партия-елка")).toEqual(["Партия-Ёлка"]);
    expect(await lots("  ПАРТИЯ-ЁЛКА ")).toEqual(["Партия-Ёлка"]);
    expect(await lots("мед")).toEqual(["Партия-Ёлка"]);
    expect(await lots("нет такой")).toEqual([]);
    // сравнение цен: у товара должны быть два предложения поставщиков
    for (const [i, name] of ["Первый", "Второй"].entries()) {
      const supplier = await x("supplierSave", { name, contact: "" });
      await x("productSupplierSave", { product: honey.id, supplier: supplier.id, code: "H" + i, price: 1000 + i * 100, moq: 0, pack: 0, leadDays: 0, note: "", primary: i === 0 });
    }
    const compare = async (search: string) =>
      (await x("priceCompare", { search })).map((r: { sku: string }) => r.sku);
    expect(await compare("мед")).toEqual(["H-1"]);
    expect(await compare("  Мёд   липовый ")).toEqual(["H-1"]);
    expect(await compare("сахар")).toEqual([]);
  });
});
