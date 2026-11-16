import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { compareSheets } from "../src/core/table/compare";
import { rememberCellValues, type NativeCell } from "../src/core/table/cell-values";
import { analyze } from "../src/core/trading/planner";
import { assertRecipeColumns } from "../src/shared/trade-mapping";
import { tradeRecipeSchema, type TradeTable, type TradeView, type TradeQuality } from "../src/shared/trading";
import { compareTradePlans } from "../src/shared/trade-variants";
import type { TradePlan } from "../src/shared/trading";
import type { ExcelSheet } from "../src/shared/contracts";
import { Service } from "../src/core/service";

function sheet(headers: string[], values: NativeCell[][]): ExcelSheet {
  const s = { name: "Data", headers, rows: values.map((r) => r.map(String)), rowNumbers: values.map((_, i) => i + 2) };
  rememberCellValues(s, new Map(values.map((r, i) => [i + 2, r])));
  return s;
}
it("comparison matches reordered columns by name and reports added, removed and price changes", () => {
  const result = compareSheets(sheet(["SKU", "Price"], [["001", 0], ["gone", 2], ["money", 0.1]]),
    sheet(["Price", "SKU"], [[4, "001"], [3, "new"], [0.3, "money"]]), ["SKU"]);
  expect(result.rows).toHaveLength(4);
  expect(result.rows.find((r) => r[0] === "001")![4]).toContain("% не определён");
  expect(result.rows.find((r) => r[0] === "money")![4]).toContain("Δ 0.2");
  expect(result.rows.find((r) => r[0] === "gone")![1]).toBe("Удалён");
  expect(result.rows.find((r) => r[0] === "new")![1]).toBe("Добавлен");
});
it("comparison supports composite keys and reports duplicate ambiguity without picking a row", () => {
  const a = sheet(["SKU", "Store", "Stock"], [["01", "A", 3], ["01", "B", 2]]);
  const b = sheet(a.headers, [["01", "A", 4], ["01", "B", 2]]);
  expect(compareSheets(a, b, ["SKU", "Store"]).rows).toHaveLength(1);
  expect(() => compareSheets(a, b, ["SKU"])).toThrow("повторный");
  const report = compareSheets(a, b, ["SKU"], true);
  expect(report.rows).toHaveLength(1);
  expect(report.rows[0][1]).toContain("неоднозначно");
  expect(JSON.parse(report.rows[0][2])).toHaveLength(2);
});
it("comparison accepts explicit renamed-column mapping and rejects reusing one target column", () => {
  const a = sheet(["SKU", "Price"], [["001", 3]]), b = sheet(["Article", "Cost"], [["001", 4]]);
  expect(compareSheets(a, b, ["SKU"], false, { SKU: "Article", Price: "Cost" }).rows[0][4]).toContain("Price: 3 → 4");
  expect(() => compareSheets(a, b, ["SKU"], false, { SKU: "Article", Price: "Article" })).toThrow("сопоставьте");
});
it("comparison treats prototype-shaped headers as data and handles very large finite numbers", () => {
  const a = sheet(["constructor", "__proto__"], [["001", 1e100]]), b = sheet(a.headers, [["001", 2e100]]);
  expect(compareSheets(a, b, ["constructor"]).rows[0][4]).toContain("превышена поддерживаемая точность");
});
it("comparison keeps zero, text zero, leading zeros and date keys distinct", () => {
  const date = new Date("2026-10-22T12:00:00Z");
  const a = sheet(["Key", "Value"], [[0, 1], ["0", 2], ["001", 3], [date, 4]]);
  const b = sheet(a.headers, [[0, 1], ["0", 2], ["001", 3], [date.toISOString(), 4]]);
  expect(compareSheets(a, b, ["Key"]).rows.map((r) => r[1]).sort()).toEqual(["Добавлен", "Удалён"]);
  expect(() => compareSheets(a, sheet(["Wrong"], [["x"]]), ["Key"])).toThrow("названия");
});
const table = (rows: (string | number | boolean | null)[][]): TradeTable => ({ id: randomUUID(), file: "synthetic.xlsx", sheet: "Data",
  headers: ["SKU", "Store", "Stock", "Sales", "Reserve", "Pack", "Maximum"], rows, rowNumbers: rows.map((_, i) => i + 2), formulaCells: [], warnings: [] });
const mapping = { sku: "SKU", store: "Store", stock: "Stock", sales: "Sales", reserve: "Reserve", pack: "Pack", maximum: "Maximum" };
it("purchase explains available stock, reserve, packaging and maximum without creating documents", () => {
  const result = analyze([table([["001", "A", 8, 10, 7, 5, 100]])], mapping, 10, 10, "reject");
  expect(result.products[0]).toMatchObject({ stock: 8, sales: 10, reserve: 7, available: 1, demand: 10, purchase: 10 });
  expect(result.products[0].explanation).toContain("остаток 8 − резерв 7 = доступно 1");
  expect(analyze([table([["001", "A", 8, 10, 7, 5, 12]])], mapping, 10, 10, "reject").products[0].purchase).toBe(0);
});
it("missing sales is different from zero sales; conflicting packs and excess reserves block forecast", () => {
  const { sales: ignored, ...withoutSales } = mapping;
  void ignored;
  expect(analyze([table([["001", "A", 8, 0, 0, 1, 100]])], withoutSales, 10, 10, "reject").products[0].purchase).toBeNull();
  expect(analyze([table([["001", "A", 8, 0, 0, 1, 100]])], mapping, 10, 10, "reject").products[0].purchase).toBe(0);
  expect(analyze([table([["001", "A", 8, 5, 9, 1, 100]])], mapping, 10, 10, "reject").products[0].purchase).toBeNull();
  expect(analyze([table([["001", "A", 8, 5, 0, 1, 100], ["001", "B", 8, 5, 0, 2, 100]])], mapping, 10, 10, "reject").products[0].purchase).toBeNull();
});
it("recipes accept reordered columns and legacy v1 but reject missing or changed mapped columns", () => {
  const recipe = tradeRecipeSchema.parse({ version: 1, mapping: { sku: "SKU", store: "Store", stock: "Stock" }, rules: [{ name: "1" }],
    sourceColumns: [{ name: "Stock", type: "number" }] });
  const target = { sheet: "Data", headers: ["Stock", "Store", "SKU"], columns: [{ name: "Stock", type: "number" as const, hidden: false }] };
  expect(() => assertRecipeColumns(recipe, [target])).not.toThrow();
  expect(() => assertRecipeColumns(recipe, [{ ...target, headers: ["SKU", "Store"] }])).toThrow("Stock");
  expect(() => assertRecipeColumns(recipe, [{ ...target, columns: [{ name: "Stock", type: "text", hidden: false }] }])).toThrow("тип");
  expect(tradeRecipeSchema.parse({ ...recipe, sourceColumns: undefined }).version).toBe(1);
});
it("variant comparison preserves thousandth quantities and refuses different source revisions", () => {
  const p: TradePlan = { id: "a", revision: 1, lines: [{ sku: "001", name: "x", from: "A", to: "B", quantity: 0.1, sourceBefore: 1, sourceAfter: 0.9, targetBefore: 0, targetAfter: 0.1, rule: "1", reason: "x" }], before: 1, after: 1, quantity: 0.1, matched: 1, warnings: [] };
  const n = { ...p, lines: [{ ...p.lines[0], quantity: 0.3 }] };
  expect(compareTradePlans(p, n)).toEqual([{ sku: "001", from: "A", to: "B", before: 0.1, after: 0.3 }]);
  expect(() => compareTradePlans(p, { ...n, revision: 2 })).toThrow("снимка");
});
const dirs: string[] = [], services: Service[] = [];
afterEach(() => { for (const s of services.splice(0)) { s.workflow.dispose(); s.db.close(); } for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
it("report creation keeps quantities numeric, false boolean and leading-zero identifiers as text", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-report-types-")); dirs.push(root);
  const svc = new Service(path.join(root, "data")); services.push(svc);
  const output = path.join(root, "report.xlsx");
  await svc.execute("excelSave", { headers: ["SKU", "Before", "After", "Flag"], rows: [["001", 0, 0.3, false]] }, output);
  const book = new ExcelJS.Workbook(); await book.xlsx.readFile(output);
  expect(book.worksheets[0].getRow(2).values).toEqual([undefined, "001", 0, 0.3, false]);
});
it("quality export contains original rows, is readable and rejects a stale report", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-quality-report-")); dirs.push(root);
  const source = path.join(root, "source.xlsx"), output = path.join(root, "report.xlsx");
  const book = new ExcelJS.Workbook(); book.addWorksheet("Data").addRows([["SKU", "Store", "Stock"], ["001", "A", -1]]); await book.xlsx.writeFile(source);
  const before = fs.readFileSync(source), svc = new Service(path.join(root, "data")); services.push(svc);
  const view = await svc.execute("tradeOpen", {}, undefined, undefined, [source]) as TradeView;
  const result = await svc.execute("tradeQuality", { session: view.session, tables: [view.tables[0].id], mapping: { sku: "SKU", store: "Store", stock: "Stock" } }) as TradeQuality;
  expect(result.issueCount).toBe(1);
  await svc.execute("tradeExport", { session: view.session, kind: "quality" }, output);
  const exported = new ExcelJS.Workbook(); await exported.xlsx.readFile(output);
  expect(exported.worksheets[0].getRow(2).getCell(3).value).toBe(2);
  expect(exported.getWorksheet("Контроль")!.getRow(3).getCell(2).value).toBe(1);
  expect(fs.readFileSync(source)).toEqual(before);
  await svc.execute("tradeColumn", { session: view.session, table: view.tables[0].id, operation: "rename", column: "Stock", name: "Quantity" });
  await expect(svc.execute("tradeExport", { session: view.session, kind: "quality" }, output)).rejects.toThrow("актуальную");
});
