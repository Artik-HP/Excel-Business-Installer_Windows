import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { Service } from "../src/core/service";
import { validateDefinition } from "../src/core/reportbuilder";
import { dayString } from "../src/shared/primitives";
import type { DocBuild } from "../src/shared/documents";
import type { ReportDefinitionInput } from "../src/shared/analysis";
import { DatabaseSync } from "node:sqlite";
import ExcelJS from "exceljs";

const root = path.resolve("local-work/stages/20261104-analytics-552/unit-profiles");
const profiles: { dir: string; service: Service }[] = [];
const definition = (patch: Partial<ReportDefinitionInput> = {}): ReportDefinitionInput => ({
  dataset: "stock", groupBy: ["sku"], measures: ["value"], limit: 1, ...patch,
});
afterEach(() => {
  for (const { dir, service } of profiles.splice(0)) {
    service.workflow.dispose();
    service.db.close();
    if (!dir.startsWith(root + path.sep)) throw Error("Unexpected test profile path");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
function shop() {
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, "report-"));
  const service = new Service(dir);
  profiles.push({ dir, service });
  const store = service.ledger.saveStore({ name: "Тестовый склад", address: "", contact: "", active: true });
  return { service, store };
}
function seed(service: Service, store: string, count: number) {
  service.db.transaction(() => {
    service.db.run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<?)
      INSERT INTO products(id,sku,barcode,name,category,brand,description,unit,cost,price,minimum,supplier,active,tax,created,updated)
      SELECT printf('p-%06d',i),printf('SKU-%06d',i),NULL,printf('Товар %06d',i),NULL,'','','pcs',1,2,0,NULL,1,0,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z' FROM n`, count);
    service.db.run("INSERT INTO balances(store,product,qty,value) SELECT ?,id,1000,CASE WHEN sku=? THEN 999999 ELSE 1 END FROM products", store, `SKU-${String(count).padStart(6, "0")}`);
  });
}

describe("report completeness and validation", () => {
  it("reports every omitted group and keeps totals over the full selection", () => {
    const { service, store } = shop(); seed(service, store.id, 3);
    const result = service.reports.run(definition());
    expect(result.rows).toEqual([["SKU-000003", 999999]]);
    expect(result.totals).toEqual([null, 1000001]);
    expect(result.truncated).toBe(true);
    expect(result).toHaveProperty("totalRows", 3);
  });
  it("does not truncate a result exactly equal to the requested row limit", () => {
    const { service, store } = shop(); seed(service, store.id, 3);
    const result = service.reports.run(definition({ limit: 3 }));
    expect(result.truncated).toBe(false);
    expect(result).toHaveProperty("totalRows", 3);
  });
  it("reads visible groups and totals from the same SQLite snapshot", () => {
    const { service, store } = shop(); seed(service, store.id, 3);
    const writer = new DatabaseSync(service.db.file);
    const iterate = service.db.iterate.bind(service.db);
    let committed = false;
    service.db.iterate = function* <T>(sql: string, ...params: (string | number | null)[]) {
      for (const row of iterate<T>(sql, ...params)) {
        if (!committed) {
          writer.prepare("UPDATE balances SET value=2 WHERE product='p-000003'").run();
          committed = true;
        }
        yield row;
      }
    };
    try {
      const result = service.reports.run(definition());
      expect(committed).toBe(true);
      expect(result.rows).toEqual([["SKU-000003", 999999]]);
      expect(result.totals).toEqual([null, 1000001]);
      expect(service.reports.run(definition()).totals).toEqual([null, 4]);
    } finally {
      writer.close();
    }
  });
  it("selects the actual largest group beyond the former 100000-group cutoff", () => {
    const { service, store } = shop(); seed(service, store.id, 100002);
    const result = service.reports.run(definition());
    expect(result.rows).toEqual([["SKU-100002", 999999]]);
    expect(result.totals).toEqual([null, 1100000]);
    expect(result).toHaveProperty("totalRows", 100002);
  });
  it("warns in the printable model when the report row limit hides groups", async () => {
    const { service, store } = shop(); seed(service, store.id, 3);
    const result = await service.execute("docBuild", { source: { kind: "builder", definition: definition() }, lang: "ru" }) as DocBuild;
    expect(result.model.notes).toMatch(/часть|огранич|показан/i);
  });
  it.each(["constructor", "toString", "__proto__"])("rejects inherited catalog field %s", key => {
    expect(() => validateDefinition(definition({ groupBy: [key] }))).toThrow(/Недопустимая группировка/);
    expect(() => validateDefinition(definition({ measures: [key] }))).toThrow(/Недопустимая величина/);
  });
  it("rejects a reversed report date interval", () => {
    expect(() => validateDefinition(definition({ filters: { from: "2026-11-04", to: "2026-11-03" } }))).toThrow();
  });
  it.each(["2026-02-31", "2026-02-29", "2026-04-31", "2026-00-12"])("rejects impossible calendar date %s", value => {
    expect(dayString.safeParse(value).success).toBe(false);
  });
  it.each(["2024-02-29", "2000-02-29", "2026-11-04"])("accepts valid calendar date %s", value => {
    expect(dayString.safeParse(value).success).toBe(true);
  });
  it.each([
    { by: "value", dir: "asc" }, { by: "value", dir: "desc" },
    { by: "avgCost", dir: "asc" }, { by: "avgCost", dir: "desc" },
  ] as const)("matches an independent full-sort oracle for $by $dir, including ties and null ratios", sort => {
    const { service, store } = shop(); seed(service, store.id, 201);
    service.db.run("UPDATE balances SET qty=CASE WHEN CAST(SUBSTR(product,3) AS INTEGER)%7=0 THEN 0 ELSE (CAST(SUBSTR(product,3) AS INTEGER)%5+1)*1000 END,value=CASE WHEN CAST(SUBSTR(product,3) AS INTEGER)%7=0 THEN 0 ELSE (CAST(SUBSTR(product,3) AS INTEGER)*37)%4300 END");
    const all = Array.from({ length: 201 }, (_, index) => {
      const i = index + 1, qty = i % 7 === 0 ? 0 : (i % 5 + 1) * 1000, value = i % 7 === 0 ? 0 : i * 37 % 4300;
      return { sku: `SKU-${String(i).padStart(6, "0")}`, value, avgCost: qty ? Math.round(value * 1000 / qty) : null };
    });
    all.sort((a, b) => {
      const x = a[sort.by], y = b[sort.by];
      if (x === null || y === null) return x === y ? a.sku.localeCompare(b.sku) : x === null ? 1 : -1;
      return (x - y) * (sort.dir === "asc" ? 1 : -1) || a.sku.localeCompare(b.sku);
    });
    const result = service.reports.run(definition({ measures: ["value", "avgCost"], sort, limit: 17 }));
    expect(result.rows).toEqual(all.slice(0, 17).map(row => [row.sku, row.value, row.avgCost]));
    expect(result.totalRows).toBe(201);
  });
  it("keeps the snapshot revision during reads and changes it after a write", () => {
    const { service } = shop();
    const revision = service.snapshot({}).revision;
    expect(revision).toBeTruthy();
    expect(service.snapshot({ search: "another filter" }).revision).toBe(revision);
    service.db.run("INSERT INTO settings VALUES('synthetic.revision','changed')");
    expect(service.snapshot({}).revision).not.toBe(revision);
  });
  it("detects a commit made through a second synthetic database connection", () => {
    const { service } = shop();
    const revision = service.snapshot({}).revision;
    const other = new DatabaseSync(service.db.file);
    try { other.prepare("INSERT INTO settings VALUES('synthetic.external','changed')").run(); }
    finally { other.close(); }
    expect(service.snapshot({}).revision).not.toBe(revision);
  });
  it.each([{ aShare: 95, bShare: 80 }, { xCv: 90, yCv: 25 }])("rejects contradictory ABC/XYZ boundaries through the real service", async input => {
    const { service } = shop();
    await expect(service.execute("abcXyz", input)).rejects.toThrow();
  });
  it("exports translated headers and a typed full-selection total", async () => {
    const { service, store } = shop(); seed(service, store.id, 3);
    service.db.run("INSERT OR REPLACE INTO settings VALUES('language','en')");
    const file = path.join(service.directory, "translated.xlsx");
    await service.execute("reportExport", { definition: definition() }, file);
    const book = new ExcelJS.Workbook(); await book.xlsx.readFile(file);
    expect(book.worksheets[0].getCell("A1").value).toBe("SKU");
    expect(book.worksheets[0].getCell("A3").value).toBe("Total for the entire selection");
    expect(book.worksheets[0].getCell("B3").value).toBe(10000.01);
  });
});
