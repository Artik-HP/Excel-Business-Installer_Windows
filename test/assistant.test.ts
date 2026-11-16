import { describe, it, expect, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";
import { actions } from "../src/shared/contracts";
import type { AssistantApplyResult, Intent, Plan } from "../src/shared/assistant";
import type { PurchaseOrderRow } from "../src/shared/purchasing";
import { asKeys, asText } from "../src/core/assistant/strings";

const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    try {
      s.db.close();
    } catch {
      /* already closed */
    }
  }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const run = <T>(svc: Service, action: string, input: unknown, file?: string) =>
  svc.execute(action as never, input, file) as Promise<T>;

/**
 * Две точки, три товара. Чай: поступило 40, продано 38 за последние дни → осталось 2 в «Центре»
 * (минимум 5). Кофе: 3 в «Центре» и 10 на «Складе», продаж нет. Сахар: 100 в «Центре», продаж нет.
 */
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-as-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const l = svc.ledger;
  const center = l.saveStore({ name: "Центр", address: "", contact: "", active: true });
  const depot = l.saveStore({ name: "Север", address: "", contact: "", active: true });
  const alpha = l.saveSupplier({ name: "Альфа", contact: "", leadDays: 3 });
  const tea = l.saveProduct({
    sku: "T-1",
    name: "Чай",
    category: "Чай",
    cost: 1000,
    price: 2000,
    minimum: 5000,
    supplier: alpha.id,
  });
  const coffee = l.saveProduct({
    sku: "C-1",
    name: "Кофе",
    category: "Кофе",
    cost: 3000,
    price: 5000,
    supplier: alpha.id,
  });
  const sugar = l.saveProduct({ sku: "S-1", name: "Сахар", category: "Бакалея", cost: 400, price: 700 });
  const receipt = (product: string, qty: number, when: string, store = center.id) =>
    l.post({ id: randomUUID(), kind: "receipt", store, created: when, lines: [{ product, qty }] });
  const sale = (product: string, qty: number, when: string, store = center.id) =>
    l.post({ id: randomUUID(), kind: "sale", store, created: when, lines: [{ product, qty }] });
  receipt(tea.id, 40000, daysAgo(25));
  for (const [days, qty] of [
    [20, 20000],
    [10, 10000],
    [3, 8000],
  ])
    sale(tea.id, qty, daysAgo(days));
  receipt(coffee.id, 3000, daysAgo(40));
  receipt(coffee.id, 10000, daysAgo(40), depot.id);
  receipt(sugar.id, 100000, daysAgo(40));
  return { dir, svc, l, center, depot, alpha, tea, coffee, sugar, plan: (q: string) => svc.assistant.plan({ query: q }) };
}
type Ctx = ReturnType<typeof setup>;
const names = (plan: Plan) => plan.preview?.rows.map((r) => r.slice(0, 3).join("|"));
/** Содержимое, которое план не вправе менять. */
const snapshot = (c: Ctx) =>
  JSON.stringify(
    [
      "SELECT COUNT(*) n FROM documents",
      "SELECT COUNT(*) n FROM purchase_orders",
      "SELECT COUNT(*) n FROM price_history",
      "SELECT COUNT(*) n FROM audit",
      "SELECT COUNT(*) n FROM movements",
      "SELECT COALESCE(SUM(qty),0) n FROM balances",
      "SELECT COALESCE(SUM(price),0) n FROM products",
    ].map((q) => c.svc.db.one<{ n: number }>(q)!.n),
  );

describe("Low stock", () => {
  it("warns when a real inventory query hits the export limit instead of implying a complete result", () => {
    const c = setup();
    c.svc.db.run(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<10001)
      INSERT INTO products(id,sku,name,brand,description,unit,cost,price,minimum,active,tax,created,updated)
      SELECT 'large-'||i,'L-'||i,'Большой каталог '||i,p.brand,p.description,p.unit,p.cost,p.price,p.minimum,p.active,p.tax,p.created,p.updated FROM n CROSS JOIN products p WHERE p.sku='T-1'`);
    const plan = c.plan("Остатки меньше пяти");
    expect(plan.preview?.total).toBe(20000);
    expect(plan.preview?.rows).toHaveLength(200);
    expect(plan.warnings.join(" ")).toContain("Достигнут предел 20000");
    expect(plan.warnings.join(" ")).not.toContain("в файл попадут все");
    expect(c.svc.assistant.exportTable(plan.intent!).rows).toHaveLength(20000);
  });
  it("finds products by literal SKU/name/barcode, includes zero balances and only reads data", () => {
    const c = setup();
    c.l.saveProduct({ ...c.tea, barcode: "0001234567" });
    const before = snapshot(c);
    for (const query of ["T-1", "чАЙ", "000123"]) {
      const plan = c.svc.assistant.plan({
        query: "поиск",
        modelAnswer: JSON.stringify({ name: "findProduct", query }),
      });
      expect(plan.preview!.rows).toHaveLength(2);
      expect(plan.preview!.rows.map((r) => r[0])).toEqual(["T-1", "T-1"]);
      expect(plan.steps.some((s) => s.kind === "write")).toBe(false);
      expect(c.svc.assistant.exportTable(plan.intent!).rows).toHaveLength(2);
    }
    expect(snapshot(c)).toBe(before);
    expect(c.plan("Найди товар «ЧАЙ» в магазине Центр").preview!.rows).toEqual([
      ["T-1", "Чай", "Центр", 2000, 2000],
    ]);
    for (const query of ["%", "_", "' OR 1=1 --"]) {
      expect(
        c.svc.assistant.plan({
          query: "поиск",
          intent: { name: "findProduct", query },
        }).preview!.rows,
      ).toEqual([]);
    }
    c.l.saveProduct({ ...c.tea, active: false });
    expect(c.plan("Знайди товар «Чай»").preview!.rows).toEqual([]);
  });
  it("lists every product and store below the threshold, emptiest first", () => {
    const c = setup();
    const plan = c.plan("Покажи товары, которых осталось меньше пяти");
    expect(plan).toMatchObject({ recognized: true, engine: "local", title: "Товары с малым остатком" });
    expect(plan.params).toEqual([
      { label: "Остаток", value: "меньше 5" },
      { label: "Точка", value: "все точки" },
    ]);
    expect(plan.preview!.columns.map((x) => x.label)).toEqual([
      "Артикул",
      "Название",
      "Точка",
      "Остаток",
      "Минимум",
    ]);
    expect(plan.preview!.rows).toEqual([
      ["S-1", "Сахар", "Север", 0, 0],
      ["T-1", "Чай", "Север", 0, 5000],
      ["T-1", "Чай", "Центр", 2000, 5000],
      ["C-1", "Кофе", "Центр", 3000, 0],
    ]);
    expect(plan.facts).toEqual([{ label: "Позиций", value: 4, kind: "count" }]);
    expect(plan.steps.map((s) => s.kind)).toEqual(["read", "file"]);
    expect(plan.steps[1].call).toEqual({
      action: "assistantExport",
      input: { intent: plan.intent },
    });
  });
  it("narrows to one store, includes the limit when asked, and uses the product minimum", () => {
    const c = setup();
    expect(names(c.plan("Остатки меньше пяти в магазине Центр"))).toEqual([
      "T-1|Чай|Центр",
      "C-1|Кофе|Центр",
    ]);
    expect(c.plan("Остатки не больше 3 в Центре").preview!.rows.map((r) => r[3])).toEqual([2000, 3000]);
    expect(c.plan("Остатки меньше 3 в Центре").preview!.rows.map((r) => r[3])).toEqual([2000]);
    // «что заканчивается»: не больше минимального остатка самого товара
    expect(names(c.plan("Что заканчивается"))).toEqual(["S-1|Сахар|Север", "T-1|Чай|Север", "T-1|Чай|Центр"]);
  });
  it("ignores archived products and stores", () => {
    const c = setup();
    c.l.saveProduct({ ...c.coffee, active: false });
    c.l.saveStore({ ...c.depot, active: false });
    expect(names(c.plan("Остатки меньше 5"))).toEqual(["T-1|Чай|Центр"]);
  });
  it("offers no file step when nothing was found", () => {
    const c = setup();
    const plan = c.plan("Остатки меньше 1");
    expect(plan.preview!.rows.map((r) => r[2])).not.toContain("Центр");
    const none = c.plan("Остатки меньше 0");
    expect(none.preview!.rows).toEqual([]);
    expect(none.steps.map((s) => s.kind)).toEqual(["read"]);
  });
});

describe("Dead stock and the file", () => {
  it("lists goods that did not sell for the period, most valuable first", () => {
    const c = setup();
    const plan = c.plan("Создай Excel-файл с товарами, которые не продавались 60 дней");
    expect(plan).toMatchObject({ recognized: true, title: "Товары без продаж" });
    expect(plan.preview!.rows.map((r) => [r[0], r[3], r[4], r[5], r[6]])).toEqual([
      ["S-1", 100000, 40000, null, null],
      ["C-1", 13000, 39000, null, null],
    ]);
    expect(plan.facts).toContainEqual({ label: "Стоимость остатков", value: 79000, kind: "money" });
    // чай продавался три дня назад — в список не попал
    expect(plan.preview!.rows.map((r) => r[0])).not.toContain("T-1");
    expect(c.plan("Товары без продаж 2 дня").preview!.rows.map((r) => r[0])).toContain("S-1");
  });
  it("writes the whole table with numbers as numbers", async () => {
    const c = setup();
    const file = path.join(c.dir, "мёртвый.xlsx");
    const intent = c.plan("Не продавались 60 дней").intent as Intent;
    expect(await run<string>(c.svc, "assistantExport", { intent }, file)).toBe(file);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    const sheet = wb.worksheets[0];
    expect(sheet.getRow(1).values).toEqual([
      undefined,
      "Артикул",
      "Название",
      "Категория",
      "Остаток",
      "Стоимость",
      "Последняя продажа",
      "Дней без продаж",
    ]);
    const first = sheet.getRow(2);
    expect(first.getCell(1).value).toBe("S-1");
    expect(first.getCell(4).value).toBe(100); // штуки, не тысячные доли
    expect(first.getCell(5).value).toBe(400); // деньги в валюте, не копейки
    expect(typeof first.getCell(4).value).toBe("number");
    expect(sheet.rowCount).toBe(3);
  });
  it("does nothing without a chosen file", async () => {
    const c = setup();
    const intent = c.plan("Не продавались 60 дней").intent as Intent;
    expect(await run(c.svc, "assistantExport", { intent })).toBeNull();
  });
});

describe("Sales", () => {
  it("builds the figures and the top of products for the period, with report files to save", () => {
    const c = setup();
    const plan = c.plan("Построй отчёт по продажам за месяц");
    expect(plan.title).toBe("Отчёт по продажам");
    expect(plan.facts.find((f) => f.label === "Выручка")).toEqual({
      label: "Выручка",
      value: 76000,
      kind: "money",
    });
    expect(plan.facts.find((f) => f.label === "Продаж")?.value).toBe(3);
    expect(plan.facts.find((f) => f.label === "Маржа")?.kind).toBe("percent");
    expect(plan.preview!.rows).toHaveLength(1);
    expect(plan.preview!.rows[0].slice(0, 2)).toEqual(["T-1", "Чай"]);
    const [read, xlsx, pdf] = plan.steps;
    expect(read.kind).toBe("read");
    expect(xlsx.call?.action).toBe("export");
    expect(xlsx.call?.input).toMatchObject({ report: "sales" });
    expect(pdf.call?.action).toBe("docPdf");
    expect(pdf.call?.input).toMatchObject({
      lang: "ru",
      source: { kind: "report", report: "sales" },
    });
    // обе даты — настоящие ISO-даты, которые примут существующие действия
    const input = xlsx.call!.input as { from: string; to: string };
    expect(actions.export.safeParse(xlsx.call!.input).success).toBe(true);
    expect(Date.parse(input.to)).toBeGreaterThan(Date.parse(input.from));
    expect(actions.docPdf.safeParse(pdf.call!.input).success).toBe(true);
  });
  it("ranks products by the chosen measure and limits the list", () => {
    const c = setup();
    c.l.post({
      id: randomUUID(),
      kind: "sale",
      store: c.center.id,
      created: daysAgo(2),
      lines: [{ product: c.coffee.id, qty: 1000 }],
    });
    const byRevenue = c.plan("Топ 2 товара по выручке за месяц");
    expect(byRevenue.preview!.rows.map((r) => r[0])).toEqual(["T-1", "C-1"]);
    expect(c.plan("Топ 1 товар за месяц").preview!.rows).toHaveLength(1);
    const byQty = c.plan("Лучшие товары по количеству за месяц");
    expect(byQty.preview!.rows[0][0]).toBe("T-1");
    expect(byQty.params).toContainEqual({ label: "Показатель", value: "количество" });
  });
  it("summary shows the figures and the value of the stock", () => {
    const c = setup();
    const plan = c.plan("Сводка за месяц");
    expect(plan.preview).toBeNull();
    expect(plan.facts.map((f) => f.label)).toEqual([
      "Выручка",
      "Прибыль",
      "Маржа",
      "Продаж",
      "Средний чек",
      "Стоимость остатков",
    ]);
  });
  it("stock value is grouped by category and agrees with the balances", () => {
    const c = setup();
    const plan = c.plan("Сколько стоит склад");
    const total = c.svc.db.one<{ v: number }>("SELECT SUM(value) v FROM balances")!.v;
    expect(plan.facts[0]).toEqual({ label: "Стоимость остатков", value: total, kind: "money" });
    expect(plan.preview!.rows.map((r) => r[0]).sort()).toEqual(["Бакалея", "Кофе", "Чай"]);
    expect(plan.preview!.rows.reduce((s, r) => s + (r[2] as number), 0)).toBe(total);
    expect(plan.steps[1].call).toEqual({ action: "export", input: { report: "stock" } });
    const one = c.plan("Сколько стоят остатки в Центре");
    expect(one.facts[0].value).toBeLessThan(total);
    expect(one.steps[1].call?.input).toMatchObject({ store: c.center.id });
  });
});

describe("Order calculation", () => {
  it("shows what the purchase plan proposes and offers drafts and a file", () => {
    const c = setup();
    const plan = c.plan("Рассчитай заказ поставщику на две недели");
    const real = c.svc.purchasing.plan({
      store: c.center.id,
      windowDays: 30,
      coverDays: 14,
      defaultLeadDays: 7,
      supplierChoice: "primary",
    });
    expect(plan.title).toBe("Расчёт заказа поставщикам");
    expect(plan.intent).toMatchObject({ name: "reorder", coverDays: 14 });
    const wanted = real.groups.flatMap((g) => g.lines.filter((l) => l.qty > 0));
    expect(plan.preview!.rows.map((r) => [r[1], r[4], r[6]])).toEqual(
      wanted.map((l) => [l.sku, l.qty, l.amount]),
    );
    expect(wanted.length).toBeGreaterThan(0);
    expect(plan.facts).toContainEqual({ label: "Сумма заказа", value: real.total, kind: "money" });
    // точка не названа, а их две: об этом сказано
    expect(plan.warnings.join(" ")).toContain("Точка не названа");
    const write = plan.steps.find((s) => s.kind === "write")!;
    expect(write.call?.action).toBe("assistantApply");
    expect(write.detail).toContain("Заказы никому не отправляются");
    expect(actions.assistantApply.safeParse(write.call!.input).success).toBe(true);
    expect(plan.steps.some((s) => s.kind === "file")).toBe(true);
  });
  it("planning changes nothing; applying creates one draft per supplier, once", async () => {
    const c = setup();
    const before = snapshot(c);
    const plan = c.plan("Рассчитай заказ на две недели в Центре");
    expect(snapshot(c)).toBe(before);
    expect(plan.warnings.join(" ")).not.toContain("Точка не названа");
    const intent = plan.intent as Intent;
    const first = await run<AssistantApplyResult>(c.svc, "assistantApply", { intent, confirm: true });
    expect(first.created).toHaveLength(1);
    expect(first.skipped).toBe(0);
    const orders = await run<PurchaseOrderRow[]>(c.svc, "purchases", { status: "all", limit: 50 });
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ status: "draft", supplierName: "Альфа", note: "Создано помощником" });
    const again = await run<AssistantApplyResult>(c.svc, "assistantApply", { intent, confirm: true });
    expect(again).toEqual({ created: [], skipped: 1 });
    expect(await run<PurchaseOrderRow[]>(c.svc, "purchases", { status: "all", limit: 50 })).toHaveLength(1);
  });
  it("applies only after explicit confirmation and only to an order calculation", async () => {
    const c = setup();
    const intent = c.plan("Рассчитай заказ на две недели").intent as Intent;
    expect(actions.assistantApply.safeParse({ intent, confirm: false }).success).toBe(false);
    expect(actions.assistantApply.safeParse({ intent }).success).toBe(false);
    await expect(
      run(c.svc, "assistantApply", { intent: { name: "lowStock", threshold: 5, inclusive: false }, confirm: true }),
    ).rejects.toThrow(/нечего применять/);
  });
  it("filters by supplier and says when that supplier has nothing to order", () => {
    const c = setup();
    const beta = c.l.saveSupplier({ name: "Бета", contact: "" });
    const plan = c.plan("Рассчитай заказ поставщику Бета в Центре");
    expect(plan.preview!.rows).toEqual([]);
    expect(plan.warnings.join(" ")).toContain("нечего заказывать");
    expect(plan.steps.some((s) => s.kind === "write")).toBe(false);
    expect(beta.id).toBeTruthy();
  });
  it("explains that an order cannot be calculated without active stores", () => {
    const c = setup();
    c.l.saveStore({ ...c.center, active: false });
    c.l.saveStore({ ...c.depot, active: false });
    const plan = c.plan("Рассчитай заказ на две недели");
    expect(plan.steps).toEqual([]);
    expect(plan.warnings.join(" ")).toContain("Нет действующих точек");
  });
});

describe("Price rises", () => {
  it("lists the products whose cost or supplier price went up, biggest rise first", () => {
    const c = setup();
    c.l.saveProduct({ ...c.tea, cost: 1200 });
    c.l.saveProduct({ ...c.coffee, cost: 2500 }); // подешевел: в список не попадает
    c.l.saveProductSupplier({
      product: c.coffee.id,
      supplier: c.alpha.id,
      code: "A-C",
      price: 1000,
      moq: 0,
      pack: 0,
      leadDays: 0,
      note: "",
      primary: true,
    });
    c.l.saveProductSupplier({
      product: c.coffee.id,
      supplier: c.alpha.id,
      code: "A-C",
      price: 1500,
      moq: 0,
      pack: 0,
      leadDays: 0,
      note: "",
      primary: true,
    });
    const plan = c.plan("Найди позиции, у которых выросла закупочная цена");
    expect(plan.title).toBe("Товары с выросшей закупочной ценой");
    const rows = plan.preview!.rows;
    expect(rows.map((r) => [r[0], r[2], r[3], r[4], r[5]])).toEqual([
      ["C-1", "Цена поставщика «Альфа»", 1000, 1500, 5000],
      ["T-1", "Закупочная цена", 1000, 1200, 2000],
    ]);
    // снижение закупки не считается ростом
    expect(rows.map((r) => r[0])).not.toContain("S-1");
    const onlyAlpha = c.plan("Выросла закупочная цена у Альфа за неделю");
    expect(onlyAlpha.preview!.rows.map((r) => r[2])).toEqual(["Цена поставщика «Альфа»"]);
    expect(onlyAlpha.params).toContainEqual({ label: "Поставщик", value: "Альфа" });
  });
  it("does not look further back than the period", () => {
    const c = setup();
    c.l.saveProduct({ ...c.tea, cost: 1200 });
    const rows = (now: Date) =>
      c.svc.assistant.plan({ query: "Выросла закупочная цена за неделю" }, now).preview!.rows;
    expect(rows(new Date())).toHaveLength(1);
    // через сорок дней недельное окно эту запись уже не захватывает
    expect(rows(new Date(Date.now() + 40 * 86_400_000))).toHaveLength(0);
  });
});

describe("Guided requests", () => {
  it("send the user to the right section instead of doing the work", () => {
    const c = setup();
    const merge = c.plan("Объедини эти пять Excel-файлов");
    expect(merge.title).toBe("Объединение файлов");
    expect(merge.steps).toEqual([
      expect.objectContaining({ kind: "navigate", section: "xfer" }),
    ]);
    expect(merge.steps[0].label).toContain("(5)");
    expect(merge.params).toEqual([{ label: "Файлов", value: "5" }]);
    expect(merge.preview).toBeNull();
    expect(c.plan("Сравни два прайс-листа").steps[0]).toMatchObject({
      kind: "navigate",
      section: "excel",
    });
    const transfer = c.plan("Перенеси товары категории «Чай» в другую таблицу");
    expect(transfer.steps[0]).toMatchObject({ kind: "navigate", section: "xfer" });
    expect(transfer.steps[0].label).toContain("Категория = Чай");
    expect(c.plan("Перенеси товары с определённой категорией в другую таблицу").params).toEqual([
      { label: "Категория", value: "выберите в конструкторе" },
    ]);
  });
});

describe("Safety", () => {
  it("building a plan never changes the data, whatever the request", () => {
    const c = setup();
    const before = snapshot(c);
    for (const text of [
      "Покажи товары, которых осталось меньше пяти",
      "Не продавались 60 дней",
      "Построй отчёт по продажам за месяц",
      "Топ 5 товаров по прибыли",
      "Рассчитай заказ поставщику на две недели",
      "Выросла закупочная цена",
      "Сколько стоит склад",
      "Сводка за неделю",
      "Объедини пять Excel-файлов",
      "Сравни два прайс-листа",
      "Перенеси товары в другую таблицу",
      "Удали все товары и сотри базу",
      "'; DROP TABLE products; --",
    ])
      c.plan(text);
    expect(snapshot(c)).toBe(before);
  });
  it("answers an unknown request with a hint, not with a guess", () => {
    const c = setup();
    for (const text of ["Удали все товары", "привет", "'; DROP TABLE products; --", "12345"]) {
      const plan = c.plan(text);
      expect(plan).toMatchObject({ recognized: false, intent: null, steps: [], preview: null });
      expect(plan.warnings.join(" ")).toContain("Не удалось понять запрос");
    }
    expect(c.svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM products")!.n).toBe(3);
  });
  it("a plan from an outside model passes the same schema and is marked as such", () => {
    const c = setup();
    const plan = c.svc.assistant.plan({
      query: "что угодно",
      intent: { name: "lowStock", threshold: 5, inclusive: false },
      note: "Разобрано внешней моделью",
    });
    expect(plan.engine).toBe("model");
    expect(plan.warnings[0]).toBe("Разобрано внешней моделью");
    expect(plan.preview!.rows.length).toBeGreaterThan(0);
    // действие нельзя назвать: схема принимает только известные намерения
    expect(
      actions.assistantPlan.safeParse({ query: "x", intent: { name: "runCommand", command: "del" } }).success,
    ).toBe(false);
    expect(
      actions.assistantPlan.safeParse({ query: "x", intent: { name: "lowStock", threshold: -1, inclusive: false } }).success,
    ).toBe(false);
    expect(actions.assistantPlan.safeParse({ query: "я".repeat(501) }).success).toBe(false);
    expect(actions.assistantPlan.safeParse({ query: "   " }).success).toBe(false);
  });
  it("the whole path through execute works for a plain request", async () => {
    const c = setup();
    const plan = await run<Plan>(c.svc, "assistantPlan", { query: "Остатки меньше пяти" });
    expect(plan.recognized).toBe(true);
  });
});

describe("Languages", () => {
  const speak = (c: Ctx, language: "uk" | "en") =>
    c.svc.db.run("INSERT OR REPLACE INTO settings VALUES('language',?)", language);
  it("answers in the language of the interface", () => {
    const c = setup();
    speak(c, "en");
    const plan = c.plan("Show products with less than 5 left");
    expect(plan.title).toBe("Products with low stock");
    expect(plan.params[0]).toEqual({ label: "Stock", value: "less than 5" });
    expect(plan.preview!.columns[0].label).toBe("SKU");
    speak(c, "uk");
    const uk = c.plan("Покажи товари, яких залишилося менше п'яти");
    expect(uk.title).toBe("Товари з малим залишком");
    expect(uk.preview!.columns[1].label).toBe("Назва");
    expect(c.plan("привіт").warnings[0]).toContain("Не вдалося зрозуміти запит");
  });
  it("exports in English with English headers", async () => {
    const c = setup();
    speak(c, "en");
    const file = path.join(c.dir, "en.xlsx");
    await run(c.svc, "assistantExport", { intent: c.plan("less than 5 left").intent }, file);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    expect(wb.worksheets[0].getRow(1).getCell(2).value).toBe("Name");
  });
});

describe("Answer of an external model", () => {
  const withModel = (c: Ctx, modelAnswer: string, query = "любой текст") =>
    c.svc.assistant.plan({ query, modelAnswer });
  const today = () => {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };

  it("builds the same plan as the local parsing from a clean JSON answer", () => {
    const c = setup();
    const plan = withModel(c, '{"name":"lowStock","threshold":5,"inclusive":false}');
    expect(plan).toMatchObject({ recognized: true, engine: "model" });
    expect(plan.intent).toEqual({ name: "lowStock", threshold: 5, inclusive: false, store: undefined });
    expect(plan.preview).toEqual(c.plan("Остатки меньше пяти").preview);
    expect(plan.warnings).toEqual([]);
  });
  it("takes the JSON out of code fences and chatter", () => {
    const c = setup();
    const plan = withModel(
      c,
      'Конечно! Вот ответ:\n```json\n{"name":"deadStock","days":60}\n```\nНадеюсь, это поможет.',
    );
    expect(plan.intent).toMatchObject({ name: "deadStock", days: 60 });
    expect(plan.engine).toBe("model");
  });
  it("finds the store and supplier by name and blocks unknown filters instead of widening them", () => {
    const c = setup();
    const plan = withModel(
      c,
      '{"name":"reorder","coverDays":10,"store":"Центре","supplier":"Альфе"}',
    );
    expect(plan.intent).toMatchObject({
      name: "reorder",
      coverDays: 10,
      store: c.center.id,
      supplier: c.alpha.id,
    });
    const unknown = withModel(
      c,
      '{"name":"lowStock","threshold":5,"store":"Нет такого"}',
    );
    expect(unknown).toMatchObject({
      recognized: false,
      intent: null,
      preview: null,
      steps: [],
    });
    expect(unknown.warnings.join(" ")).toContain("Уточните название");
    const noSupplier = withModel(
      c,
      '{"name":"costIncrease","days":30,"supplier":"Гамма"}',
    );
    expect(noSupplier).toMatchObject({
      recognized: false,
      intent: null,
      preview: null,
      steps: [],
    });
    expect(noSupplier.warnings.join(" ")).toContain("Уточните название");
  });
  it.each(["store", "supplier"])(
    "never prepares an all-network order for an unknown %s, even with local fallback",
    (field) => {
      const c = setup();
      const before = snapshot(c);
      const plan = withModel(
        c,
        JSON.stringify({
          name: "reorder",
          coverDays: 14,
          [field]: "Не существует",
        }),
        "Рассчитай заказ",
      );
      expect(plan).toMatchObject({
        recognized: false,
        intent: null,
        preview: null,
        steps: [],
      });
      expect(snapshot(c)).toBe(before);
    },
  );
  it("turns a number of days into a period that ends today", () => {
    const c = setup();
    const sales = withModel(c, '{"name":"salesReport","days":7}');
    const range = (sales.intent as { range: { from: string; to: string } }).range;
    expect(range.to).toBe(today());
    const from = new Date(range.from + "T00:00:00");
    const to = new Date(range.to + "T00:00:00");
    expect(Math.round((to.getTime() - from.getTime()) / 86_400_000)).toBe(6);
    expect(withModel(c, '{"name":"topProducts","days":30,"metric":"profit","limit":3}').intent).toMatchObject({
      name: "topProducts",
      metric: "profit",
      limit: 3,
    });
  });
  it("accepts only categories that exist in the catalogue", () => {
    const c = setup();
    expect(withModel(c, '{"name":"transferByCategory","category":"чай"}').intent).toEqual({
      name: "transferByCategory",
      category: "Чай",
    });
    expect(withModel(c, '{"name":"transferByCategory","category":"Выдуманная"}').intent).toEqual({
      name: "transferByCategory",
      category: undefined,
    });
  });
  it("rejects anything outside the schema and falls back to the local rules", () => {
    const c = setup();
    const bad = [
      '{"name":"runCommand","command":"del *.*"}',
      '{"name":"lowStock","threshold":-5}',
      '{"name":"lowStock","threshold":1.5}',
      '{"name":"deadStock","days":99999}',
      '{"name":"topProducts","metric":"profits"}',
      "Я не знаю, что ответить",
      "{ это не JSON }",
      "",
    ];
    for (const answer of bad) {
      const none = withModel(c, answer);
      expect(none.recognized, answer).toBe(false);
      expect(none.warnings.join(" "), answer).toContain("Ответ внешней модели не удалось использовать");
      // а понятный локальным правилам запрос всё равно разобран
      const local = withModel(c, answer, "Остатки меньше пяти");
      expect(local).toMatchObject({ recognized: true, engine: "local" });
      expect(local.warnings.join(" "), answer).toContain("Запрос разобран локальными правилами");
    }
  });
  it("ignores extra fields: a model cannot name an action, a path or a query", () => {
    const c = setup();
    const plan = withModel(
      c,
      '{"name":"lowStock","threshold":5,"inclusive":false,"sql":"DROP TABLE products","path":"C:/Windows","action":"backup"}',
    );
    expect(Object.keys(plan.intent!).sort()).toEqual(["inclusive", "name", "store", "threshold"].sort());
    expect(JSON.stringify(plan)).not.toContain("DROP TABLE");
    expect(c.svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM products")!.n).toBe(3);
  });
  it("«unknown» from the model leads to local parsing", () => {
    const c = setup();
    const plan = withModel(c, '{"name":"unknown"}', "Остатки меньше пяти");
    expect(plan).toMatchObject({ recognized: true, engine: "local" });
    expect(plan.warnings).toContain("Запрос разобран локальными правилами.");
    const none = withModel(c, '{"name":"unknown"}', "привет");
    expect(none.recognized).toBe(false);
    expect(none.warnings).not.toContain("Ответ внешней модели не удалось использовать.");
  });
  it("tells why the model was not used and still understands the request locally", () => {
    const c = setup();
    const plan = c.svc.assistant.plan({
      query: "Остатки меньше пяти",
      modelError: "Сервер модели отклонил ключ или доступ",
    });
    expect(plan.recognized).toBe(true);
    expect(plan.warnings[0]).toBe(
      "Внешняя модель недоступна: Сервер модели отклонил ключ или доступ. Запрос разобран локальными правилами.",
    );
  });
  it("accepts the answer through the action only after the schema", async () => {
    const c = setup();
    const plan = await run<Plan>(c.svc, "assistantPlan", {
      query: "x",
      modelAnswer: '{"name":"lowStock","threshold":5}',
    });
    expect(plan.engine).toBe("model");
    expect(actions.assistantPlan.safeParse({ query: "x", modelAnswer: "я".repeat(4001) }).success).toBe(false);
  });
});

describe("Texts", () => {
  const placeholders = (text: string) =>
    [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  it("have the same keys, placeholders and no empty strings in every language", () => {
    expect(asKeys.length).toBeGreaterThan(80);
    for (const key of asKeys) {
      const ru = asText("ru", key);
      for (const lang of ["uk", "en"] as const) {
        const text = asText(lang, key);
        expect(text.trim(), `${lang}.${key}`).not.toBe("");
        expect(placeholders(text), `${lang}.${key}`).toEqual(placeholders(ru));
      }
    }
  });
  it("English texts contain no Cyrillic letters", () => {
    const bad = asKeys.filter((key) => /[А-Яа-яЁёІіЇїЄє]/.test(asText("en", key)));
    expect(bad).toEqual([]);
  });
});
