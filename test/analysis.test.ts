import { describe, it, expect, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";
import type {
  AbcXyzResult,
  DeadStockResult,
  FinancialResult,
  HeatmapResult,
  KpiCompare,
  LowMarginRow,
  TurnoverResult,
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
const run = <T>(svc: Service, action: string, input: unknown) =>
  svc.execute(action as never, input) as Promise<T>;
/** Местное время: тесты не зависят от часового пояса компьютера. */
const at = (month: number, day: number, hour = 12, year = 2026) =>
  new Date(year, month - 1, day, hour).toISOString();

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-an-"));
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
  const product = (
    sku: string,
    name: string,
    category: string,
    cost = 1000,
    price = 2000,
  ) => l.saveProduct({ sku, name, category, cost, price });
  return { dir, svc, l, store, other, product };
}
type Ctx = ReturnType<typeof setup>;
const receive = (
  c: Ctx,
  product: string,
  qty: number,
  when = at(1, 1),
  store = c.store.id,
) =>
  c.l.post({
    id: randomUUID(),
    kind: "receipt",
    store,
    created: when,
    lines: [{ product, qty }],
  });
/** Продажа одной позиции по заданной цене за штуку. */
const sell = (
  c: Ctx,
  product: string,
  when: string,
  amount: number,
  qty = 1000,
  store = c.store.id,
) =>
  c.l.post({
    id: randomUUID(),
    kind: "sale",
    store,
    created: when,
    lines: [{ product, qty, price: Math.round((amount * 1000) / qty) }],
  });
const period = {
  from: at(1, 2),
  to: at(3, 30),
};

/** Четыре товара: выручка 700 / 200 / 70 / 30 и разный характер спроса по месяцам. */
function abcData(c: Ctx) {
  const p1 = c.product("P1", "Лидер", "Чай");
  const p2 = c.product("P2", "Разовый", "Чай");
  const p3 = c.product("P3", "Середняк", "Кофе");
  const p4 = c.product("P4", "Хвост", "Кофе");
  for (const p of [p1, p2, p3, p4]) receive(c, p.id, 10000);
  for (const [month, amount] of [
    [1, 250],
    [2, 200],
    [3, 250],
  ] as const)
    sell(c, p1.id, at(month, 15), amount * 100);
  sell(c, p2.id, at(1, 15), 200 * 100);
  for (const [month, amount] of [
    [1, 20],
    [2, 25],
    [3, 25],
  ] as const)
    sell(c, p3.id, at(month, 15), amount * 100);
  sell(c, p4.id, at(2, 15), 30 * 100);
  return { p1, p2, p3, p4 };
}

describe("ABC / XYZ analysis", () => {
  it("classifies by the cumulative share and by demand stability", async () => {
    const c = setup();
    abcData(c);
    const r = await run<AbcXyzResult>(c.svc, "abcXyz", period);
    const by = Object.fromEntries(r.rows.map((x) => [x.sku, x]));
    expect(r.total).toBe(100000);
    expect(r.rows.map((x) => x.sku)).toEqual(["P1", "P2", "P3", "P4"]);
    // накопленная доля ДО товара: 0 % → A, 70 % → A, 90 % → B, 97 % → C
    expect([by.P1.abc, by.P2.abc, by.P3.abc, by.P4.abc]).toEqual([
      "A",
      "A",
      "B",
      "C",
    ]);
    expect(by.P1).toMatchObject({
      revenue: 70000,
      shareBp: 7000,
      cumulativeBp: 7000,
    });
    expect(by.P4.cumulativeBp).toBe(10000);
    // стабильный спрос — X, разовые продажи — Z
    expect(r.buckets).toBe(3);
    expect(by.P1).toMatchObject({ xyz: "X", cvBp: 0 });
    expect(by.P2.xyz).toBe("Z");
    expect(by.P2.cvBp).toBeGreaterThan(10000);
    expect(r.matrix.A).toEqual({ X: 1, Y: 0, Z: 1, "-": 0 });
    expect(r.matrix.B.X).toBe(1);
    expect(r.matrix.C.Z).toBe(1);
  });
  it("can rank by profit or quantity and honours its thresholds", async () => {
    const c = setup();
    abcData(c);
    const strict = await run<AbcXyzResult>(c.svc, "abcXyz", {
      ...period,
      aShare: 50,
      bShare: 80,
    });
    expect(strict.rows.map((x) => x.abc)).toEqual(["A", "B", "C", "C"]);
    const qty = await run<AbcXyzResult>(c.svc, "abcXyz", {
      ...period,
      metric: "qty",
    });
    expect(qty.rows[0]).toMatchObject({ sku: "P1", value: 3000 });
    const profit = await run<AbcXyzResult>(c.svc, "abcXyz", {
      ...period,
      metric: "profit",
    });
    // прибыль = выручка − себестоимость: у P1 700 − 3 × 10 = 670
    expect(profit.rows[0]).toMatchObject({ sku: "P1", profit: 67000 });
    // недельные окна: период почти в 12 недель
    const weekly = await run<AbcXyzResult>(c.svc, "abcXyz", {
      ...period,
      bucket: "week",
    });
    expect(weekly.buckets).toBeGreaterThan(10);
  });
  it("leaves XYZ undefined when the period is too short and ignores other stores on request", async () => {
    const c = setup();
    const { p1 } = abcData(c);
    receive(c, p1.id, 5000, at(1, 1), c.other.id);
    sell(c, p1.id, at(2, 20), 5000, 1000, c.other.id);
    const short = await run<AbcXyzResult>(c.svc, "abcXyz", {
      from: at(2, 1),
      to: at(2, 28),
    });
    expect(short.buckets).toBe(1);
    expect(short.rows.every((r) => r.xyz === null)).toBe(true);
    expect(
      short.matrix.A["-"] + short.matrix.B["-"] + short.matrix.C["-"],
    ).toBe(short.products);
    const only = await run<AbcXyzResult>(c.svc, "abcXyz", {
      ...period,
      store: c.other.id,
    });
    expect(only.rows.map((r) => r.sku)).toEqual(["P1"]);
    expect(only.total).toBe(5000);
  });
  it("counts returns against the sales", async () => {
    const c = setup();
    const p = c.product("R1", "Возвращаемый", "Чай");
    receive(c, p.id, 10000);
    const sale = sell(c, p.id, at(2, 10), 10000, 2000);
    c.l.returnSale({
      id: randomUUID(),
      sale: sale.id,
      lines: [{ line: c.l.lines(sale.id)[0].id, qty: 1000 }],
    });
    const r = await run<AbcXyzResult>(c.svc, "abcXyz", {
      from: at(2, 1),
      to: new Date().toISOString(), // возврат оформляется «сейчас», а не датой продажи
    });
    expect(r.rows[0]).toMatchObject({ qty: 1000, revenue: 5000 });
  });
});

describe("Comparing periods", () => {
  it("compares with the previous period of the same length", async () => {
    const c = setup();
    const p = c.product("K1", "Чай", "Чай", 1000, 2000);
    receive(c, p.id, 100000);
    sell(c, p.id, at(2, 15), 10000, 2000); // февраль: 100,00, себестоимость 20,00
    sell(c, p.id, at(3, 15), 15000, 3000); // март: 150,00, себестоимость 30,00
    const r = await run<KpiCompare>(c.svc, "kpiCompare", {
      from: at(3, 1, 0),
      to: at(3, 31, 23),
    });
    expect(r.current).toMatchObject({
      revenue: 15000,
      cost: 3000,
      profit: 12000,
      sales: 1,
      units: 3000,
    });
    expect(r.current.marginBp).toBe(8000);
    expect(r.previous).toMatchObject({ revenue: 10000, profit: 8000 });
    expect(r.deltas?.revenue).toEqual({ abs: 5000, percent: 50 });
    expect(r.deltas?.profit).toEqual({ abs: 4000, percent: 50 });
    expect(r.previousRange).not.toBeNull();
    expect(r.inventoryValue).toBe(
      c.svc.db.one<{ v: number }>("SELECT SUM(value) v FROM balances")!.v,
    );
  });
  it("has no comparison for the whole history and keeps zero baselines safe", async () => {
    const c = setup();
    const p = c.product("K2", "Чай", "Чай");
    receive(c, p.id, 10000);
    sell(c, p.id, at(3, 15), 5000);
    const all = await run<KpiCompare>(c.svc, "kpiCompare", {});
    expect(all.previous).toBeNull();
    expect(all.deltas).toBeNull();
    expect(all.current.revenue).toBe(5000);
    const march = await run<KpiCompare>(c.svc, "kpiCompare", {
      from: at(3, 1, 0),
      to: at(3, 31, 23),
    });
    expect(march.previous?.revenue).toBe(0);
    // раньше выручки не было — процент не определён, а не «бесконечность»
    expect(march.deltas?.revenue.percent).toBeNull();
    expect(march.deltas?.revenue.abs).toBe(5000);
  });
  it("nets returns and counts the average check on sales only", async () => {
    const c = setup();
    const p = c.product("K3", "Чай", "Чай");
    receive(c, p.id, 10000);
    const a = sell(c, p.id, at(3, 10), 10000);
    sell(c, p.id, at(3, 11), 6000);
    c.l.returnSale({
      id: randomUUID(),
      sale: a.id,
      lines: [{ line: c.l.lines(a.id)[0].id, qty: 1000 }],
    });
    const r = await run<KpiCompare>(c.svc, "kpiCompare", {
      from: at(3, 1, 0),
      to: new Date().toISOString(), // возврат оформляется «сейчас»
    });
    expect(r.current).toMatchObject({ revenue: 6000, sales: 2, returns: 1 });
    // средний чек = (выручка + возвраты) / продаж = (6000 + 10000) / 2
    expect(r.current.average).toBe(8000);
  });
});

describe("Turnover and dead stock", () => {
  it("measures the turnover from the opening and closing stock value", async () => {
    const c = setup();
    abcData(c);
    const r = await run<TurnoverResult>(c.svc, "turnover", period);
    expect(r.periodDays).toBe(87);
    const p1 = r.rows.find((x) => x.sku === "P1")!;
    // было 10 шт × 10,00; продано 3 шт → осталось 7 шт × 10,00; себестоимость продаж 30,00
    expect(p1).toMatchObject({
      openingValue: 10000,
      closingValue: 7000,
      averageValue: 8500,
      cogs: 3000,
    });
    expect(p1.turns).toBeCloseTo(0.35, 2);
    expect(p1.daysOfStock).toBeCloseTo(246.5, 1);
    expect(r.totals.cogs).toBe(3000 + 1000 + 3000 + 1000);
    expect(r.totals.openingValue).toBe(40000);
    expect(r.totals.turns).not.toBeNull();
  });
  it("lists stock that has not sold for a long time, grouped by age", async () => {
    const c = setup();
    const old = c.product("D1", "Залежавшийся", "Чай");
    const never = c.product("D2", "Никогда", "Чай");
    const fresh = c.product("D3", "Свежий", "Кофе");
    receive(c, old.id, 5000);
    receive(c, never.id, 3000);
    receive(c, fresh.id, 4000);
    sell(c, old.id, at(1, 10), 2000);
    sell(
      c,
      fresh.id,
      new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString(),
      2000,
    );
    const r = await run<DeadStockResult>(c.svc, "deadStock", { days: 90 });
    expect(r.rows.map((x) => x.sku).sort()).toEqual(["D1", "D2"]);
    const d1 = r.rows.find((x) => x.sku === "D1")!;
    expect(d1.bucket).toBe("more");
    expect(d1.daysSinceSale).toBeGreaterThan(180);
    expect(d1.qty).toBe(4000);
    expect(d1.value).toBe(4000);
    expect(r.rows.find((x) => x.sku === "D2")).toMatchObject({
      bucket: "never",
      daysSinceSale: null,
      lastSale: null,
    });
    expect(r.byBucket.never).toEqual({ count: 1, value: 3000 });
    expect(r.byBucket.more.count).toBe(1);
    expect(r.totalValue).toBe(7000);
    // более короткий порог добавляет и свежий товар
    const strict = await run<DeadStockResult>(c.svc, "deadStock", { days: 1 });
    expect(strict.rows).toHaveLength(3);
    // сортировка по стоимости заморозки
    expect(strict.rows[0].value).toBeGreaterThanOrEqual(strict.rows[1].value);
  });
  it("respects the store filter and ignores empty shelves", async () => {
    const c = setup();
    const p = c.product("D4", "Только на складе", "Чай");
    receive(c, p.id, 3000, at(1, 1), c.other.id);
    const centre = await run<DeadStockResult>(c.svc, "deadStock", {
      store: c.store.id,
      days: 30,
    });
    expect(centre.rows).toEqual([]);
    const warehouse = await run<DeadStockResult>(c.svc, "deadStock", {
      store: c.other.id,
      days: 30,
    });
    expect(warehouse.rows.map((r) => r.sku)).toEqual(["D4"]);
  });
});

describe("Margin, heat map and financial slices", () => {
  it("finds products below the margin threshold by sales and by catalogue", async () => {
    const c = setup();
    const low = c.product("M1", "Дешёвый", "Чай", 1000, 1100);
    const good = c.product("M2", "Выгодный", "Чай", 1000, 2000);
    receive(c, low.id, 10000);
    receive(c, good.id, 10000);
    sell(c, low.id, at(2, 10), 1100);
    sell(c, good.id, at(2, 10), 2000);
    const sales = await run<LowMarginRow[]>(c.svc, "lowMargin", {
      from: at(2, 1, 0),
      to: at(2, 28, 23),
      thresholdBp: 1500,
    });
    expect(sales.map((r) => r.sku)).toEqual(["M1"]);
    expect(sales[0]).toMatchObject({
      revenue: 1100,
      cost: 1000,
      marginBp: 909,
    });
    const catalog = await run<LowMarginRow[]>(c.svc, "lowMargin", {
      basis: "catalog",
      thresholdBp: 1500,
    });
    expect(catalog.map((r) => r.sku)).toEqual(["M1"]);
    expect(catalog[0].marginBp).toBe(909);
    // порог выше — попадают оба, самые тонкие наценки первыми
    const wide = await run<LowMarginRow[]>(c.svc, "lowMargin", {
      basis: "catalog",
      thresholdBp: 6000,
    });
    expect(wide.map((r) => r.sku)).toEqual(["M1", "M2"]);
  });
  it("builds the sales heat map by weekday and hour", async () => {
    const c = setup();
    const p = c.product("H1", "Чай", "Чай");
    receive(c, p.id, 10000);
    // четверг 15 января 2026, 14:30 и пятница 16 января, 9:05
    sell(c, p.id, new Date(2026, 0, 15, 14, 30).toISOString(), 1000);
    sell(c, p.id, new Date(2026, 0, 15, 14, 45).toISOString(), 2000);
    sell(c, p.id, new Date(2026, 0, 16, 9, 5).toISOString(), 3000);
    const r = await run<HeatmapResult>(c.svc, "heatmap", {});
    expect(r.counts[4][14]).toBe(2);
    expect(r.revenue[4][14]).toBe(3000);
    expect(r.counts[5][9]).toBe(1);
    expect(r.max).toBe(2);
    expect(r.counts.flat().reduce((s, n) => s + n, 0)).toBe(3);
  });
  it("summarises stock value, profit by category, price moves and purchases", async () => {
    const c = setup();
    const tea = c.product("F1", "Чай", "Чай", 1000, 2000);
    const coffee = c.product("F2", "Кофе", "Кофе", 3000, 5000);
    receive(c, tea.id, 10000);
    receive(c, coffee.id, 4000);
    sell(c, tea.id, at(2, 10), 2000);
    sell(c, coffee.id, at(2, 11), 5000);
    c.l.saveProduct({ ...c.l.product(tea.id), price: 2400 });
    c.l.saveProduct({ ...c.l.product(tea.id), cost: 1200 });
    // заказ поставщику: заказано на 50,00, принято на 30,00
    const supplier = c.l.saveSupplier({ name: "Альфа", contact: "" });
    const order = c.svc.purchasing.save({
      supplier: supplier.id,
      store: c.store.id,
      note: "",
      lines: [{ product: tea.id, qty: 5000, price: 1000 }],
    });
    c.svc.purchasing.approve(order.order.id);
    c.svc.purchasing.send(order.order.id);
    c.svc.purchasing.receive({
      id: order.order.id,
      receipt: randomUUID(),
      invoice: "",
      lines: [{ product: tea.id, qty: 3000, price: 1000 }],
    });
    const r = await run<FinancialResult>(c.svc, "financial", {});
    expect(r.stockByCategory.map((x) => x.name)).toEqual(["Чай", "Кофе"]);
    expect(r.stockByStore).toEqual([
      { name: "Центр", value: expect.any(Number) },
    ]);
    const profit = Object.fromEntries(
      r.profitByCategory.map((x) => [x.name, x]),
    );
    expect(profit["Чай"]).toMatchObject({
      revenue: 2000,
      cost: 1000,
      profit: 1000,
      marginBp: 5000,
    });
    expect(profit["Кофе"]).toMatchObject({
      revenue: 5000,
      cost: 3000,
      marginBp: 4000,
    });
    const moves = Object.fromEntries(r.priceMoves.map((m) => [m.kind, m]));
    expect(moves.price).toMatchObject({
      from: 2000,
      to: 2400,
      percent: 20,
      changes: 1,
    });
    expect(moves.cost).toMatchObject({ from: 1000, to: 1200, percent: 20 });
    expect(r.purchases).toHaveLength(1);
    expect(r.purchases[0]).toMatchObject({
      supplier: "Альфа",
      ordered: 5000,
      received: 3000,
      orders: 1,
    });
  });
});
