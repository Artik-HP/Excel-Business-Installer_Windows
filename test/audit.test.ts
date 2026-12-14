import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";
import { autoMapping } from "../src/core/excel";
import { scaled } from "../src/core/numbers";
import { fingerprint, Ledger } from "../src/core/ledger";
import { Database } from "../src/core/database";
import ExcelJS from "exceljs";
import { actions } from "../src/shared/contracts";

let svc: Service;
let dir: string;
afterEach(() => {
  vi.restoreAllMocks();
  if (dir) {
    svc.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
    dir = "";
  }
});
function setup() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-audit-"));
  svc = new Service(dir);
  const store = svc.ledger.saveStore({
    name: "Точка",
    address: "",
    contact: "",
    active: true,
  });
  const product = svc.ledger.saveProduct({
    sku: "A",
    name: "Чай",
    cost: 100,
    price: 300,
    barcode: "001",
  });
  svc.ledger.post({
    id: randomUUID(),
    kind: "receipt",
    store: store.id,
    lines: [{ product: product.id, qty: 10000 }],
  });
  return { store, product };
}
async function workbook(
  rows: (string | number)[][],
  headers = ["SKU", "Количество", "Закупочная цена", "Цена"],
) {
  const file = path.join(dir, randomUUID() + ".xlsx");
  await svc.excel.write(file, headers, rows);
  const preview = await svc.excel.open(file);
  return {
    file,
    token: preview.token,
    sheet: preview.sheets[0].name,
    mapping: autoMapping(preview.sheets[0].headers),
    policy: "create" as const,
  };
}

it("stock import values increases at the mapped cost without changing catalog prices", async () => {
  const { store, product } = setup();
  const input = await workbook([["A", 12, 2.5, 3]]);
  svc.excel.commit({
    ...input,
    id: randomUUID(),
    mode: "stock",
    store: store.id,
  });
  expect(svc.ledger.balance(store.id, product.id)).toEqual({
    qty: 12000,
    value: 1500,
  });
  expect(svc.ledger.product(product.id).cost).toBe(100);
});

it("blank stock count is an error; explicit zero remains a valid inventory count", async () => {
  const { store, product } = setup();
  const input = await workbook([["A", "", 2, 3]]);
  const request = { ...input, mode: "stock" as const, store: store.id };
  expect(svc.excel.plan(request).validation.errors).toHaveLength(1);
  expect(() => svc.excel.commit({ ...request, id: randomUUID() })).toThrow();
  expect(svc.ledger.balance(store.id, product.id).qty).toBe(10000);
  svc.excel.edit({
    token: input.token,
    sheet: input.sheet,
    row: 0,
    column: 1,
    value: "0",
  });
  svc.excel.commit({ ...request, id: randomUUID() });
  expect(svc.ledger.balance(store.id, product.id)).toEqual({
    qty: 0,
    value: 0,
  });
});

it("multiple sales of the same SKU/barcode import independently and cannot be repeated by changing policy", async () => {
  const { store, product } = setup();
  const input = await workbook(
    [
      ["A", 2, 3, "001"],
      ["A", 3, 4, "001"],
    ],
    ["SKU", "Количество", "Цена", "Штрихкод"],
  );
  const request = { ...input, mode: "sales" as const, store: store.id };
  expect(svc.excel.plan(request).validation.errors).toEqual([]);
  svc.excel.commit({ ...request, id: randomUUID() });
  expect(svc.ledger.balance(store.id, product.id).qty).toBe(5000);
  expect(svc.analytics.metrics()).toMatchObject({
    sales: 2,
    revenue: 1800,
    cost: 500,
  });
  expect(
    svc.excel.plan({ ...request, policy: "update" }).validation.duplicate,
  ).toBe(true);
  expect(() =>
    svc.excel.commit({ ...request, policy: "update", id: randomUUID() }),
  ).toThrow("уже проведён");
});

it("sales preview detects cumulative shortages before any posting", async () => {
  const { store, product } = setup();
  const input = await workbook([
    ["A", 6, 1, 3],
    ["A", 5, 1, 3],
  ]);
  const request = { ...input, mode: "sales" as const, store: store.id };
  expect(svc.excel.plan(request).validation.errors).toEqual([
    { row: 3, message: "Недостаточно товара: Чай" },
  ]);
  expect(() => svc.excel.commit({ ...request, id: randomUUID() })).toThrow();
  expect(svc.ledger.balance(store.id, product.id).qty).toBe(10000);
});

it("stock preview rejects a different unit and archived goods", async () => {
  const { store, product } = setup();
  const input = await workbook(
    [["A", 0.5, "kg"]],
    ["SKU", "Количество", "Единица"],
  );
  expect(
    svc.excel.plan({ ...input, mode: "stock", store: store.id }).validation
      .errors[0].message,
  ).toContain("Единица");
  svc.ledger.saveProduct({ ...product, active: false });
  const archived = await workbook([["A", 1, 1, 3]]);
  expect(
    svc.excel.plan({ ...archived, mode: "sales", store: store.id }).validation
      .errors[0].message,
  ).toContain("архивирован");
});

it("ISO import dates reject impossible calendar days instead of normalizing them", async () => {
  setup();
  const input = await workbook(
    [["B", "Сок", "2026-02-31T12:00:00Z"]],
    ["SKU", "Название", "Дата"],
  );
  expect(
    svc.excel.plan({ ...input, mode: "catalog" }).validation.errors,
  ).toHaveLength(1);
});

it("category choices include the full catalog despite paging and filters", () => {
  setup();
  for (let i = 0; i < 105; i++)
    svc.ledger.saveProduct({ sku: "N" + i, name: "А" + i, category: "Первая" });
  svc.ledger.saveProduct({ sku: "Z", name: "Я", category: "Последняя" });
  expect(svc.snapshot({ search: "А", page: 0 }).categories).toEqual([
    "Первая",
    "Последняя",
  ]);
  // 106 записей с fsync на загруженном раннере CI иногда не укладываются в 30 с.
}, 120_000);

it("stock export keeps real inventory of archived products and inactive stores", () => {
  const { store, product } = setup();
  svc.ledger.saveProduct({ ...product, active: false });
  svc.ledger.saveStore({ ...store, active: false });
  expect(svc.analytics.report("stock", {}).rows).toEqual([
    ["Точка", "A", "Чай", "pcs", 10, 10],
  ]);
});

it("export cannot overwrite either opened input workbook", async () => {
  setup();
  const input = await workbook([["A", 1, 1, 3]]);
  const before = fs.readFileSync(input.file);
  await expect(
    svc.execute(
      "excelExport",
      { token: input.token, sheet: input.sheet },
      input.file,
    ),
  ).rejects.toThrow("исходн");
  const second = await workbook([["B", 1, 1, 3]]);
  await expect(
    svc.execute(
      "excelCombine",
      { token: input.token, sheet: input.sheet, mode: "merge", key: "SKU" },
      second.file,
      second.file,
    ),
  ).rejects.toThrow("исходн");
  expect(fs.readFileSync(input.file)).toEqual(before);
});

it.each(["1,2,3", "12.34,56", "1,23.45", "1,234,56"])(
  "rejects malformed numeric grouping %s",
  (value) => {
    expect(() => scaled(value, 2)).toThrow();
  },
);

it("recognizes stock imports recorded by the previous checksum format", async () => {
  const { store } = setup();
  const input = await workbook([["A", 1, 1, 3]]);
  const request = { ...input, mode: "stock" as const, store: store.id };
  const hash = fingerprint({
    file: svc.excel.files.get(input.token)!.hash,
    sheet: input.sheet,
    mapping: input.mapping,
    mode: "stock",
    store: store.id,
    policy: "create",
  });
  svc.db.run(
    "INSERT INTO imports VALUES(?,?,?,?)",
    randomUUID(),
    hash,
    new Date().toISOString(),
    1,
  );
  expect(
    svc.excel.plan({ ...request, policy: "update" }).validation.duplicate,
  ).toBe(true);
});

it.each([1, 251])(
  "cancels the final import batch of %i rows and rolls back",
  async (count) => {
    setup();
    const input = await workbook(
      Array.from({ length: count }, (_, i) => ["C" + i, "Товар " + i]),
      ["SKU", "Название"],
    );
    svc.excel.progress = (phase, completed) => {
      if (phase === "import" && completed === count - 1)
        svc.excel.cancelled = true;
    };
    await expect(
      svc.excel.commitAsync({ ...input, mode: "catalog", id: randomUUID() }),
    ).rejects.toThrow("отменена");
    expect(svc.snapshot({}).productCount).toBe(1);
    expect(svc.snapshot({}).imports).toHaveLength(0);
  },
);

it("repeated table comparisons preserve the selected source among cached books", async () => {
  setup();
  const first = await workbook([["A", 1, 1, 3]]);
  const second = await workbook([["B", 1, 1, 3]]);
  const output = path.join(dir, "result.xlsx");
  for (let i = 0; i < 4; i++) {
    await svc.execute(
      "excelCombine",
      { token: first.token, sheet: first.sheet, mode: "compare", key: "SKU" },
      output,
      second.file,
    );
  }
  expect(svc.excel.getSheet(first.token, first.sheet).sheet.rows[0][0]).toBe(
    "A",
  );
});

it("search matches Cyrillic case and treats SKU wildcard characters literally", async () => {
  setup();
  svc.ledger.saveProduct({ sku: "B_1", name: "Кофе" });
  svc.ledger.saveProduct({ sku: "BA1", name: "Другой" });
  expect(svc.snapshot({ search: "чай" }).products.map((p) => p.sku)).toEqual([
    "A",
  ]);
  expect(svc.snapshot({ search: "B_1" }).products.map((p) => p.sku)).toEqual([
    "B_1",
  ]);
  expect(await svc.execute("productSearch", { search: "кофе" })).toEqual(
    expect.arrayContaining([expect.objectContaining({ sku: "B_1" })]),
  );
});

it("validation and workbook editing keep original row numbers after titles and blank rows", async () => {
  setup();
  const input = await workbook(
    [
      ["SKU", "Название", "Цена"],
      ["B", "Кофе", 1],
      ["", "", ""],
      ["C", "Сок", -2],
    ],
    ["Отчёт", "Период"],
  );
  expect(
    svc.excel.plan({ ...input, mode: "catalog" }).validation.errors,
  ).toEqual([expect.objectContaining({ row: 5 })]);
  expect(
    await svc.execute("excelRows", { token: input.token, sheet: input.sheet }),
  ).toMatchObject({ rowNumbers: [3, 5] });
});

it.each(["total", "fractional"])(
  "restore rejects a backup with altered %s values and keeps working data",
  async (kind) => {
    const { store, product } = setup();
    const sale = svc.ledger.post({
      id: randomUUID(),
      kind: "sale",
      store: store.id,
      lines: [{ product: product.id, qty: 1000 }],
    });
    const file = path.join(dir, "bad-copy.sqlite");
    await svc.db.backupTo(file);
    const changed = new Database(file);
    if (kind === "total") {
      // Immutability triggers forbid this edit; a forged backup removes the trigger and restores
      // it verbatim so only the totals check (not the schema check) can catch the forgery.
      const trigger = changed.one<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE name='documents_immutable'",
      )!.sql;
      changed.run("DROP TRIGGER documents_immutable");
      changed.run("UPDATE documents SET total=total+1 WHERE id=?", sale.id);
      changed.db.exec(trigger);
    } else changed.run("UPDATE products SET cost=1.5 WHERE id=?", product.id);
    changed.close();
    await expect(svc.restore(file)).rejects.toThrow(
      kind === "total" ? "Итоги документов" : "суммы или количества",
    );
    expect(svc.ledger.document(sale.id).total).toBe(300);
    expect(svc.ledger.balance(store.id, product.id)).toEqual({
      qty: 9000,
      value: 900,
    });
  },
);

it("restore rolls back an error after opening the replacement and removes rejected staging files", async () => {
  const { product } = setup();
  const file = path.join(dir, "good-copy.sqlite");
  await svc.db.backupTo(file);
  svc.ledger.saveProduct({ ...product, name: "После копии" });
  const audit = Ledger.prototype.audit;
  vi.spyOn(Ledger.prototype, "audit").mockImplementation(function (
    this: Ledger,
    action,
    entity,
    details,
  ) {
    if (action === "backup.restore") throw new Error("Ошибка записи журнала");
    return audit.call(this, action, entity, details);
  });
  await expect(svc.restore(file)).rejects.toThrow("Ошибка записи журнала");
  expect(svc.ledger.product(product.id).name).toBe("После копии");
  expect(
    fs.readdirSync(dir).filter((name) => name.includes(".restore-")),
  ).toEqual([]);
  Database.verify(svc.db.file);
});

it("rejected demo restore keeps real data and cleans the temporary snapshot", async () => {
  const { product } = setup();
  await svc.execute("demo", { enabled: true });
  const file = path.join(dir, "demo-copy.sqlite");
  await svc.db.backupTo(file);
  await svc.execute("demo", { enabled: false });
  await expect(svc.restore(file)).rejects.toThrow("несовместимы");
  expect(svc.ledger.product(product.id).name).toBe("Чай");
  expect(
    fs.readdirSync(dir).filter((name) => name.includes(".restore-")),
  ).toEqual([]);
});

it("exports all 14 report types from real postings as readable XLSX", async () => {
  const { store, product } = setup();
  const target = svc.ledger.saveStore({
    name: "Вторая",
    address: "",
    contact: "",
    active: true,
  });
  const sale = svc.ledger.post({
    id: randomUUID(),
    kind: "sale",
    store: store.id,
    lines: [{ product: product.id, qty: 2000 }],
  });
  svc.ledger.returnSale({
    id: randomUUID(),
    sale: sale.id,
    lines: [{ line: svc.ledger.lines(sale.id)[0].id, qty: 1000 }],
  });
  svc.ledger.post({
    id: randomUUID(),
    kind: "adjustment",
    store: store.id,
    note: "Пересчёт",
    lines: [{ product: product.id, qty: 8000 }],
  });
  const transfer = svc.ledger.post({
    id: randomUUID(),
    kind: "transfer",
    store: store.id,
    target: target.id,
    lines: [{ product: product.id, qty: 1000 }],
  });
  svc.ledger.receiveTransfer(transfer.id);
  svc.ledger.saveProduct({ ...product, price: 350 });
  for (const report of actions.export.shape.report.options) {
    const output = path.join(dir, report + ".xlsx");
    const expected = svc.analytics.report(report, {});
    expect(await svc.execute("export", { report }, output)).toBe(output);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(output);
    expect(book.worksheets[0].rowCount).toBe(expected.rows.length + 1);
    expect(book.worksheets[0].getRow(1).getCell(1).text).toBe(
      expected.headers[0],
    );
  }
  Database.verify(svc.db.file);
});

it("daily backup runs only when enabled, lists valid copies and feeds the local summary", async () => {
  const { store } = setup();
  await svc.automaticBackup();
  expect(await svc.execute("backups", {})).toEqual([]);
  await svc.execute("settings", {
    language: "uk",
    theme: "dark",
    currency: "UAH",
    autoBackup: "daily",
  });
  await svc.automaticBackup();
  await svc.automaticBackup();
  const copies = (await svc.execute("backups", {})) as string[];
  expect(copies).toHaveLength(1);
  Database.verify(path.join(dir, "backups", copies[0]));
  expect(svc.snapshot({}).settings).toMatchObject({
    language: "uk",
    theme: "dark",
    autoBackup: "daily",
  });
  expect(
    await svc.execute("assistant", { query: "Продажи", store: store.id }),
  ).toContain("Продаж: 0");
  await svc.execute("templateSave", { name: "Тест", mapping: { sku: "SKU" } });
  expect(svc.snapshot({}).templates).toEqual([
    { name: "Тест", mapping: '{"sku":"SKU"}' },
  ]);
});
