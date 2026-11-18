import { describe, it, expect, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";
import { Database } from "../src/core/database";
import { autoMapping } from "../src/core/excel";
import { LATEST_VERSION } from "../src/core/migrations";
import type {
  AvailabilityRow,
  MovementPage,
  PriceHistoryRow,
  ProductSupplierRow,
  ReservationRow,
} from "../src/shared/stock";
import type { IntegrityReport } from "../src/shared/system";
import { receiptDraftIssues } from "../src/renderer/receipt-draft";

it("shows the same low-stock pairs as the KPI, including products without a balance row", () => {
  const { svc, store, other, tea } = setup();
  const p = svc.ledger.saveProduct({ sku: "ZERO", name: "Товар без движения", minimum: 1000 });
  const snapshot = svc.snapshot({ store: store.id, lowStock: true });
  expect(snapshot.lowStock).toBe(true);
  expect(snapshot.balances).toMatchObject([{ store: store.id, product: p.id, qty: 0, value: 0 }]);
  expect(snapshot.metrics.low).toBe(snapshot.balances.length);
  expect(svc.snapshot({ store: other.id, lowStock: true, search: tea.sku }).balances).toMatchObject([{ product: tea.id, qty: 0 }]);
  expect(svc.snapshot({ store: store.id }).balances.map((row) => row.product)).toEqual([tea.id]);
});

it("locates serial, lot expiry and price conflicts using draft row numbers", () => {
  const base = { product: "tea", qty: "1", price: "10,00" };
  expect(receiptDraftIssues([
    { ...base, qty: "2", serials: "A" },
    { ...base, serials: "A", price: "" },
    { ...base, batch: "L", expiry: "2027-01-01" },
    { ...base, batch: "L", expiry: "2027-02-01" },
    { ...base, product: "other", serials: "A" },
  ], new Map([["tea", 1100]]))).toEqual([
    { key: "stReceiptSerialCount", rows: [1] },
    { key: "stReceiptSerialRepeat", rows: [1, 2] },
    { key: "stReceiptBatchExpiry", rows: [3, 4] },
    { key: "stReceiptDifferentCost", rows: [1, 2, 3, 4] },
  ]);
});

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
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-stock-"));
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
    kind: "warehouse",
  });
  const tea = l.saveProduct({
    sku: "T-1",
    name: "Чай",
    cost: 1000,
    price: 2000,
    minimum: 2000,
  });
  l.post({
    id: randomUUID(),
    kind: "receipt",
    store: store.id,
    lines: [{ product: tea.id, qty: 10000 }],
  });
  return { dir, svc, l, store, other, tea };
}
const run = <T>(svc: Service, action: string, input: unknown) =>
  svc.execute(action as never, input) as Promise<T>;
const sale = (
  l: Service["ledger"],
  store: string,
  product: string,
  qty: number,
) =>
  l.post({
    id: randomUUID(),
    kind: "sale",
    store,
    lines: [{ product, qty }],
  });

describe("Schema v4", () => {
  it("is the latest version and passes the integrity check with the new tables", async () => {
    const { svc } = setup();
    expect(LATEST_VERSION).toBeGreaterThanOrEqual(4);
    const report = await run<IntegrityReport>(svc, "integrityCheck", {});
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
    const tables = svc.db
      .all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table'",
      )
      .map((t) => t.name);
    for (const name of ["product_suppliers", "reservations", "price_history"])
      expect(tables).toContain(name);
  });
  it("existing products get neutral defaults after migrating an old database", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-v4-"));
    dirs.push(dir);
    const file = path.join(dir, "storeflow.sqlite");
    fs.copyFileSync(path.resolve("test/fixtures/v1-demo.sqlite"), file);
    const db = new Database(file);
    try {
      expect(db.migratedFrom).toBe(1);
      const p = db.one<Record<string, unknown>>("SELECT * FROM products")!;
      expect(p).toMatchObject({
        wholesale: 0,
        manufacturer: "",
        maximum: 0,
        safety: 0,
        pack: 0,
        shelfDays: 0,
        location: "",
        image: "",
      });
      expect(db.one<{ kind: string }>("SELECT kind FROM stores")!.kind).toBe(
        "store",
      );
      expect(
        db.one<{ active: number; currency: string }>(
          "SELECT active,currency FROM suppliers",
        ),
      ).toMatchObject({ active: 1, currency: "" });
    } finally {
      db.close();
    }
  });
});

describe("Extended product, store and supplier cards", () => {
  it("keeps the extended card when an older client omits the new fields", () => {
    const { l, tea } = setup();
    l.saveProduct({
      ...tea,
      wholesale: 1500,
      manufacturer: "ООО Чай",
      maximum: 50000,
      safety: 3000,
      pack: 12000,
      shelfDays: 365,
      location: "A-3-2",
      image: "tea.jpg",
    });
    // Прежний клиент не знает о новых полях и не передаёт их.
    l.saveProduct({
      id: tea.id,
      sku: "T-1",
      name: "Чай (новая цена)",
      unit: "pcs",
      price: 2100,
      cost: 1000,
      minimum: 2000,
    });
    expect(l.product(tea.id)).toMatchObject({
      name: "Чай (новая цена)",
      price: 2100,
      wholesale: 1500,
      manufacturer: "ООО Чай",
      maximum: 50000,
      safety: 3000,
      pack: 12000,
      shelfDays: 365,
      location: "A-3-2",
      image: "tea.jpg",
    });
  });
  it("validates the extended fields", () => {
    const { l, tea } = setup();
    expect(() =>
      l.saveProduct({ ...tea, minimum: 5000, maximum: 1000 }),
    ).toThrow(/Максимальный запас/);
    for (const image of ["javascript:alert(1)", "file:///C:/x.png", "data:x"])
      expect(() => l.saveProduct({ ...tea, image })).toThrow(/Изображение/);
    expect(() => l.saveProduct({ ...tea, image: "a\u0000b" })).toThrow();
    expect(() => l.saveProduct({ ...tea, shelfDays: -1 })).toThrow();
    for (const image of [
      "https://example.com/t.png",
      "C:\\img\\tea.png",
      "tea.png",
    ])
      expect(l.saveProduct({ ...tea, image }).image).toBe(image);
  });
  it("records price, cost and wholesale changes in an immutable history", () => {
    const { svc, l, tea } = setup();
    l.saveProduct({ ...tea, price: 2500, cost: 1100, wholesale: 1800 });
    l.saveProduct({ ...l.product(tea.id) }); // без изменений — без записей
    const rows = l.priceHistory(tea.id, 50);
    expect(rows.map((r) => [r.kind, r.oldValue, r.newValue]).sort()).toEqual([
      ["cost", 1000, 1100],
      ["price", 2000, 2500],
      ["wholesale", 0, 1800],
    ]);
    expect(rows.every((r) => r.source === "manual")).toBe(true);
    expect(() => svc.db.run("UPDATE price_history SET newValue=1")).toThrow(
      /неизменяема/,
    );
    expect(() => svc.db.run("DELETE FROM price_history")).toThrow(
      /нельзя удалять/,
    );
  });
  it("marks bulk price changes with their source", () => {
    const { l, tea } = setup();
    l.bulkPrice([tea.id], 3000);
    expect(l.priceHistory(tea.id, 5)[0]).toMatchObject({
      kind: "price",
      oldValue: 2000,
      newValue: 3000,
      source: "bulk",
    });
  });
  it("keeps the supplier card when an older form omits fields, and validates it", async () => {
    const { svc, l } = setup();
    const s = l.saveSupplier({
      name: "Альфа",
      contact: "x",
      phone: "+380",
      email: "a@b.ua",
      address: "Киев",
      currency: "USD",
      paymentTerms: "30 дней",
      leadDays: 5,
      minOrder: 100000,
      note: "n",
    });
    const again = l.saveSupplier({ id: s.id, name: "Альфа", contact: "y" });
    expect(again).toMatchObject({
      phone: "+380",
      email: "a@b.ua",
      currency: "USD",
      leadDays: 5,
      minOrder: 100000,
      active: 1,
      contact: "y",
    });
    expect(
      l.saveSupplier({ id: s.id, name: "Альфа", contact: "y", active: false })
        .active,
    ).toBe(0);
    await expect(
      run(svc, "supplierSave", { name: "X", email: "not-an-email" }),
    ).rejects.toThrow(/почты/);
    await expect(
      run(svc, "supplierSave", { name: "X", currency: "GBP" }),
    ).rejects.toThrow();
  });
  it("distinguishes warehouses from shops and keeps the kind when omitted", () => {
    const { l, store, other } = setup();
    expect(store.kind).toBe("store");
    expect(other.kind).toBe("warehouse");
    expect(
      l.saveStore({
        id: other.id,
        name: "Склад",
        address: "",
        contact: "",
        active: true,
      }).kind,
    ).toBe("warehouse");
    expect(
      l.saveStore({
        id: other.id,
        name: "Склад",
        address: "",
        contact: "",
        active: true,
        kind: "store",
      }).kind,
    ).toBe("store");
  });
});

describe("Reservations", () => {
  it("reduce the available stock, and a sale cannot take the reserved part", async () => {
    const { svc, l, store, tea } = setup();
    const r = await run<ReservationRow>(svc, "reservationCreate", {
      store: store.id,
      product: tea.id,
      qty: 4000,
      customer: "Иванов",
      until: "2999-01-01",
    });
    expect(r).toMatchObject({
      status: "active",
      qty: 4000,
      customer: "Иванов",
      overdue: false,
      sku: "T-1",
    });
    const [row] = await run<AvailabilityRow[]>(svc, "availability", {
      store: store.id,
    });
    expect(row).toMatchObject({
      qty: 10000,
      reserved: 4000,
      available: 6000,
      forecast: 6000,
    });
    expect(() => sale(l, store.id, tea.id, 7000)).toThrow(/в резерве/);
    sale(l, store.id, tea.id, 6000);
    expect(l.balance(store.id, tea.id).qty).toBe(4000);
    expect(svc.snapshot({}).balances[0]).toMatchObject({
      qty: 4000,
      reserved: 4000,
      available: 0,
      incoming: 0,
    });
  });
  it("cannot exceed the free stock; releasing frees the goods and is idempotent", async () => {
    const { svc, l, store, tea } = setup();
    const first = await run<ReservationRow>(svc, "reservationCreate", {
      store: store.id,
      product: tea.id,
      qty: 6000,
    });
    await expect(
      run(svc, "reservationCreate", {
        store: store.id,
        product: tea.id,
        qty: 5000,
      }),
    ).rejects.toThrow(/Недостаточно свободного товара/);
    const released = await run<ReservationRow>(svc, "reservationRelease", {
      id: first.id,
    });
    expect(released.status).toBe("released");
    expect(released.closed).not.toBeNull();
    const again = await run<ReservationRow>(svc, "reservationRelease", {
      id: first.id,
    });
    expect(again.closed).toBe(released.closed);
    expect(l.available(store.id, tea.id)).toBe(10000);
    await run(svc, "reservationCreate", {
      store: store.id,
      product: tea.id,
      qty: 5000,
    });
    const active = await run<ReservationRow[]>(svc, "reservations", {});
    expect(active).toHaveLength(1);
    const all = await run<ReservationRow[]>(svc, "reservations", {
      status: "all",
    });
    expect(all.map((r) => r.status).sort()).toEqual(["active", "released"]);
  });
  it("are idempotent by id and refuse a reused id with other data", async () => {
    const { svc, store, tea } = setup();
    const id = randomUUID();
    const input = { id, store: store.id, product: tea.id, qty: 2000 };
    const a = await run<ReservationRow>(svc, "reservationCreate", input);
    const b = await run<ReservationRow>(svc, "reservationCreate", input);
    expect(b.id).toBe(a.id);
    expect(await run<ReservationRow[]>(svc, "reservations", {})).toHaveLength(
      1,
    );
    await expect(
      run(svc, "reservationCreate", { ...input, qty: 3000 }),
    ).rejects.toThrow(/уже использован/);
  });
  it("also hold back write-offs, supplier returns and transfers; inventory counts reality", async () => {
    const { svc, l, store, other, tea } = setup();
    await run(svc, "reservationCreate", {
      store: store.id,
      product: tea.id,
      qty: 8000,
    });
    for (const kind of ["writeoff", "supplierReturn"] as const)
      expect(() =>
        l.post({
          id: randomUUID(),
          kind,
          store: store.id,
          lines: [{ product: tea.id, qty: 3000 }],
        }),
      ).toThrow(/в резерве/);
    expect(() =>
      l.post({
        id: randomUUID(),
        kind: "transfer",
        store: store.id,
        target: other.id,
        lines: [{ product: tea.id, qty: 3000 }],
      }),
    ).toThrow(/в резерве/);
    // Физически осталось 5 шт.: инвентаризация фиксирует факт, резерв остаётся сверх остатка.
    l.post({
      id: randomUUID(),
      kind: "adjustment",
      store: store.id,
      note: "Пересчёт",
      lines: [{ product: tea.id, qty: 5000 }],
    });
    expect(l.balance(store.id, tea.id).qty).toBe(5000);
    expect(l.available(store.id, tea.id)).toBe(-3000);
    const [row] = await run<AvailabilityRow[]>(svc, "availability", {
      store: store.id,
    });
    expect(row.available).toBe(-3000);
  });
  it("reject archived products, fractional pieces, past dates and unknown points", async () => {
    const { svc, l, store, tea } = setup();
    await expect(
      run(svc, "reservationCreate", {
        store: store.id,
        product: tea.id,
        qty: 1500,
      }),
    ).rejects.toThrow(/целого количества/);
    await expect(
      run(svc, "reservationCreate", {
        store: store.id,
        product: tea.id,
        qty: 1000,
        until: "2000-01-01",
      }),
    ).rejects.toThrow(/Срок резерва/);
    await expect(
      run(svc, "reservationCreate", {
        store: randomUUID(),
        product: tea.id,
        qty: 1000,
      }),
    ).rejects.toThrow();
    await expect(
      run(svc, "reservationCreate", {
        store: store.id,
        product: tea.id,
        qty: 0,
      }),
    ).rejects.toThrow();
    l.saveProduct({ ...tea, active: false });
    await expect(
      run(svc, "reservationCreate", {
        store: store.id,
        product: tea.id,
        qty: 1000,
      }),
    ).rejects.toThrow(/архивирован/);
  });
  it("flag overdue reservations without silently dropping them", async () => {
    const { svc, store, tea } = setup();
    const r = await run<ReservationRow>(svc, "reservationCreate", {
      store: store.id,
      product: tea.id,
      qty: 1000,
      until: "2999-01-01",
    });
    svc.db.run("UPDATE reservations SET until='2000-01-01' WHERE id=?", r.id);
    const [row] = await run<ReservationRow[]>(svc, "reservations", {});
    expect(row.overdue).toBe(true);
    expect(svc.ledger.reserved(store.id, tea.id)).toBe(1000);
  });
  it("make the Excel sales import fail at validation, not at commit", async () => {
    const { svc, dir, store, tea } = setup();
    await run(svc, "reservationCreate", {
      store: store.id,
      product: tea.id,
      qty: 4000,
    });
    const file = path.join(dir, "продажи.xlsx");
    await svc.excel.write(file, ["Артикул", "Количество"], [["T-1", 8]]);
    const preview = await svc.excel.open(file);
    const plan = svc.excel.plan({
      token: preview.token,
      sheet: preview.sheets[0].name,
      mapping: autoMapping(preview.sheets[0].headers),
      mode: "sales",
      policy: "create",
      store: store.id,
    });
    expect(plan.validation.errors[0]?.message).toMatch(/Недостаточно товара/);
  });
});

describe("Availability and movements", () => {
  it("shows a transfer in transit as incoming for the target until it is received", async () => {
    const { svc, l, store, other, tea } = setup();
    const t = l.post({
      id: randomUUID(),
      kind: "transfer",
      store: store.id,
      target: other.id,
      lines: [{ product: tea.id, qty: 3000 }],
    });
    let rows = await run<AvailabilityRow[]>(svc, "availability", {
      store: other.id,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      qty: 0,
      incoming: 3000,
      forecast: 3000,
      available: 0,
      storeName: "Склад",
    });
    l.receiveTransfer(t.id);
    rows = await run<AvailabilityRow[]>(svc, "availability", {
      store: other.id,
    });
    expect(rows[0]).toMatchObject({ qty: 3000, incoming: 0, forecast: 3000 });
    // Источник уменьшился сразу при отправке.
    expect(l.balance(store.id, tea.id).qty).toBe(7000);
  });
  it("lists movements with filters, paging and a running balance for one product in one point", async () => {
    const { svc, l, store, tea } = setup();
    sale(l, store.id, tea.id, 3000);
    sale(l, store.id, tea.id, 2000);
    const filter = { store: store.id, product: tea.id };
    const page = await run<MovementPage>(svc, "stockMovements", filter);
    expect(page.total).toBe(3);
    expect(page.rows.map((r) => [r.kind, r.qty, r.balance])).toEqual([
      ["sale", -2000, 5000],
      ["sale", -3000, 7000],
      ["receipt", 10000, 10000],
    ]);
    const sales = await run<MovementPage>(svc, "stockMovements", {
      ...filter,
      kind: "sale",
    });
    expect(sales.total).toBe(2);
    const second = await run<MovementPage>(svc, "stockMovements", {
      ...filter,
      limit: 1,
      offset: 1,
    });
    expect(second.total).toBe(3);
    expect(second.rows).toHaveLength(1);
    expect(second.rows[0]).toMatchObject({ qty: -3000, balance: 7000 });
    const everything = await run<MovementPage>(svc, "stockMovements", {});
    expect(everything.rows.every((r) => r.balance === null)).toBe(true);
    const future = await run<MovementPage>(svc, "stockMovements", {
      from: "2999-01-01T00:00:00.000Z",
    });
    expect(future).toEqual({ total: 0, rows: [] });
  });
});

describe("Suppliers of a product", () => {
  it("keeps several suppliers with prices, switches the primary one and logs price changes", async () => {
    const { svc, l, tea } = setup();
    const a = l.saveSupplier({ name: "Альфа", contact: "" });
    const b = l.saveSupplier({ name: "Бета", contact: "" });
    await run(svc, "productSupplierSave", {
      product: tea.id,
      supplier: a.id,
      code: "A-77",
      price: 800,
      moq: 10000,
      leadDays: 3,
      primary: true,
    });
    await run(svc, "productSupplierSave", {
      product: tea.id,
      supplier: b.id,
      price: 750,
    });
    let rows = await run<ProductSupplierRow[]>(svc, "productSuppliers", {
      product: tea.id,
    });
    expect(rows.map((r) => [r.supplierName, r.primary, r.price])).toEqual([
      ["Альфа", true, 800],
      ["Бета", false, 750],
    ]);
    expect(rows[0]).toMatchObject({ code: "A-77", moq: 10000, leadDays: 3 });
    expect(l.product(tea.id).supplier).toBe(a.id);
    rows = await run<ProductSupplierRow[]>(svc, "productSupplierSave", {
      product: tea.id,
      supplier: b.id,
      price: 700,
      primary: true,
    });
    expect(l.product(tea.id).supplier).toBe(b.id);
    expect(rows.find((r) => r.primary)?.supplierName).toBe("Бета");
    const history = await run<PriceHistoryRow[]>(svc, "priceHistory", {
      product: tea.id,
    });
    expect(history.find((h) => h.kind === "supplier")).toMatchObject({
      oldValue: 750,
      newValue: 700,
      refName: "Бета",
    });
    rows = await run<ProductSupplierRow[]>(svc, "productSupplierDelete", {
      product: tea.id,
      supplier: a.id,
    });
    expect(rows.map((r) => r.supplierName)).toEqual(["Бета"]);
  });
  it("shows the main supplier from the product card even without details", async () => {
    const { svc, l, tea } = setup();
    const a = l.saveSupplier({ name: "Альфа", contact: "" });
    l.saveProduct({ ...tea, supplier: a.id });
    const rows = await run<ProductSupplierRow[]>(svc, "productSuppliers", {
      product: tea.id,
    });
    expect(rows).toEqual([
      expect.objectContaining({
        supplierName: "Альфа",
        primary: true,
        price: 0,
        code: "",
      }),
    ]);
  });
  it("rejects unknown suppliers and products", async () => {
    const { svc, tea } = setup();
    await expect(
      run(svc, "productSupplierSave", {
        product: tea.id,
        supplier: randomUUID(),
      }),
    ).rejects.toThrow(/Поставщик не найден/);
    await expect(
      run(svc, "productSuppliers", { product: randomUUID() }),
    ).rejects.toThrow(/Товар не найден/);
  });
});

describe("Reports", () => {
  const read = (file: string) =>
    fs
      .readFileSync(file, "utf8")
      .replace(/^\uFEFF/, "")
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(";"));
  it("exports availability, reservations and the extended catalogue", async () => {
    const { svc, dir, store, tea, l } = setup();
    l.saveProduct({ ...tea, wholesale: 1500, manufacturer: "ООО Чай" });
    await run(svc, "reservationCreate", {
      store: store.id,
      product: tea.id,
      qty: 3000,
      customer: "Иванов",
    });
    const availability = path.join(dir, "a.csv");
    await svc.execute("export", { report: "availability" }, availability);
    const a = read(availability);
    expect(a[0]).toContain("В резерве");
    expect(a[1].slice(0, 3)).toEqual(["Центр", "T-1", "Чай"]);
    expect(a[1].slice(4, 7)).toEqual(["10", "3", "7"]);
    const reservations = path.join(dir, "r.csv");
    await svc.execute("export", { report: "reservations" }, reservations);
    const r = read(reservations);
    expect(r[0]).toContain("Покупатель");
    expect(r[1]).toContain("Иванов");
    const catalog = path.join(dir, "c.csv");
    await svc.execute("export", { report: "catalog" }, catalog);
    const c = read(catalog);
    expect(c[0].slice(0, 9)).toEqual([
      "SKU",
      "Название",
      "Штрихкод",
      "Категория",
      "Единица",
      "Закупочная цена",
      "Розничная цена",
      "Минимум",
      "Активен",
    ]);
    expect(c[0]).toContain("Оптовая цена");
    expect(c[1][9]).toBe("15");
    expect(c[1][10]).toBe("ООО Чай");
  });
});
