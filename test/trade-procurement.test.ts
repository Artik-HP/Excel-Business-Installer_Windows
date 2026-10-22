import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { analyze, simulate } from "../src/core/trading/planner";
import { inspectTradeData } from "../src/core/trading/quality";
import { suggestTradeMapping } from "../src/shared/trade-mapping";
import { tradeRecipeSchema, tradingActions, type TradeTable, type TradeView, type TradeAnalysis } from "../src/shared/trading";
import { Service } from "../src/core/service";
import { detectFormat } from "../src/core/table/formats";

const headers = ["SKU", "Store", "Stock", "Sales", "Reserve", "Pack", "Incoming", "Maximum"];
const mapping = { sku: "SKU", store: "Store", stock: "Stock", sales: "Sales", reserve: "Reserve", pack: "Pack", incoming: "Incoming", maximum: "Maximum" };
function table(rows: TradeTable["rows"]): TradeTable {
  return { id: randomUUID(), file: "synthetic.xlsx", sheet: "Data", headers, rows, rowNumbers: rows.map((_, i) => i + 2), formulaCells: [], warnings: [] };
}
const forecast = (rows: TradeTable["rows"], scope: TradeAnalysis["scope"] = "network") => analyze([table(rows)], mapping, 10, 10, "reject", scope);

it("unsupported-format guidance lists the existing XLS and XLSB readers", () => {
  expect(detectFormat("old.xls")).toBe("xls");
  expect(detectFormat("old.xlsb")).toBe("xlsb");
  expect(() => detectFormat("unsupported.pdf")).toThrow("XLS, XLSB");
});

it("deducts expected receipts once, rounds to a pack and retains current stock coverage", () => {
  const p = forecast([["001", "A", 8, 10, 7, 5, 5, 100]]).products[0];
  expect(p).toMatchObject({ sku: "001", stock: 8, reserve: 7, available: 1, incoming: 5, projectedAvailable: 6, demand: 10, purchase: 5, uncovered: 0, days: 1 });
  expect(p.explanation).toContain("потребность 4");
});

it("expected receipts occupy physical maximum space and exposes the remaining shortage", () => {
  const p = forecast([["001", "A", 8, 10, 7, 5, 5, 12]]).products[0];
  expect(p).toMatchObject({ purchase: 0, uncovered: 4 });
  expect(p.explanation).toContain("ограничена максимумом");
  expect(forecast([["001", "A", 0, 10, 0, 5, 0, 7]]).products[0]).toMatchObject({ purchase: 5, uncovered: 5 });
});

it("distinguishes a pooled network from independent stores without moving stock", () => {
  const source = table([["001", "A", 20, 0, 0, 1, 0, 100], ["001", "B", 0, 10, 0, 1, 0, 100]]);
  const before = structuredClone(source);
  const network = analyze([source], mapping, 10, 10, "reject");
  expect(network.scope).toBe("network");
  expect(network.products).toHaveLength(1);
  expect(network.products[0].purchase).toBe(0);
  const local = analyze([source], mapping, 10, 10, "reject", "store");
  expect(local.products.find((p) => p.store === "B")).toMatchObject({ sku: "001", stock: 0, purchase: 10 });
  expect(local.products.find((p) => p.store === "A")!.purchase).toBe(0);
  expect(source).toEqual(before);
});

it("receipts stay at their store, including store names that could collide in string keys", () => {
  const result = forecast([["a/b", "c", 0, 10, 0, 1, 10, 100], ["a", "b/c", 0, 10, 0, 1, 0, 100]], "store");
  expect(result.products).toHaveLength(2);
  expect(result.products.find((p) => p.sku === "a")!.purchase).toBe(10);
  expect(result.products.find((p) => p.sku === "a/b")!.purchase).toBe(0);
});

it("does not turn a future receipt into transferable current stock", () => {
  const source = table([["001", "A", 0, 0, 0, 1, 100, 100], ["001", "B", 0, 10, 0, 1, 0, 100]]);
  const recipe = tradeRecipeSchema.parse({ version: 1, mapping, rules: [{ name: "move", sources: ["A"], targets: ["B"], targetStock: 10 }] });
  expect(simulate([source], recipe, 0).plan).toMatchObject({ quantity: 0, lines: [], before: 0, after: 0 });
});

it("old v1 recipes and unmapped receipts retain their prior calculation", () => {
  const { incoming: ignored, ...oldMapping } = mapping;
  void ignored;
  const recipe = tradeRecipeSchema.parse({ version: 1, mapping: oldMapping, rules: [{ name: "legacy" }] });
  const result = analyze([table([["001", "A", 8, 10, 7, 5, null, 100]])], recipe.mapping, 10, 10, "reject");
  expect(result.products[0]).toMatchObject({ incoming: 0, purchase: 10, uncovered: 0 });
  expect(result.warnings.join(" ")).toContain("не сопоставлены");
  expect(tradingActions.tradeAnalyze.parse({ session: randomUUID(), tables: [randomUUID()], mapping: oldMapping, periodDays: 10, coverDays: 10 }).scope).toBe("network");
});

describe("incoming quantities are validated, never silently replaced", () => {
  it.each([null, "", " ", "bad", "=SUM(A1)", -1, 0.0001, true])("rejects %s in analysis and reports the original source row", (value) => {
    const source = table([["001", "A", 8, 10, 0, 1, value, 100]]);
    expect(() => analyze([source], mapping, 10, 10, "reject")).toThrow();
    const quality = inspectTradeData([source], mapping, "reject");
    expect(quality.issues).toEqual(expect.arrayContaining([expect.objectContaining({ row: 2, field: "Incoming", value })]));
  });
  it("uses zero for mapped empty cells only under the explicit blank-as-zero policy", () => {
    expect(analyze([table([["001", "A", 8, 10, 0, 1, null, 100]])], mapping, 10, 10, "zero").products[0].purchase).toBe(2);
    expect(() => analyze([table([["001", "A", 8, 10, 0, 1, " ", 100]])], mapping, 10, 10, "zero")).toThrow();
  });
});

it("keeps fractional quantities exact at a thousandth and does not buy below the mapped minimum", () => {
  const source = table([["001", "A", 0.1, 0.3, 0, 0.1, 0.1, 1]]);
  expect(analyze([source], mapping, 10, 10, "reject").products[0]).toMatchObject({ projectedAvailable: 0.2, purchase: 0.1, uncovered: 0 });
  source.headers = [...headers, "Min"];
  source.rows[0].push(0.5);
  expect(analyze([source], { ...mapping, minimum: "Min" }, 10, 10, "reject").products[0].purchase).toBe(0.3);
});

it("missing sales is not a zero recommendation and anomalies stay blocked in both scopes", () => {
  const { sales: ignored, ...withoutSales } = mapping;
  void ignored;
  for (const scope of ["network", "store"] as const) {
    const source = table([["001", "A", 8, 0, 0, 1, 0, 100]]);
    expect(analyze([source], withoutSales, 10, 10, "reject", scope).products[0]).toMatchObject({ purchase: null, uncovered: null });
    expect(analyze([source], mapping, 10, 10, "reject", scope).products[0].purchase).toBe(0);
    expect(forecast([["001", "A", 8, 10, 9, 1, 0, 100]], scope).products[0].purchase).toBeNull();
    expect(forecast([["001", "A", 8, 10, 0, 1, 0, 100], ["001", "B", 8, 10, 0, 2, 0, 100]], scope).products.every((p) => p.purchase === null)).toBe(true);
  }
  expect(() => forecast([["001", "A", 0, 10, 0, 1, 0, 100], ["001", "A", 0, 10, 0, 1, 0, 100]])).toThrow("Повторный");
});

it("suggests only unambiguous receipt headers", () => {
  expect(suggestTradeMapping(["Incoming"]).incoming).toBe("Incoming");
  expect(suggestTradeMapping(["Очікується"]).incoming).toBe("Очікується");
  expect(suggestTradeMapping(["Incoming", "Ожидается"]).incoming).toBeUndefined();
});

const dirs: string[] = [], services: Service[] = [];
afterEach(() => {
  for (const svc of services.splice(0)) { svc.workflow.dispose(); svc.db.close(); }
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
it("exports full numeric store calculations, purchases and shortages; source and ledger remain intact", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-procurement-")); dirs.push(root);
  const source = path.join(root, "source.xlsx"), output = path.join(root, "analysis.xlsx");
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([headers, ["001", "A", 8, 10, 7, 5, 5, 12], ["001", "B", 0, 10, 0, 5, 0, 100], ["002", "B", 8, 0, 9, 1, 0, 100]]);
  await book.xlsx.writeFile(source);
  const before = fs.readFileSync(source), svc = new Service(path.join(root, "data")); services.push(svc);
  const view = await svc.execute("tradeOpen", {}, undefined, undefined, [source]) as TradeView;
  const args = { session: view.session, tables: [view.tables[0].id], mapping, periodDays: 10, coverDays: 10, scope: "store" };
  await svc.execute("tradeAnalyze", args);
  await svc.execute("tradeExport", { session: view.session, kind: "analysis" }, output);
  const report = new ExcelJS.Workbook(); await report.xlsx.readFile(output);
  expect(report.worksheets.map((s) => s.name)).toEqual(["Товары", "Магазины", "Методика", "К закупке", "Дефицит"]);
  const purchase = report.getWorksheet("К закупке")!, shortage = report.getWorksheet("Дефицит")!;
  expect(purchase.rowCount).toBe(2);
  expect(purchase.getRow(2).getCell(1).value).toBe("001");
  expect(purchase.getRow(2).getCell(8).value).toBe(10);
  expect(purchase.getRow(2).getCell(12).value).toBe("B");
  expect(shortage.getRow(2).getCell(8).value).toBe(0);
  expect(shortage.getRow(2).getCell(13).value).toBe(5);
  expect(shortage.getRow(2).getCell(14).value).toBe(6);
  expect(shortage.getRow(2).getCell(15).value).toBe(4);
  expect(report.getWorksheet("Товары")!.getRow(4).getCell(8).value).toBeNull();
  expect(svc.db.one<{ n: number }>("SELECT count(*) AS n FROM documents")!.n).toBe(0);
  expect(fs.readFileSync(source)).toEqual(before);
  await svc.execute("tradeColumn", { session: view.session, table: view.tables[0].id, operation: "rename", column: "Incoming", name: "Expected" });
  await expect(svc.execute("tradeExport", { session: view.session, kind: "analysis" }, output)).rejects.toThrow("Сначала рассчитайте");
  await expect(svc.execute("tradeAnalyze", { ...args, scope: "unknown" })).rejects.toThrow();
});
