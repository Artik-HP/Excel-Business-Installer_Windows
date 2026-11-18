import { describe, it, expect, afterEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";
import { Database } from "../src/core/database";
import type {
  PriceCompareRow,
  PurchaseDetail,
  PurchaseOrderRow,
  Reconciliation,
  ReorderPlan,
} from "../src/shared/purchasing";
import type { AvailabilityRow } from "../src/shared/stock";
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
const daysAgo = (n: number) =>
  new Date(Date.now() - n * 24 * 3600 * 1000).toISOString();

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-po-"));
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
  const alpha = l.saveSupplier({
    name: "Альфа",
    contact: "",
    leadDays: 3,
    minOrder: 100000,
  });
  const beta = l.saveSupplier({ name: "Бета", contact: "" });
  const tea = l.saveProduct({
    sku: "T-1",
    name: "Чай",
    cost: 1000,
    price: 2000,
    supplier: alpha.id,
  });
  const coffee = l.saveProduct({
    sku: "C-1",
    name: "Кофе",
    cost: 3000,
    price: 5000,
    supplier: alpha.id,
  });
  const sugar = l.saveProduct({
    sku: "S-1",
    name: "Сахар",
    cost: 400,
    price: 700,
  });
  const offer = (supplier: string, price: number, leadDays: number) =>
    l.saveProductSupplier({
      product: tea.id,
      supplier,
      code: supplier === alpha.id ? "A-T" : "B-T",
      price,
      moq: 0,
      pack: 0,
      leadDays,
      note: "",
      primary: supplier === alpha.id,
    });
  offer(alpha.id, 800, 3);
  offer(beta.id, 700, 0);
  return { dir, svc, l, store, alpha, beta, tea, coffee, sugar };
}
type Ctx = ReturnType<typeof setup>;
const draft = (
  c: Ctx,
  lines: { product: string; qty: number; price?: number }[],
  extra: Record<string, unknown> = {},
) =>
  run<PurchaseDetail>(c.svc, "purchaseSave", {
    supplier: c.alpha.id,
    store: c.store.id,
    lines,
    ...extra,
  });
const teaCoffee = (c: Ctx) => [
  { product: c.tea.id, qty: 20000 },
  { product: c.coffee.id, qty: 5000 },
];
async function sent(c: Ctx) {
  const d = await draft(c, teaCoffee(c));
  await run(c.svc, "purchaseApprove", { id: d.order.id });
  return run<PurchaseDetail>(c.svc, "purchaseSend", {
    id: d.order.id,
    confirm: true,
  });
}
const receive = (
  c: Ctx,
  id: string,
  lines: { product: string; qty: number; price?: number }[],
  extra: Record<string, unknown> = {},
) =>
  run<PurchaseDetail>(c.svc, "purchaseReceive", {
    id,
    receipt: randomUUID(),
    invoice: "H-1",
    lines,
    ...extra,
  });
const expected = async (c: Ctx, product: string) =>
  (
    await run<AvailabilityRow[]>(c.svc, "availability", { store: c.store.id })
  ).find((r) => r.product === product)?.expected ?? 0;

describe("Order calculation from real data", () => {
  /** Чай: поступило 40 шт, продано 38 шт за последние дни → осталось 2. */
  function sell38(c: Ctx) {
    c.l.post({
      id: randomUUID(),
      kind: "receipt",
      store: c.store.id,
      created: daysAgo(25),
      lines: [{ product: c.tea.id, qty: 40000 }],
    });
    for (const [days, qty] of [
      [20, 20000],
      [10, 10000],
      [3, 8000],
    ])
      c.l.post({
        id: randomUUID(),
        kind: "sale",
        store: c.store.id,
        created: daysAgo(days),
        lines: [{ product: c.tea.id, qty }],
      });
  }
  it("proposes an order per supplier from sales, stock, lead time and prices", async () => {
    const c = setup();
    sell38(c);
    const plan = await run<ReorderPlan>(c.svc, "purchasePlan", {
      store: c.store.id,
    });
    expect(plan.groups).toHaveLength(1);
    const group = plan.groups[0];
    expect(group).toMatchObject({
      supplier: c.alpha.id,
      supplierName: "Альфа",
      total: 16000,
      minOrder: 100000,
      belowMinOrder: true,
    });
    expect(group.lines).toHaveLength(1);
    expect(group.lines[0]).toMatchObject({
      sku: "T-1",
      sold: 38000,
      onHand: 2000,
      leadDays: 3,
      rop: 3800,
      target: 21534,
      qty: 20000,
      price: 800,
      amount: 16000,
      code: "A-T",
    });
    expect(plan).toMatchObject({ total: 16000, lineCount: 1, unassigned: [] });
    // кофе без остатка, продаж и минимума в расчёт не попадает
    expect(group.lines.some((l) => l.sku === "C-1")).toBe(false);
  });
  it("can choose the cheapest supplier and respect a budget", async () => {
    const c = setup();
    sell38(c);
    const cheapest = await run<ReorderPlan>(c.svc, "purchasePlan", {
      store: c.store.id,
      supplierChoice: "cheapest",
    });
    expect(cheapest.groups[0].supplier).toBe(c.beta.id);
    // срока у Беты нет: берётся значение по умолчанию (7 дней) → больше запас
    expect(cheapest.groups[0].lines[0]).toMatchObject({
      leadDays: 7,
      qty: 25000,
      price: 700,
      amount: 17500,
    });
    const limited = await run<ReorderPlan>(c.svc, "purchasePlan", {
      store: c.store.id,
      budget: 10000,
    });
    expect(limited.groups[0].lines[0]).toMatchObject({
      qty: 12000,
      amount: 9600,
    });
    expect(limited.groups[0].lines[0].warnings).toContain("budgetCut");
    expect(limited.total).toBeLessThanOrEqual(10000);
  });
  it("lists items that need ordering but have no supplier separately", async () => {
    const c = setup();
    c.l.saveProduct({ ...c.sugar, minimum: 5000 });
    const plan = await run<ReorderPlan>(c.svc, "purchasePlan", {
      store: c.store.id,
    });
    expect(plan.groups).toEqual([]);
    expect(plan.unassigned).toHaveLength(1);
    expect(plan.unassigned[0]).toMatchObject({ sku: "S-1", qty: 5000 });
    expect(plan.unassigned[0].warnings).toContain("noSupplier");
  });
  it("stops proposing what is already on order", async () => {
    const c = setup();
    sell38(c);
    const d = await draft(c, [{ product: c.tea.id, qty: 30000 }]);
    // черновик и утверждённый, но не отправленный заказ ничего не ожидают
    expect(await expected(c, c.tea.id)).toBe(0);
    await run(c.svc, "purchaseApprove", { id: d.order.id });
    expect(await expected(c, c.tea.id)).toBe(0);
    await run(c.svc, "purchaseSend", { id: d.order.id, confirm: true });
    expect(await expected(c, c.tea.id)).toBe(30000);
    const [row] = (
      await run<AvailabilityRow[]>(c.svc, "availability", {
        store: c.store.id,
        product: c.tea.id,
      })
    ).filter((r) => r.product === c.tea.id);
    expect(row).toMatchObject({ qty: 2000, expected: 30000, forecast: 32000 });
    const plan = await run<ReorderPlan>(c.svc, "purchasePlan", {
      store: c.store.id,
    });
    expect(plan.groups).toEqual([]);
  });
});

describe("Purchase order life cycle", () => {
  it("filters old order numbers before limiting and combines search with supplier and status", async () => {
    const c = setup();
    const first = await draft(c, [{ product: c.tea.id, qty: 1000 }]);
    await draft(c, [{ product: c.coffee.id, qty: 1000 }]);
    const number = first.order.number.toLowerCase();
    const result = await run<PurchaseOrderRow[]>(c.svc, "purchases", { number, limit: 1, supplier: c.alpha.id, status: "open" });
    expect(result.map((r) => r.id)).toEqual([first.order.id]);
    expect(await run(c.svc, "purchases", { number, status: "cancelled" })).toEqual([]);
    expect(await run(c.svc, "purchases", { number, supplier: c.beta.id })).toEqual([]);
    expect(await run(c.svc, "purchases", { number: "%_" })).toEqual([]);
  });
  it("numbers orders sequentially and takes prices from the supplier price list or the catalogue", async () => {
    const c = setup();
    const a = await draft(c, teaCoffee(c));
    const b = await draft(c, [{ product: c.tea.id, qty: 1000 }]);
    const year = new Date().getFullYear();
    expect(a.order.number).toBe(`PO-${year}-0001`);
    expect(b.order.number).toBe(`PO-${year}-0002`);
    expect(a.order.status).toBe("draft");
    const byProduct = Object.fromEntries(a.lines.map((l) => [l.sku, l]));
    // чай — по прайсу Альфы, кофе без прайса — закупочная цена каталога
    expect(byProduct["T-1"]).toMatchObject({
      price: 800,
      amount: 16000,
      code: "A-T",
    });
    expect(byProduct["C-1"]).toMatchObject({ price: 3000, amount: 15000 });
    expect(a.order.total).toBe(31000);
    // явная цена важнее прайса
    const manual = await draft(c, [
      { product: c.tea.id, qty: 1000, price: 777 },
    ]);
    expect(manual.lines[0].price).toBe(777);
  });
  it("edits only drafts and lets an approved order go back to draft until it is sent", async () => {
    const c = setup();
    const d = await draft(c, teaCoffee(c));
    const edited = await draft(c, [{ product: c.tea.id, qty: 3000 }], {
      id: d.order.id,
      note: "Срочно",
    });
    expect(edited.order).toMatchObject({
      id: d.order.id,
      number: d.order.number,
      note: "Срочно",
      lines: 1,
    });
    await run(c.svc, "purchaseApprove", { id: d.order.id });
    await expect(
      draft(c, [{ product: c.tea.id, qty: 1000 }], { id: d.order.id }),
    ).rejects.toThrow(/только черновик/);
    await expect(
      run(c.svc, "purchaseApprove", { id: d.order.id }),
    ).rejects.toThrow(/недоступно/);
    const back = await run<PurchaseDetail>(c.svc, "purchaseReopen", {
      id: d.order.id,
    });
    expect(back.order).toMatchObject({ status: "draft", approved: null });
    await run(c.svc, "purchaseApprove", { id: d.order.id });
    await run(c.svc, "purchaseSend", { id: d.order.id, confirm: true });
    await expect(
      run(c.svc, "purchaseReopen", { id: d.order.id }),
    ).rejects.toThrow(/недоступно/);
  });
  it("never marks an order as sent without an explicit confirmation", async () => {
    const c = setup();
    const d = await draft(c, teaCoffee(c));
    await run(c.svc, "purchaseApprove", { id: d.order.id });
    await expect(
      run(c.svc, "purchaseSend", { id: d.order.id }),
    ).rejects.toThrow();
    await expect(
      run(c.svc, "purchaseSend", { id: d.order.id, confirm: false }),
    ).rejects.toThrow();
    expect(
      (await run<PurchaseDetail>(c.svc, "purchase", { id: d.order.id })).order
        .status,
    ).toBe("approved");
    // неутверждённый заказ отправить нельзя
    const raw = await draft(c, teaCoffee(c));
    await expect(
      run(c.svc, "purchaseSend", { id: raw.order.id, confirm: true }),
    ).rejects.toThrow(/недоступно/);
  });
  it("receives in parts: stock, cost and status follow, and a repeated receipt changes nothing", async () => {
    const c = setup();
    const order = await sent(c);
    const id = order.order.id;
    expect(order.order.status).toBe("sent");
    const first = randomUUID();
    const part = await run<PurchaseDetail>(c.svc, "purchaseReceive", {
      id,
      receipt: first,
      invoice: "H-100",
      lines: [{ product: c.tea.id, qty: 12000, price: 850 }],
    });
    expect(part.order.status).toBe("partial");
    expect(part.lines.find((l) => l.sku === "T-1")!.received).toBe(12000);
    expect(part.receipts).toHaveLength(1);
    expect(part.receipts[0]).toMatchObject({ id: first, invoice: "H-100" });
    // остаток и стоимость — по цене накладной
    expect(c.l.balance(c.store.id, c.tea.id)).toEqual({
      qty: 12000,
      value: 10200,
    });
    expect(await expected(c, c.tea.id)).toBe(8000);
    expect(await expected(c, c.coffee.id)).toBe(5000);
    // повтор той же приёмки не удваивает остаток
    const again = await run<PurchaseDetail>(c.svc, "purchaseReceive", {
      id,
      receipt: first,
      invoice: "H-100",
      lines: [{ product: c.tea.id, qty: 12000, price: 850 }],
    });
    expect(again.lines.find((l) => l.sku === "T-1")!.received).toBe(12000);
    expect(c.l.balance(c.store.id, c.tea.id).qty).toBe(12000);
    expect(again.receipts).toHaveLength(1);
    // тот же идентификатор с другим содержимым — отказ
    await expect(
      run(c.svc, "purchaseReceive", {
        id,
        receipt: first,
        invoice: "H-100",
        lines: [{ product: c.tea.id, qty: 11000, price: 850 }],
      }),
    ).rejects.toThrow(/другими данными/);
    // больше заказанного принять нельзя, ничего не меняется
    await expect(
      receive(c, id, [{ product: c.tea.id, qty: 9000 }]),
    ).rejects.toThrow(/больше заказанного/);
    expect(c.l.balance(c.store.id, c.tea.id).qty).toBe(12000);
    // остаток поступил — заказ закрыт как полностью принятый
    const done = await receive(c, id, [
      { product: c.tea.id, qty: 8000 },
      { product: c.coffee.id, qty: 5000 },
    ]);
    expect(done.order.status).toBe("received");
    expect(done.order.closed).not.toBeNull();
    // «Принято на сумму» считается по ценам заказа (приёмка по 8,50 видна в стоимости остатка)
    expect(done.order.receivedValue).toBe(done.order.total); // 12 шт по 8,50 вместо 8,00
    expect(done.receipts).toHaveLength(2);
    expect(await expected(c, c.tea.id)).toBe(0);
    await expect(
      receive(c, id, [{ product: c.tea.id, qty: 1000 }]),
    ).rejects.toThrow(/закрыт/);
    const report = await run<IntegrityReport>(c.svc, "integrityCheck", {});
    expect(report.issues).toEqual([]);
  });
  it("does not accept goods for a draft, an unknown product or a duplicate line", async () => {
    const c = setup();
    const d = await draft(c, teaCoffee(c));
    await expect(
      receive(c, d.order.id, [{ product: c.tea.id, qty: 1000 }]),
    ).rejects.toThrow(/Утвердите заказ/);
    await run(c.svc, "purchaseApprove", { id: d.order.id });
    await expect(
      receive(c, d.order.id, [{ product: c.sugar.id, qty: 1000 }]),
    ).rejects.toThrow(/отсутствует в заказе/);
    await expect(
      receive(c, d.order.id, [
        { product: c.tea.id, qty: 1000 },
        { product: c.tea.id, qty: 1000 },
      ]),
    ).rejects.toThrow(/Объедините/);
    // приёмка из утверждённого (ещё не отправленного) заказа допустима: товар приехал раньше отметки
    const ok = await receive(c, d.order.id, [{ product: c.tea.id, qty: 1000 }]);
    expect(ok.order.status).toBe("partial");
  });
  it("cancels what has no receipts, closes a partially received order and deletes only drafts", async () => {
    const c = setup();
    const a = await draft(c, teaCoffee(c));
    expect(
      (
        await run<PurchaseDetail>(c.svc, "purchaseCancel", {
          id: a.order.id,
          reason: "не нужно",
        })
      ).order,
    ).toMatchObject({ status: "cancelled" });
    const b = await sent(c);
    expect(await expected(c, c.tea.id)).toBe(20000);
    await receive(c, b.order.id, [{ product: c.tea.id, qty: 5000 }]);
    await expect(
      run(c.svc, "purchaseCancel", { id: b.order.id, reason: "" }),
    ).rejects.toThrow(/закройте/);
    const closed = await run<PurchaseDetail>(c.svc, "purchaseClose", {
      id: b.order.id,
      note: "Поставщик не довёз",
    });
    expect(closed.order.status).toBe("closed");
    expect(closed.order.note).toContain("Поставщик не довёз");
    // недопоставленное больше не ожидается
    expect(await expected(c, c.tea.id)).toBe(0);
    await expect(
      run(c.svc, "purchaseClose", { id: b.order.id, note: "" }),
    ).rejects.toThrow(/недоступно/);
    // удаление: черновик можно, утверждённый — нет
    const dr = await draft(c, teaCoffee(c));
    await run(c.svc, "purchaseDelete", { id: dr.order.id });
    await expect(run(c.svc, "purchase", { id: dr.order.id })).rejects.toThrow(
      /не найден/,
    );
    const ap = await draft(c, teaCoffee(c));
    await run(c.svc, "purchaseApprove", { id: ap.order.id });
    await expect(
      run(c.svc, "purchaseDelete", { id: ap.order.id }),
    ).rejects.toThrow(/только черновик/);
    const list = await run<PurchaseOrderRow[]>(c.svc, "purchases", {
      status: "open",
    });
    expect(list.map((o) => o.status).sort()).toEqual(["approved"]);
    const everything = await run<PurchaseOrderRow[]>(c.svc, "purchases", {});
    expect(everything).toHaveLength(3);
    expect(
      await run<PurchaseOrderRow[]>(c.svc, "purchases", {
        status: "cancelled",
      }),
    ).toHaveLength(1);
  });
  it("validates suppliers, points, products and quantities", async () => {
    const c = setup();
    c.l.saveSupplier({
      id: c.beta.id,
      name: "Бета",
      contact: "",
      active: false,
    });
    await expect(
      run(c.svc, "purchaseSave", {
        supplier: c.beta.id,
        store: c.store.id,
        lines: [{ product: c.tea.id, qty: 1000 }],
      }),
    ).rejects.toThrow(/неактивен/);
    // неудачное сохранение не расходует номер
    expect(
      (await draft(c, [{ product: c.tea.id, qty: 1000 }])).order.number,
    ).toMatch(/-0001$/);
    await expect(
      draft(c, [
        { product: c.tea.id, qty: 1000 },
        { product: c.tea.id, qty: 2000 },
      ]),
    ).rejects.toThrow(/Объедините/);
    await expect(draft(c, [{ product: c.tea.id, qty: 1500 }])).rejects.toThrow(
      /целого количества/,
    );
    await expect(draft(c, [{ product: c.tea.id, qty: 0 }])).rejects.toThrow();
    await expect(draft(c, [])).rejects.toThrow();
    await expect(
      run(c.svc, "purchaseSave", {
        supplier: c.alpha.id,
        store: randomUUID(),
        lines: [{ product: c.tea.id, qty: 1000 }],
      }),
    ).rejects.toThrow();
    c.l.saveProduct({ ...c.tea, active: false });
    await expect(draft(c, [{ product: c.tea.id, qty: 1000 }])).rejects.toThrow(
      /архивирован/,
    );
    await expect(
      draft(c, [{ product: c.sugar.id, qty: 1000 }], { id: randomUUID() }),
    ).resolves.toBeTruthy();
  });
  it("protects approved orders and receipts in the database itself", async () => {
    const c = setup();
    const order = await sent(c);
    await receive(c, order.order.id, [{ product: c.tea.id, qty: 5000 }]);
    const db = c.svc.db;
    expect(() => db.run("UPDATE purchase_lines SET qty=1000")).toThrow(
      /неизменяемы/,
    );
    expect(() => db.run("UPDATE purchase_lines SET price=1")).toThrow(
      /неизменяемы/,
    );
    expect(() => db.run("DELETE FROM purchase_lines")).toThrow(
      /нельзя удалять/,
    );
    expect(() => db.run("UPDATE purchase_lines SET received=0")).toThrow(
      /не может уменьшаться/,
    );
    expect(() => db.run("DELETE FROM purchase_receipts")).toThrow(
      /нельзя удалять/,
    );
    expect(() => db.run("UPDATE purchase_receipts SET invoice='X'")).toThrow(
      /неизменяемы/,
    );
    expect(() => db.run("UPDATE purchase_orders SET number='PO-X'")).toThrow(
      /неизменяемы/,
    );
    expect(() =>
      db.run("UPDATE purchase_orders SET supplier=?", c.beta.id),
    ).toThrow(/неизменяемы/);
    expect(() => db.run("DELETE FROM purchase_orders")).toThrow(
      /нельзя удалять/,
    );
    // принять больше заказанного не даёт и сама таблица
    expect(() => db.run("UPDATE purchase_lines SET received=qty+1")).toThrow();
  });
  it("audits every step", async () => {
    const c = setup();
    const order = await sent(c);
    await receive(c, order.order.id, [{ product: c.tea.id, qty: 1000 }]);
    const actions = c.svc.db
      .all<{ action: string }>(
        "SELECT action FROM audit WHERE action LIKE 'purchase.%' ORDER BY id",
      )
      .map((r) => r.action);
    expect(actions).toEqual([
      "purchase.create",
      "purchase.approve",
      "purchase.send",
      "purchase.receive",
    ]);
  });
});

describe("Reconciliation with the supplier's invoice", () => {
  async function invoice(c: Ctx, rows: (string | number)[][]) {
    const file = path.join(c.dir, `накладная-${randomUUID()}.xlsx`);
    await c.svc.excel.write(file, ["Артикул", "Количество", "Цена"], rows);
    const preview = await c.svc.excel.open(file);
    return { token: preview.token, sheet: preview.sheets[0].name };
  }
  const mapping = { sku: "Артикул", quantity: "Количество", price: "Цена" };
  it("finds shortages, price differences, extra and unknown items", async () => {
    const c = setup();
    const order = await draft(c, teaCoffee(c));
    const file = await invoice(c, [
      ["T-1", 18, 8],
      ["C-1", 5, 31],
      ["S-1", 3, 4],
      ["X-9", 2, 5],
      ["T-1", "abc", 8],
      ["", "", ""],
    ]);
    const r = await run<Reconciliation>(c.svc, "purchaseReconcile", {
      id: order.order.id,
      ...file,
      mapping,
    });
    const by = Object.fromEntries(r.rows.map((x) => [x.sku, x.status]));
    expect(by["T-1"]).toEqual(["qtyLess"]);
    expect(by["C-1"]).toEqual(["priceDiff"]);
    expect(by["S-1"]).toEqual(["notInOrder"]);
    expect(by["X-9"]).toEqual(["unknownSku"]);
    expect(r.rows[0]).toMatchObject({
      sku: "C-1" === r.rows[0].sku ? "C-1" : "T-1",
    });
    const tea = r.rows.find((x) => x.sku === "T-1")!;
    expect(tea).toMatchObject({
      ordered: 20000,
      invoiceQty: 18000,
      invoicePrice: 800,
      invoiceRows: [2],
    });
    // строка с нечитаемым количеством попадает в ошибки с номером строки файла
    expect(r.errors).toEqual([expect.objectContaining({ row: 6 })]);
    expect(r.summary).toMatchObject({
      orderTotal: 31000,
      invoiceTotal: 32100,
      difference: 1100,
      ok: 0,
      problems: 4,
    });
  });
  it("reports items missing from the invoice and accepts a matching invoice", async () => {
    const c = setup();
    const order = await draft(c, teaCoffee(c));
    const partial = await invoice(c, [["T-1", 20, 8]]);
    const r = await run<Reconciliation>(c.svc, "purchaseReconcile", {
      id: order.order.id,
      ...partial,
      mapping,
    });
    expect(r.rows.find((x) => x.sku === "C-1")!.status).toEqual([
      "notInInvoice",
    ]);
    expect(r.rows.find((x) => x.sku === "T-1")!.status).toEqual(["ok"]);
    const exact = await invoice(c, [
      ["T-1", 20, 8],
      ["C-1", 5, 30],
    ]);
    const ok = await run<Reconciliation>(c.svc, "purchaseReconcile", {
      id: order.order.id,
      ...exact,
      mapping,
    });
    expect(ok.summary).toMatchObject({ ok: 2, problems: 0, difference: 0 });
    // без цены в накладной используется цена заказа
    const noPrice = await invoice(c, [
      ["T-1", 20, ""],
      ["C-1", 5, ""],
    ]);
    const np = await run<Reconciliation>(c.svc, "purchaseReconcile", {
      id: order.order.id,
      ...noPrice,
      mapping,
    });
    expect(np.summary.difference).toBe(0);
  });
  it("complains about unknown columns and saves a report on request", async () => {
    const c = setup();
    const order = await draft(c, teaCoffee(c));
    const file = await invoice(c, [["T-1", 18, 8]]);
    await expect(
      run(c.svc, "purchaseReconcile", {
        id: order.order.id,
        ...file,
        mapping: { ...mapping, sku: "Нет такого" },
      }),
    ).rejects.toThrow(/Столбец не найден/);
    const out = path.join(c.dir, "сверка.csv");
    await run(
      c.svc,
      "purchaseReconcile",
      { id: order.order.id, ...file, mapping, export: true },
      out,
    );
    const text = fs.readFileSync(out, "utf8");
    expect(text).toContain("qtyLess");
    expect(text).toContain("notInInvoice");
  });
});

describe("Price comparison and export", () => {
  it("compares supplier prices and ranks products by the saving potential", async () => {
    const c = setup();
    const rows = await run<PriceCompareRow[]>(c.svc, "priceCompare", {});
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sku: "T-1",
      bestSupplier: c.beta.id,
      bestPrice: 700,
      spreadPercent: 14.3,
    });
    expect(rows[0].offers.map((o) => [o.supplierName, o.price])).toEqual([
      ["Бета", 700],
      ["Альфа", 800],
    ]);
    expect(
      await run<PriceCompareRow[]>(c.svc, "priceCompare", { search: "чай" }),
    ).toHaveLength(1);
    expect(
      await run<PriceCompareRow[]>(c.svc, "priceCompare", { search: "кофе" }),
    ).toHaveLength(0);
    // неактивный поставщик в сравнении не участвует
    c.l.saveSupplier({
      id: c.beta.id,
      name: "Бета",
      contact: "",
      active: false,
    });
    const after = await run<PriceCompareRow[]>(c.svc, "priceCompare", {});
    expect(after[0].offers).toHaveLength(1);
  });
  it("ranks before limiting and reads ranked prices and offers from the same SQLite snapshot", async () => {
    const c = setup();
    const add = (product: string, supplier: string, price: number) =>
      run(c.svc, "productSupplierSave", { product, supplier, price });
    await add(c.coffee.id, c.alpha.id, 100);
    await add(c.coffee.id, c.beta.id, 300);
    await add(c.sugar.id, c.alpha.id, 0);
    const other = new Database(c.svc.db.file);
    const readOffers = c.svc.db.iterate.bind(c.svc.db);
    const changePrice = vi.spyOn(c.svc.db, "iterate").mockImplementationOnce((sql, ...params) => {
      other.run("UPDATE product_suppliers SET price=? WHERE product=? AND supplier=?", 400, c.coffee.id, c.alpha.id);
      return readOffers(sql, ...params);
    });
    try {
      const before = await run<PriceCompareRow[]>(c.svc, "priceCompare", { limit: 1 });
      expect(changePrice).toHaveBeenCalledOnce();
      expect(before).toMatchObject([{
        sku: "C-1",
        bestPrice: 100,
        bestSupplier: c.alpha.id,
        spreadPercent: 200,
        offers: [{ price: 100 }, { price: 300 }],
      }]);
      const after = await run<PriceCompareRow[]>(c.svc, "priceCompare", { search: "кофе" });
      expect(after).toMatchObject([{
        sku: "C-1",
        bestPrice: 300,
        bestSupplier: c.beta.id,
        spreadPercent: 33.3,
        offers: [{ price: 300 }, { price: 400 }],
      }]);
      expect(await run<PriceCompareRow[]>(c.svc, "priceCompare", { search: "S-1" })).toEqual([]);
    } finally {
      changePrice.mockRestore();
      other.close();
    }
  });
  it("exports an order with supplier codes and a total row", async () => {
    const c = setup();
    const d = await draft(c, teaCoffee(c));
    const out = path.join(c.dir, "заказ.csv");
    await run(c.svc, "purchaseExport", { id: d.order.id }, out);
    const lines = fs
      .readFileSync(out, "utf8")
      .replace(/^﻿/, "")
      .trim()
      .split(/\r?\n/)
      .map((l) => l.split(";"));
    expect(lines[0]).toContain("Код поставщика");
    expect(lines).toHaveLength(4); // заголовок + 2 позиции + итого
    const tea = lines.find((l) => l[3] === "T-1")!;
    expect(tea.slice(3, 10)).toEqual([
      "T-1",
      "A-T",
      "Чай",
      "pcs",
      "20",
      "8",
      "160",
    ]);
    expect(lines.at(-1)![5]).toBe("Итого");
    expect(lines.at(-1)![9]).toBe("310");
  });
});

describe("Schema v5", () => {
  it("migrates an old database and keeps the integrity check clean", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-v5-"));
    dirs.push(dir);
    const file = path.join(dir, "storeflow.sqlite");
    fs.copyFileSync(path.resolve("test/fixtures/v1-demo.sqlite"), file);
    const db = new Database(file);
    try {
      const tables = db
        .all<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type='table'",
        )
        .map((t) => t.name);
      for (const name of [
        "purchase_orders",
        "purchase_lines",
        "purchase_receipts",
        "numbering",
      ])
        expect(tables).toContain(name);
    } finally {
      db.close();
    }
    expect(Database.diagnose(file, false).issues).toEqual([]);
  });
});
