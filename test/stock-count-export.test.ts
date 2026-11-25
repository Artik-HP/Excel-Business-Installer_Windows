import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { Service } from "../src/core/service";
import { Database } from "../src/core/database";
import type { StockCountInput, Validation } from "../src/shared/contracts";
import { capabilityOf } from "../src/shared/permissions";
import { allowedWithoutLicense } from "../src/shared/licensing";
import { specFor } from "../src/shared/dialogs";
import { quietActions } from "../src/shared/quiet";
import { controlHelp } from "../src/renderer/hover-content";
import { unitDirectory } from "./unit-directory";

const services: Service[] = [];
afterEach(() => {
  for (const svc of services.splice(0)) { svc.workflow.dispose(); svc.db.close(); }
});
function setup() {
  const dir = unitDirectory("sf-count-export-"), svc = new Service(dir);
  services.push(svc);
  const store = svc.ledger.saveStore({ name: "Центр", address: "", contact: "", active: true });
  const tea = svc.ledger.saveProduct({ sku: "00123", name: "Чай", cost: 1000 });
  const loose = svc.ledger.saveProduct({ sku: "KG", name: "Весовой", unit: "kg", cost: 102 });
  const same = svc.ledger.saveProduct({ sku: "OK", name: "Совпадает" });
  svc.ledger.post({ id: randomUUID(), kind: "receipt", store: store.id, lines: [{ product: tea.id, qty: 10000 }] });
  svc.ledger.reserve({ id: randomUUID(), store: store.id, product: tea.id, qty: 3000, customer: "", note: "" });
  const count: StockCountInput = {
    id: randomUUID(), kind: "adjustment", store: store.id, note: "Пересчёт полки",
    lines: [{ product: tea.id, qty: 2000 }, { product: loose.id, qty: 1250 }, { product: same.id, qty: 0 }],
  };
  const input = { count, hash: svc.ledger.previewStockCount(count).hash };
  return { dir, svc, store, tea, loose, input };
}

describe("stocktake review export", () => {
  it("exports every row with numeric signed amounts and leading-zero SKU without posting or changing revision", async () => {
    const t = setup(), file = path.join(t.dir, "review.xlsx"), revision = t.svc.db.revision;
    expect(await t.svc.execute("stockCountExport", t.input, file)).toBe(file);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    const sheet = book.worksheets[0];
    expect(sheet.rowCount).toBe(4);
    expect(sheet.columnCount).toBe(12);
    expect(sheet.getRow(1).getCell(11).value).toBe("Изменение стоимости (UAH)");
    expect(sheet.getRow(2).values).toEqual([
      undefined, "Центр", "Пересчёт полки", expect.stringMatching(/^\d{4}-.*Z$/),
      "Предварительная сверка; не складской документ", "00123", "Чай", "pcs", 10, 2, -8, -80, 3,
    ]);
    expect(sheet.getRow(3).getCell(9).value).toBe(1.25);
    expect(sheet.getRow(3).getCell(11).value).toBe(1.28);
    expect(sheet.getRow(4).getCell(10).value).toBe(0);
    expect(t.svc.db.revision).toBe(revision);
    expect(t.svc.db.one("SELECT id FROM documents WHERE id=?", t.input.count.id)).toBeUndefined();
    expect(t.svc.ledger.balance(t.store.id, t.tea.id)).toEqual({ qty: 10000, value: 10000 });
    await t.svc.execute("stockCountPost", t.input);
    expect(t.svc.ledger.balance(t.store.id, t.tea.id).qty).toBe(2000);
  });

  it("preserves the existing report when movements invalidate its review", async () => {
    const t = setup(), file = path.join(t.dir, "review.xlsx");
    fs.writeFileSync(file, "previous report");
    t.svc.ledger.post({ id: randomUUID(), kind: "receipt", store: t.store.id, lines: [{ product: t.tea.id, qty: 1000 }] });
    await expect(t.svc.execute("stockCountExport", t.input, file)).rejects.toThrow("Остатки или резервы изменились");
    expect(fs.readFileSync(file, "utf8")).toBe("previous report");
  });

  it("rejects changed counts and reservations before creating an output", async () => {
    const t = setup(), file = path.join(t.dir, "review.xlsx");
    const changed = { ...t.input, count: { ...t.input.count, note: "Другая причина" } };
    await expect(t.svc.execute("stockCountExport", changed, file)).rejects.toThrow("Остатки или резервы изменились");
    t.svc.ledger.reserve({ id: randomUUID(), store: t.store.id, product: t.tea.id, qty: 1000, customer: "", note: "" });
    await expect(t.svc.execute("stockCountExport", t.input, file)).rejects.toThrow("Остатки или резервы изменились");
    expect(fs.existsSync(file)).toBe(false);
  });

  it("requires stock authority, even for callers allowed to read reports", async () => {
    const t = setup(), file = path.join(t.dir, "private.xlsx");
    await expect(t.svc.execute("stockCountExport", t.input, file, undefined, undefined, ["read", "reports"]))
      .rejects.toThrow("Недостаточно прав");
    expect(fs.existsSync(file)).toBe(false);
    expect(capabilityOf("stockCountExport", t.input)).toBe("stock");
    expect(allowedWithoutLicense("stockCountExport")).toBe(true);
    expect(allowedWithoutLicense("stockCountPost")).toBe(false);
    expect(quietActions.has("stockCountExport")).toBe(true);
  });

  it("handles cancel without posting and protects an existing file with the wrong extension", async () => {
    const t = setup();
    expect(await t.svc.execute("stockCountExport", t.input)).toBeNull();
    const file = path.join(t.dir, "keep.json");
    fs.writeFileSync(file, '{"preserved":true}');
    await expect(t.svc.execute("stockCountExport", t.input, file)).rejects.toThrow("выберите файл XLSX");
    expect(fs.readFileSync(file, "utf8")).toBe('{"preserved":true}');
    expect(specFor("stockCountExport", t.input)?.save?.filters[0].extensions).toEqual(["xlsx"]);
  });

  it("protects the other profile database even under a hard-linked XLSX name", async () => {
    const t = setup(), demo = path.join(t.dir, "demo.sqlite"), alias = path.join(t.dir, "database.xlsx");
    new Database(demo).close();
    const before = fs.readFileSync(demo);
    fs.linkSync(demo, alias);
    await expect(t.svc.execute("stockCountExport", t.input, alias)).rejects.toThrow("перезаписать");
    expect(fs.readFileSync(demo)).toEqual(before);
    expect(fs.statSync(alias).nlink).toBe(2);
  });

  it.each([
    ["ru", "Магазин", "Предварительная"],
    ["uk", "Магазин", "Попередня"],
    ["en", "Store", "Preliminary"],
  ])("uses %s export labels and specific hover explanations", async (language, header, status) => {
    const t = setup(), file = path.join(t.dir, "review.xlsx");
    t.svc.db.run("INSERT INTO settings VALUES('language',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", language);
    await t.svc.execute("stockCountExport", t.input, file);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    expect(book.worksheets[0].getRow(1).getCell(1).value).toBe(header);
    expect(book.worksheets[0].getRow(2).getCell(4).value).toContain(status);
    const lang = language as "ru" | "uk" | "en";
    expect(controlHelp("Forms.054", undefined, undefined, lang)).toMatchObject({ topic: "stockCount", authored: true });
    expect(controlHelp("Forms.053", undefined, undefined, lang)?.text.length).toBeGreaterThan(40);
  });
});

describe("physical count sheet", () => {
  it("exports blank counting cells before any stock review and imports zero and fractional counts", async () => {
    const { svc, dir, store, tea, loose } = setup();
    const revision = svc.db.revision, file = path.join(dir, "count.xlsx");
    expect(await svc.execute("stockCountSheet", { store: store.id, products: [tea.id, loose.id] }, file,
      undefined, undefined, ["stock"])).toBe(file);
    expect(svc.db.revision).toBe(revision);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    const sheet = book.worksheets[0];
    expect(sheet.getRow(1).values).toEqual([
      undefined, "Магазин", "Артикул", "Товар", "Единица", "Фактически насчитано",
      "StoreFlow Stocktake Store ID", "StoreFlow Stocktake Product ID",
    ]);
    expect(sheet.getColumn(6).hidden).toBe(true);
    expect(sheet.getColumn(7).hidden).toBe(true);
    expect(sheet.getCell("B2").value).toBe("00123");
    expect(sheet.getCell("E2").value).toBeNull();
    expect(sheet.getCell("E3").value).toBeNull();
    const open = async () => {
      const preview = await svc.excel.open(file);
      return { token: preview.token, sheet: preview.sheets[0].name, store: store.id,
        mode: "stock", policy: "create", mapping: { sku: "Артикул", quantity: "Фактически насчитано" } };
    };
    const blank = await svc.execute("excelValidate", await open()) as Validation;
    expect(blank.stockReview).toBeUndefined();
    expect(blank.errors.map(error => error.row)).toEqual([2, 3]);
    sheet.getCell("E2").value = 0;
    sheet.getCell("E3").value = 1.25;
    await book.xlsx.writeFile(file);
    const request = await open();
    const review = (await svc.execute("excelValidate", request) as Validation).stockReview;
    expect(review?.rows.map(row => row.counted)).toEqual([0, 1250]);
    expect(svc.db.revision).toBe(revision);
    await expect(svc.execute("excelCommit", { ...request, id: randomUUID(), stockReviewHash: review?.hash }))
      .resolves.toBe("Импортировано: 2");
    expect(svc.ledger.balance(store.id, tea.id).qty).toBe(0);
    expect(svc.ledger.balance(store.id, loose.id).qty).toBe(1250);
  });

  it("blocks alternate stores, replacement SKUs, and unrelated import mappings", async () => {
    const { svc, dir, store, tea, loose } = setup();
    const other = svc.ledger.saveStore({ name: "Север", address: "", contact: "", active: true });
    const file = path.join(dir, "count.xlsx");
    await svc.execute("stockCountSheet", { store: store.id, products: [tea.id] }, file);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    book.worksheets[0].getCell("E2").value = 1;
    await book.xlsx.writeFile(file);
    const open = async () => {
      const preview = await svc.excel.open(file);
      return { token: preview.token, sheet: preview.sheets[0].name, store: store.id,
        mode: "stock", policy: "create", mapping: { sku: "Артикул", quantity: "Фактически насчитано" } };
    };
    const input = await open();
    const revision = svc.db.revision;
    const validate = (patch: Partial<typeof input>) =>
      svc.execute("excelValidate", { ...input, ...patch }) as Promise<Validation>;
    await expect(validate({ mode: "catalog" })).rejects.toThrow(/выберите операцию/);
    await expect(validate({ mapping: { ...input.mapping, quantity: "Товар" } })).rejects.toThrow(/фактического количества/);
    await expect(svc.execute("excelValidate", { ...input, mapping: { ...input.mapping, cost: "Фактически насчитано" } }))
      .rejects.toThrow(/даты и себестоимости/);
    const wrongStore = await validate({ store: other.id });
    expect(wrongStore.errors).toMatchObject([{ row: 2, message: expect.stringContaining("другой точке") }]);
    expect(wrongStore.stockReview).toBeUndefined();
    await expect(svc.execute("excelCommit", {
      ...input, store: other.id, id: randomUUID(), stockReviewHash: "a".repeat(64),
    })).rejects.toThrow(/Исправьте ошибки/);
    book.worksheets[0].getCell("B2").value = loose.sku;
    await book.xlsx.writeFile(file);
    const wrongProduct = await svc.execute("excelValidate", await open()) as Validation;
    expect(wrongProduct.errors).toMatchObject([{ row: 2, message: expect.stringContaining("Товар в листе подсчёта изменён") }]);
    book.worksheets[0].getCell("B2").value = tea.sku;
    book.worksheets[0].getCell("D2").value = "kg";
    await book.xlsx.writeFile(file);
    const wrongUnit = await svc.execute("excelValidate", await open()) as Validation;
    expect(wrongUnit.errors).toMatchObject([{ row: 2, message: expect.stringContaining("Единица измерения") }]);
    expect(svc.db.revision).toBe(revision);
  });

  it("checks access, cancel, distinct products, and the output target", async () => {
    const { svc, dir, store, tea } = setup();
    const file = path.join(dir, "count.xlsx");
    const input = { store: store.id, products: [tea.id] };
    await expect(svc.execute("stockCountSheet", input, file, undefined, undefined, ["read"])).rejects.toThrow(/прав/);
    await expect(svc.execute("stockCountSheet", input)).resolves.toBeNull();
    await expect(svc.execute("stockCountSheet", { ...input, products: [tea.id, tea.id] }, file)).rejects.toThrow(/один раз/);
    expect(fs.existsSync(file)).toBe(false);
    const demo = path.join(dir, "demo.sqlite");
    new Database(demo).close();
    fs.linkSync(demo, file);
    const before = fs.readFileSync(demo);
    await expect(svc.execute("stockCountSheet", input, file)).rejects.toThrow(/перезаписать/);
    expect(fs.readFileSync(demo)).toEqual(before);
    expect(capabilityOf("stockCountSheet", input)).toBe("stock");
  });
});
