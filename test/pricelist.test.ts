import { describe, it, expect, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";
import { Database } from "../src/core/database";
import type {
  ExchangeRateRow,
  MarkupRuleRow,
  PricelistPage,
  PricelistProfile,
  PricelistRollbackResult,
  PricelistRow,
  PricelistRun,
  PricelistSummary,
  PricelistTab,
} from "../src/shared/pricelist";
import type { PriceHistoryRow } from "../src/shared/stock";
import type { IntegrityReport } from "../src/shared/system";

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

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-pl-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const l = svc.ledger;
  const alpha = l.saveSupplier({ name: "Альфа", contact: "" });
  const beta = l.saveSupplier({ name: "Бета", contact: "", currency: "USD" });
  const tea = l.saveProduct({
    sku: "T-1",
    name: "Чай чёрный крупнолистовой 100 г",
    category: "Чай",
    barcode: "4820000000019",
    cost: 1000,
    price: 2000,
    supplier: alpha.id,
  });
  const coffee = l.saveProduct({
    sku: "C-1",
    name: "Кофе зерновой 1 кг",
    category: "Кофе",
    barcode: "4820000000026",
    cost: 5000,
    price: 8000,
    supplier: alpha.id,
  });
  const sugar = l.saveProduct({
    sku: "S-1",
    name: "Сахар песок 1 кг",
    cost: 400,
    price: 700,
  });
  const cocoa = l.saveProduct({
    sku: "K-1",
    name: "Какао порошок 200 г",
    cost: 2000,
    price: 3000,
  });
  const offer = (
    product: string,
    supplier: string,
    code: string,
    price: number,
  ) =>
    l.saveProductSupplier({
      product,
      supplier,
      code,
      price,
      moq: 0,
      pack: 0,
      leadDays: 0,
      note: "",
      primary: false,
    });
  offer(tea.id, alpha.id, "A-TEA", 1000);
  offer(coffee.id, alpha.id, "A-COF", 5000);
  offer(sugar.id, alpha.id, "A-SUG", 400);
  return { dir, svc, l, alpha, beta, tea, coffee, sugar, cocoa };
}
type Ctx = ReturnType<typeof setup>;
const headers = ["Код", "Штрихкод", "Название", "Цена"];
const mapping = {
  code: "Код",
  barcode: "Штрихкод",
  name: "Название",
  price: "Цена",
  currency: "",
  moq: "",
  pack: "",
};
async function file(c: Ctx, rows: (string | number)[][], heads = headers) {
  const f = path.join(c.dir, `прайс-${randomUUID()}.xlsx`);
  await c.svc.excel.write(f, heads, rows);
  const p = await c.svc.excel.open(f);
  return { token: p.token, sheet: p.sheets[0].name };
}
async function analyze(
  c: Ctx,
  rows: (string | number)[][],
  options: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) {
  const f = await file(c, rows);
  return run<PricelistPage>(c.svc, "pricelistAnalyze", {
    supplier: c.alpha.id,
    ...f,
    mapping,
    options,
    ...extra,
  });
}
const tab = (c: Ctx, id: string, t: PricelistTab, search = "") =>
  run<PricelistPage>(c.svc, "pricelistRows", { id, tab: t, search });
const byCode = (rows: PricelistRow[]) =>
  Object.fromEntries(rows.map((r) => [r.code || r.name, r]));
const apply = (c: Ctx, id: string) =>
  run<PricelistRun>(c.svc, "pricelistApply", { id, confirm: true });
const decide = (
  c: Ctx,
  id: string,
  rows: { row: number; decision?: string; product?: string | null }[],
) => run<PricelistSummary>(c.svc, "pricelistDecide", { id, rows });

describe("Matching rows of a price list to the catalogue", () => {
  it("recognises products by supplier code, barcode and SKU and shows the price change", async () => {
    const c = setup();
    const page = await analyze(c, [
      ["A-TEA", "", "Чай чёрный", 11],
      ["", "4820000000026", "Кофе (другое название)", 52],
      ["S-1", "", "Сахар", 4],
      ["X-9", "", "Совсем новый товар", 7],
      ["B-1", "", "Битая цена", "abc"],
      ["A-TEA", "", "Чай чёрный", 12],
    ]);
    const all = [
      ...(await tab(c, page.summary.id, "changes")).rows,
      ...(await tab(c, page.summary.id, "unchanged")).rows,
      ...(await tab(c, page.summary.id, "new")).rows,
      ...(await tab(c, page.summary.id, "errors")).rows.filter(
        (r) => r.status === "error",
      ),
    ];
    const rows = byCode(all);
    // по коду поставщика
    expect(rows["A-TEA"]).toMatchObject({
      status: "exact",
      method: "supplierCode",
      oldPrice: 1000,
      price: 1100,
      changePercent: 10,
      decision: "apply",
      row: 2,
    });
    expect(rows["A-TEA"].product?.sku).toBe("T-1");
    // по штрихкоду, название в файле другое
    expect(rows["Кофе (другое название)"]).toMatchObject({
      status: "exact",
      method: "barcode",
      oldPrice: 5000,
      price: 5200,
      changePercent: 4,
    });
    // по артикулу каталога, цена не изменилась
    expect(rows["S-1"]).toMatchObject({
      status: "exact",
      method: "sku",
      flags: ["unchanged"],
      decision: "skip",
    });
    // нет в каталоге
    expect(rows["X-9"]).toMatchObject({
      status: "new",
      decision: "skip",
      product: null,
    });
    // ошибка с номером строки файла
    expect(rows["B-1"]).toMatchObject({ status: "error", row: 6 });
    expect(rows["B-1"].message).toMatch(/Нет цены/);
    // повтор строки
    const dup = (await tab(c, page.summary.id, "errors")).rows.find(
      (r) => r.status === "duplicate",
    )!;
    expect(dup).toMatchObject({ row: 7, decision: "skip" });
    expect(page.summary.totals).toMatchObject({
      rows: 6,
      changed: 2,
      unchanged: 1,
      errors: 2,
      increase: 2,
      selected: 2,
    });
  });
  it("never applies a fuzzy match by itself, and remembers the buyer's choice", async () => {
    const c = setup();
    const row = ["", "", "Чай черный крупнолистовой 100г", 11];
    const first = await analyze(c, [row]);
    const review = [
      ...(await tab(c, first.summary.id, "review")).rows,
      ...(await tab(c, first.summary.id, "new")).rows,
    ][0];
    expect(review.status).not.toBe("exact");
    expect(review.decision).toBe("skip");
    // подтверждаем вручную: выбранный товар и решение «применить»
    await decide(c, first.summary.id, [{ row: review.row, product: c.tea.id }]);
    const picked = (await tab(c, first.summary.id, "changes")).rows[0];
    expect(picked).toMatchObject({
      status: "exact",
      method: "manual",
      decision: "apply",
      oldPrice: 1000,
      price: 1100,
    });
    await apply(c, first.summary.id);
    expect(
      c.svc.db.one<{ price: number }>(
        "SELECT price FROM product_suppliers WHERE product=? AND supplier=?",
        c.tea.id,
        c.alpha.id,
      )?.price,
    ).toBe(1100);
    expect(c.svc.db.one("SELECT 1 x FROM product_aliases")).toBeTruthy();
    // в следующем прайсе та же строка находится сама
    const again = await analyze(c, [
      ["", "", "Чай черный крупнолистовой 100г", 12],
    ]);
    const next = (await tab(c, again.summary.id, "changes")).rows[0];
    expect(next).toMatchObject({
      status: "exact",
      method: "supplierCode",
      decision: "apply",
      oldPrice: 1100,
      price: 1200,
    });
  });
  it("lets the buyer drop a suggested match and treat the row as new", async () => {
    const c = setup();
    const page = await analyze(c, [["", "", "Какао порошок 200 грамм", 30]]);
    const row = [
      ...(await tab(c, page.summary.id, "review")).rows,
      ...(await tab(c, page.summary.id, "new")).rows,
    ][0];
    await decide(c, page.summary.id, [{ row: row.row, product: null }]);
    const after = (await tab(c, page.summary.id, "new")).rows[0];
    expect(after).toMatchObject({
      status: "new",
      product: null,
      decision: "skip",
    });
  });
  it("lists the supplier's products that are absent from the file", async () => {
    const c = setup();
    const page = await analyze(c, [["A-TEA", "", "Чай", 10]]);
    const missing = await tab(c, page.summary.id, "missing");
    expect(missing.rows.map((r) => r.product?.sku).sort()).toEqual([
      "C-1",
      "S-1",
    ]);
    expect(missing.rows.find((r) => r.product?.sku === "C-1")).toMatchObject({
      status: "missing",
      oldPrice: 5000,
      code: "A-COF",
      row: 0,
    });
    expect(page.summary.totals.missing).toBe(2);
  });
  it("pages and searches the rows", async () => {
    const c = setup();
    const rows = Array.from({ length: 30 }, (_, i) => [
      `N-${i}`,
      "",
      `Новинка ${i}`,
      10 + i,
    ]);
    const page = await analyze(c, rows);
    const first = await run<PricelistPage>(c.svc, "pricelistRows", {
      id: page.summary.id,
      tab: "new",
      limit: 10,
    });
    expect(first.total).toBe(30);
    expect(first.rows).toHaveLength(10);
    const found = await tab(c, page.summary.id, "new", "новинка 7");
    expect(found.rows.map((r) => r.code)).toEqual(["N-7"]);
  });
});

describe("Currency conversion", () => {
  async function rates(c: Ctx) {
    await run(c.svc, "rateSave", {
      currency: "USD",
      day: "2026-10-01",
      rate: 41_500_000,
    });
    await run(c.svc, "rateSave", {
      currency: "USD",
      day: "2026-10-10",
      rate: 42_000_000,
    });
  }
  it("uses the latest rate on or before the chosen date", async () => {
    const c = setup();
    await rates(c);
    const at = async (rateDate: string) => {
      const page = await analyze(c, [["A-TEA", "", "Чай", "10.00"]], {
        currency: "USD",
        rateDate,
      });
      return {
        row: (await tab(c, page.summary.id, "changes")).rows[0],
        summary: page.summary,
      };
    };
    const oct12 = await at("2026-10-12");
    expect(oct12.row.price).toBe(42_000); // 10 USD × 42,00
    expect(oct12.summary).toMatchObject({
      currency: "USD",
      rate: 42_000_000,
      rateSource: "table",
    });
    expect((await at("2026-10-05")).row.price).toBe(41_500);
  });
  it("marks rows as errors when there is no rate, and accepts a manual rate", async () => {
    const c = setup();
    await rates(c);
    const none = await analyze(c, [["A-TEA", "", "Чай", 10]], {
      currency: "USD",
      rateDate: "2026-09-01",
    });
    const errors = (await tab(c, none.summary.id, "errors")).rows;
    expect(errors[0].message).toMatch(/Нет курса USD/);
    const manual = await analyze(c, [["A-TEA", "", "Чай", 10]], {
      currency: "USD",
      rateDate: "2026-09-01",
      rate: 40_000_000,
    });
    expect((await tab(c, manual.summary.id, "changes")).rows[0].price).toBe(
      40_000,
    );
    expect(manual.summary.rateSource).toBe("manual");
  });
  it("takes the currency from the supplier card and keeps the base currency at rate 1", async () => {
    const c = setup();
    await rates(c);
    // карточка поставщика «Бета» — USD, поэтому курс берётся из таблицы
    const f = await file(c, [["B-1", "", "Новый", "3.2"]]);
    const page = await run<PricelistPage>(c.svc, "pricelistAnalyze", {
      supplier: c.beta.id,
      ...f,
      mapping,
      options: { rateDate: "2026-10-12" },
    });
    expect(page.summary.currency).toBe("USD");
    expect((await tab(c, page.summary.id, "new")).rows[0].price).toBe(13_440);
    // базовая валюта: курс 1, ничего не пересчитывается
    const base = await analyze(c, [["A-TEA", "", "Чай", "10,50"]]);
    expect(base.summary).toMatchObject({ rate: 1_000_000, rateSource: "base" });
    expect((await tab(c, base.summary.id, "changes")).rows[0].price).toBe(1050);
  });
  it("reads a currency column per row and keeps fractional prices exact", async () => {
    const c = setup();
    await rates(c);
    const f = await file(
      c,
      [
        ["A-TEA", "", "Чай", "12.3456", "USD"],
        ["A-COF", "", "Кофе", "60", "грн"],
        ["A-SUG", "", "Сахар", "5", "EUR"],
        ["", "", "Странная", "5", "тугрик"],
      ],
      [...headers, "Валюта"],
    );
    const page = await run<PricelistPage>(c.svc, "pricelistAnalyze", {
      supplier: c.alpha.id,
      ...f,
      mapping: { ...mapping, currency: "Валюта" },
      options: { rateDate: "2026-10-01" },
    });
    const rows = byCode([
      ...(await tab(c, page.summary.id, "changes")).rows,
      ...(await tab(c, page.summary.id, "errors")).rows,
    ]);
    // 12,3456 USD × 41,5 = 512,3424 → 512,34
    expect(rows["A-TEA"].price).toBe(51_234);
    expect(rows["A-COF"].price).toBe(6000);
    expect(rows["A-SUG"].message).toMatch(/Нет курса EUR/);
    expect(rows["Странная"].message).toMatch(/Неизвестная валюта/);
    expect(page.summary.rateSource).toBe("mixed");
  });
  it("manages exchange rates and refuses a rate for the base currency", async () => {
    const c = setup();
    await rates(c);
    expect((await run<ExchangeRateRow[]>(c.svc, "rates", {}))[0]).toMatchObject(
      {
        currency: "USD",
        day: "2026-10-10",
      },
    );
    await expect(
      run(c.svc, "rateSave", {
        currency: "UAH",
        day: "2026-10-01",
        rate: 1_000_000,
      }),
    ).rejects.toThrow(/базовой валюты/);
    await expect(
      run(c.svc, "rateSave", { currency: "USD", day: "2026-10-01", rate: 0 }),
    ).rejects.toThrow();
    const after = await run<ExchangeRateRow[]>(c.svc, "rateDelete", {
      currency: "USD",
      day: "2026-10-10",
    });
    expect(after).toHaveLength(1);
    // повторное сохранение на ту же дату заменяет курс
    const replaced = await run<ExchangeRateRow[]>(c.svc, "rateSave", {
      currency: "USD",
      day: "2026-10-01",
      rate: 43_000_000,
    });
    expect(replaced).toEqual([expect.objectContaining({ rate: 43_000_000 })]);
  });
});

describe("Applying a price list", () => {
  it("updates supplier prices, cost for the primary supplier and retail by the markup rules", async () => {
    const c = setup();
    await run(c.svc, "markupSave", {
      scope: "all",
      percent: 2000,
      rounding: "none",
    });
    await run(c.svc, "markupSave", {
      scope: "category",
      target: "Чай",
      percent: 5000,
      rounding: "end99",
    });
    await run(c.svc, "markupSave", {
      scope: "product",
      target: c.coffee.id,
      percent: 1000,
      rounding: "1",
    });
    const page = await analyze(
      c,
      [
        ["A-TEA", "", "Чай", 11],
        ["A-COF", "", "Кофе", 52],
        ["A-SUG", "", "Сахар", 5],
      ],
      { recalcRetail: true },
    );
    const rows = byCode((await tab(c, page.summary.id, "changes")).rows);
    // чай: 11,00 × 1,5 = 16,50 → ближайшая цена .99 = 16,99
    expect(rows["A-TEA"].retail).toEqual({
      old: 2000,
      next: 1699,
      percent: 5000,
    });
    // кофе: 52,00 × 1,1 = 57,20 → до целых = 57,00
    expect(rows["A-COF"].retail).toEqual({
      old: 8000,
      next: 5700,
      percent: 1000,
    });
    // сахар: у него другой основной поставщик (никакого) — закупка и розница не пересчитываются
    expect(rows["A-SUG"].retail).toBeNull();
    const result = await apply(c, page.summary.id);
    expect(result.summary).toMatchObject({
      supplierPrices: 3,
      costs: 2,
      retail: 2,
      created: 0,
    });
    const price = (p: string) =>
      c.svc.db.one<{ cost: number; price: number }>(
        "SELECT cost,price FROM products WHERE id=?",
        p,
      )!;
    expect(price(c.tea.id)).toEqual({ cost: 1100, price: 1699 });
    expect(price(c.coffee.id)).toEqual({ cost: 5200, price: 5700 });
    expect(price(c.sugar.id)).toEqual({ cost: 400, price: 700 });
    const history = await run<PriceHistoryRow[]>(c.svc, "priceHistory", {
      product: c.tea.id,
    });
    expect(history.every((h) => h.source === `pricelist:${result.id}`)).toBe(
      true,
    );
    expect(history.map((h) => h.kind).sort()).toEqual([
      "cost",
      "price",
      "supplier",
    ]);
    const runs = await run<PricelistRun[]>(c.svc, "pricelistRuns", {});
    expect(runs[0]).toMatchObject({
      id: result.id,
      status: "applied",
      supplierName: "Альфа",
    });
    const report = await run<IntegrityReport>(c.svc, "integrityCheck", {});
    expect(report.issues).toEqual([]);
  });
  it("respects the cost mode", async () => {
    const none = setup();
    const a = await analyze(none, [["A-TEA", "", "Чай", 11]], {
      costMode: "none",
    });
    await apply(none, a.summary.id);
    expect(none.l.product(none.tea.id).cost).toBe(1000);
    const all = setup();
    const b = await analyze(all, [["A-SUG", "", "Сахар", 5]], {
      costMode: "all",
    });
    await apply(all, b.summary.id);
    expect(all.l.product(all.sugar.id).cost).toBe(500);
  });
  it("holds back suspicious changes until the buyer confirms them", async () => {
    const c = setup();
    const page = await analyze(c, [["A-TEA", "", "Чай", 25]], {
      suspiciousPercent: 30,
    });
    const row = (await tab(c, page.summary.id, "changes")).rows[0];
    expect(row.flags).toEqual(
      expect.arrayContaining(["suspicious", "increase"]),
    );
    expect(row).toMatchObject({ decision: "skip", changePercent: 150 });
    expect(page.summary.totals).toMatchObject({ suspicious: 1, selected: 0 });
    await decide(c, page.summary.id, [{ row: row.row, decision: "apply" }]);
    await apply(c, page.summary.id);
    expect(
      c.svc.db.one<{ price: number }>(
        "SELECT price FROM product_suppliers WHERE product=?",
        c.tea.id,
      )?.price,
    ).toBe(2500);
  });
  it("creates products from unmatched rows only on request and only with a name and a code", async () => {
    const c = setup();
    await run(c.svc, "markupSave", {
      scope: "all",
      percent: 3000,
      rounding: "none",
    });
    const page = await analyze(
      c,
      [
        ["N-1", "4820000000040", "Печенье овсяное", 20],
        ["", "", "Без кода", 10],
      ],
      { createNew: true, newCategory: "Новинки", recalcRetail: true },
    );
    const news = (await tab(c, page.summary.id, "new")).rows;
    const good = news.find((r) => r.code === "N-1")!;
    const bad = news.find((r) => r.code === "")!;
    expect(good.decision).toBe("create");
    expect(bad.decision).toBe("skip");
    await expect(
      decide(c, page.summary.id, [{ row: bad.row, decision: "create" }]),
    ).rejects.toThrow(/названием и кодом/);
    const result = await apply(c, page.summary.id);
    expect(result.summary).toMatchObject({ created: 1 });
    const created = c.svc.db.one<Record<string, unknown>>(
      "SELECT * FROM products WHERE sku='N-1'",
    )!;
    expect(created).toMatchObject({
      name: "Печенье овсяное",
      category: "Новинки",
      barcode: "4820000000040",
      cost: 2000,
      price: 2600,
      supplier: c.alpha.id,
      active: 1,
    });
    expect(
      c.svc.db.one<{ price: number; code: string }>(
        "SELECT price,code FROM product_suppliers WHERE product=? AND supplier=?",
        created.id as string,
        c.alpha.id,
      ),
    ).toEqual({ price: 2000, code: "N-1" });
    // без явного разрешения новые строки только показываются
    const plain = await analyze(c, [["N-2", "", "Вафли", 5]]);
    expect((await tab(c, plain.summary.id, "new")).rows[0].decision).toBe(
      "skip",
    );
    await expect(
      decide(c, plain.summary.id, [{ row: 2, decision: "create" }]),
    ).rejects.toThrow(/выключено/);
  });
  it("needs an explicit confirmation, a fresh analysis and a single application", async () => {
    const c = setup();
    const page = await analyze(c, [["A-TEA", "", "Чай", 11]]);
    await expect(
      run(c.svc, "pricelistApply", { id: page.summary.id }),
    ).rejects.toThrow();
    // каталог изменился после анализа
    c.l.saveProduct({ ...c.l.product(c.sugar.id), name: "Сахар (изменён)" });
    await expect(apply(c, page.summary.id)).rejects.toThrow(
      /Каталог изменился/,
    );
    const fresh = await analyze(c, [["A-TEA", "", "Чай", 11]]);
    await apply(c, fresh.summary.id);
    await expect(apply(c, fresh.summary.id)).rejects.toThrow(
      /закрыт или устарел/,
    );
  });
  it("remembers the column mapping and options of the supplier", async () => {
    const c = setup();
    expect(
      await run<PricelistProfile>(c.svc, "pricelistProfile", {
        supplier: c.alpha.id,
      }),
    ).toBeNull();
    const page = await analyze(c, [["A-TEA", "", "Чай", 11]], {
      costMode: "all",
      suspiciousPercent: 50,
    });
    await apply(c, page.summary.id);
    const profile = await run<PricelistProfile>(c.svc, "pricelistProfile", {
      supplier: c.alpha.id,
    });
    expect(profile?.mapping).toEqual(mapping);
    expect(profile?.options).toMatchObject({
      costMode: "all",
      suspiciousPercent: 50,
    });
  });
  it("reads minimum batch and pack columns", async () => {
    const c = setup();
    const f = await file(
      c,
      [["A-TEA", "", "Чай", 11, 10, 5]],
      [...headers, "Мин", "Уп"],
    );
    const page = await run<PricelistPage>(c.svc, "pricelistAnalyze", {
      supplier: c.alpha.id,
      ...f,
      mapping: { ...mapping, moq: "Мин", pack: "Уп" },
      options: {},
    });
    await apply(c, page.summary.id);
    expect(
      c.svc.db.one<{ moq: number; pack: number }>(
        "SELECT moq,pack FROM product_suppliers WHERE product=? AND supplier=?",
        c.tea.id,
        c.alpha.id,
      ),
    ).toEqual({ moq: 10000, pack: 5000 });
  });
  it("exports the analysis as a table", async () => {
    const c = setup();
    const page = await analyze(c, [
      ["A-TEA", "", "Чай", 11],
      ["X-9", "", "Новый", 7],
    ]);
    const out = path.join(c.dir, "анализ.csv");
    await run(
      c.svc,
      "pricelistExport",
      { id: page.summary.id, tab: "changes" },
      out,
    );
    const text = fs.readFileSync(out, "utf8");
    expect(text).toContain("Строка файла");
    expect(text).toContain("A-TEA");
    expect(text).not.toContain("X-9");
  });
});

describe("Rolling back an import", () => {
  async function applied(c: Ctx, extra: Record<string, unknown> = {}) {
    const page = await analyze(
      c,
      [
        ["A-TEA", "", "Чай", 11],
        ["A-COF", "", "Кофе", 52],
        ["N-1", "", "Новинка", 20],
      ],
      { createNew: true, ...extra },
    );
    return apply(c, page.summary.id);
  }
  it("restores prices through new history entries and archives created products", async () => {
    const c = setup();
    const result = await applied(c);
    expect(c.l.product(c.tea.id).cost).toBe(1100);
    const rolled = await run<PricelistRollbackResult>(
      c.svc,
      "pricelistRollback",
      {
        id: result.id,
        confirm: true,
      },
    );
    expect(rolled).toMatchObject({
      restored: expect.any(Number),
      conflicts: 0,
      archived: 1,
    });
    expect(rolled.run).toMatchObject({ status: "rolledBack" });
    expect(c.l.product(c.tea.id)).toMatchObject({ cost: 1000 });
    expect(
      c.svc.db.one<{ price: number }>(
        "SELECT price FROM product_suppliers WHERE product=? AND supplier=?",
        c.tea.id,
        c.alpha.id,
      )?.price,
    ).toBe(1000);
    // созданный товар и его цена поставщика убраны / архивированы
    const created = c.svc.db.one<{ id: string; active: number }>(
      "SELECT id,active FROM products WHERE sku='N-1'",
    )!;
    expect(created.active).toBe(0);
    expect(
      c.svc.db.one(
        "SELECT 1 x FROM product_suppliers WHERE product=?",
        created.id,
      ),
    ).toBeUndefined();
    // история цен не стирается, а дополняется записями отката
    const history = await run<PriceHistoryRow[]>(c.svc, "priceHistory", {
      product: c.tea.id,
    });
    expect(history.some((h) => h.source === `rollback:${result.id}`)).toBe(
      true,
    );
    expect(history.some((h) => h.source === `pricelist:${result.id}`)).toBe(
      true,
    );
    await expect(
      run(c.svc, "pricelistRollback", { id: result.id, confirm: true }),
    ).rejects.toThrow(/уже откачен/);
    const report = await run<IntegrityReport>(c.svc, "integrityCheck", {});
    expect(report.issues).toEqual([]);
  });
  it("leaves values the buyer changed afterwards and reports them as conflicts", async () => {
    const c = setup();
    const result = await applied(c);
    c.l.saveProduct({ ...c.l.product(c.tea.id), cost: 1234 });
    const rolled = await run<PricelistRollbackResult>(
      c.svc,
      "pricelistRollback",
      {
        id: result.id,
        confirm: true,
      },
    );
    expect(rolled.conflicts).toBe(1);
    expect(c.l.product(c.tea.id).cost).toBe(1234);
    expect(c.l.product(c.coffee.id).cost).toBe(5000);
  });
  it("requires confirmation and an existing run", async () => {
    const c = setup();
    const result = await applied(c);
    await expect(
      run(c.svc, "pricelistRollback", { id: result.id }),
    ).rejects.toThrow();
    await expect(
      run(c.svc, "pricelistRollback", { id: randomUUID(), confirm: true }),
    ).rejects.toThrow(/не найден/);
  });
});

describe("Markup rules and the database", () => {
  it("keeps one rule per scope and target and validates the target", async () => {
    const c = setup();
    await run(c.svc, "markupSave", {
      scope: "all",
      percent: 2000,
      rounding: "none",
    });
    await run(c.svc, "markupSave", {
      scope: "all",
      percent: 2500,
      rounding: "1",
    });
    await run(c.svc, "markupSave", {
      scope: "supplier",
      target: c.alpha.id,
      percent: 1000,
      rounding: "end99",
      note: "опт",
    });
    const rules = await run<MarkupRuleRow[]>(c.svc, "markups", {});
    expect(rules.map((r) => [r.scope, r.percent])).toEqual([
      ["all", 2500],
      ["supplier", 1000],
    ]);
    expect(rules[1].targetName).toBe("Альфа");
    await expect(
      run(c.svc, "markupSave", {
        scope: "supplier",
        target: randomUUID(),
        percent: 1,
        rounding: "none",
      }),
    ).rejects.toThrow(/Поставщик не найден/);
    await expect(
      run(c.svc, "markupSave", {
        scope: "category",
        target: "",
        percent: 1,
        rounding: "none",
      }),
    ).rejects.toThrow(/к чему/);
    await expect(
      run(c.svc, "markupSave", {
        scope: "all",
        percent: -9500,
        rounding: "none",
      }),
    ).rejects.toThrow();
    const left = await run<MarkupRuleRow[]>(c.svc, "markupDelete", {
      id: rules[0].id,
    });
    expect(left).toHaveLength(1);
  });
  it("protects the import journal and migrates old databases", async () => {
    const c = setup();
    const page = await analyze(c, [["A-TEA", "", "Чай", 11]]);
    const result = await apply(c, page.summary.id);
    const db = c.svc.db;
    expect(() => db.run("UPDATE pricelist_runs SET changes='[]'")).toThrow(
      /неизменяем/,
    );
    expect(() => db.run("DELETE FROM pricelist_runs")).toThrow(
      /нельзя удалять/,
    );
    expect(() =>
      db.run(
        "UPDATE pricelist_runs SET status='rolledBack' WHERE id=?",
        result.id,
      ),
    ).not.toThrow();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-v6-"));
    dirs.push(dir);
    const old = path.join(dir, "storeflow.sqlite");
    fs.copyFileSync(path.resolve("test/fixtures/v1-demo.sqlite"), old);
    const migrated = new Database(old);
    try {
      const tables = migrated
        .all<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type='table'",
        )
        .map((t) => t.name);
      for (const name of [
        "exchange_rates",
        "markup_rules",
        "product_aliases",
        "pricelist_profiles",
        "pricelist_runs",
      ])
        expect(tables).toContain(name);
    } finally {
      migrated.close();
    }
    expect(Database.diagnose(old, false).issues).toEqual([]);
  });
});
