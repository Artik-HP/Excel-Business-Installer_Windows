import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { Service } from "../src/core/service";
import { maxRows } from "../src/core/documents/builders";
import type { DocBuild } from "../src/shared/documents";

// Проход 2, 19.10.2026 (N-8): печатные документы режутся по `maxRows` (20 000 строк), и документ молча терял строки —
// прайс-лист вычислял признак обрезки, но нигде его не использовал. Теперь под документом на языке документа сказано, что
// показана только часть, и как получить остальное. Граница: ровно maxRows строк — ничего не скрыто, подписи нет.
const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const svc of services.splice(0)) {
    svc.workflow.dispose();
    svc.db.close();
  }
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function build(products: number) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-rowcut-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const now = "2026-10-19T08:00:00.000Z";
  svc.db.transaction(() => {
    for (let i = 0; i < products; i++)
      svc.db.run(
        "INSERT INTO products(id,sku,barcode,name,category,brand,description,unit,cost,price,minimum,supplier,active,tax,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        randomUUID(), "P-" + String(i).padStart(6, "0"), null, "Товар " + i, null, "", "", "pcs", 100, 200, 0, null, 1, 0, now, now,
      );
  });
  return svc;
}
const tableRows = (b: DocBuild) => {
  const block = b.model.blocks.find((x) => x.type === "table");
  if (!block || block.type !== "table") throw new Error("в документе нет таблицы");
  return block.table.rows.length;
};

describe("документ с большим числом строк не теряет их молча", () => {
  it(`прайс-лист: на ${maxRows + 5} товаров показано ${maxRows} строк и сказано, что остальные не вошли`, async () => {
    const svc = build(maxRows + 5);
    const doc = svc.documents.build({ kind: "priceList", priceKind: "retail", inStockOnly: false, barcode: false }, "ru");
    expect(tableRows(doc)).toBe(maxRows);
    expect(doc.model.notes).toContain("Показаны первые 20000 строк");
    expect(doc.model.notes).toContain("остальные в документ не вошли");
    // подпись попадает и в HTML (PDF), и в тело превью
    expect(doc.body).toContain("Показаны первые 20000 строк");
  }, 120_000);

  it("подпись на языке документа: украинский и английский", async () => {
    const svc = build(maxRows + 1);
    const uk = svc.documents.build({ kind: "priceList", priceKind: "retail", inStockOnly: false, barcode: false }, "uk");
    expect(uk.model.notes).toContain("Показано перші 20000 рядків");
    const en = svc.documents.build({ kind: "priceList", priceKind: "retail", inStockOnly: false, barcode: false }, "en");
    expect(en.model.notes).toContain("Showing the first 20000 rows");
  }, 120_000);

  it("граница: ровно maxRows товаров — все строки, подписи нет; на единицу меньше — тоже", async () => {
    const exact = build(maxRows);
    const a = exact.documents.build({ kind: "priceList", priceKind: "retail", inStockOnly: false, barcode: false }, "ru");
    expect(tableRows(a)).toBe(maxRows);
    expect(a.model.notes).toBe("");
    const below = build(maxRows - 1);
    const b = below.documents.build({ kind: "priceList", priceKind: "retail", inStockOnly: false, barcode: false }, "ru");
    expect(tableRows(b)).toBe(maxRows - 1);
    expect(b.model.notes).toBe("");
  }, 120_000);

  it("XLSX-файл: ровно maxRows строк данных и подпись под ними (файл открывается, подпись читается)", async () => {
    const svc = build(maxRows + 5);
    const file = path.join(dirs[0], "price.xlsx");
    await svc.execute(
      "docXlsx" as never,
      { source: { kind: "priceList", priceKind: "retail", inStockOnly: false, barcode: false }, lang: "ru" },
      file,
    );
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    const sheet = book.worksheets[0];
    const texts: string[] = [];
    sheet.eachRow((row) => row.eachCell((cell) => texts.push(String(cell.value ?? ""))));
    expect(texts.some((t) => t.startsWith("Показаны первые 20000 строк"))).toBe(true);
    // строки данных нумеруются в первом столбце: 1 … 20000, лишних нет
    const numbers: number[] = [];
    sheet.eachRow((row) => {
      const v = row.getCell(1).value;
      if (typeof v === "string" && /^\d+$/.test(v)) numbers.push(Number(v));
      else if (typeof v === "number") numbers.push(v);
    });
    expect(numbers.at(-1)).toBe(maxRows);
    expect(numbers).toHaveLength(maxRows);
  }, 180_000);

  it("отчёт «Каталог» как документ: те же правила", async () => {
    const svc = build(maxRows + 3);
    const doc = svc.documents.build({ kind: "report", report: "catalog" }, "ru");
    expect(tableRows(doc)).toBe(maxRows);
    expect(doc.model.notes).toContain("Показаны первые 20000 строк");
    const small = build(50);
    const ok = small.documents.build({ kind: "report", report: "catalog" }, "ru");
    expect(tableRows(ok)).toBe(50);
    expect(ok.model.notes).toBe("");
  }, 120_000);
});
