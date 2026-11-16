import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { read as readXlsx } from "xlsx";
import { patchWorkbook } from "../src/core/trading/ooxml";
import { preflightWorkbook } from "../src/core/trading/preflight";
import {
  allocate,
  simulate,
  analyze,
  units,
} from "../src/core/trading/planner";
import {
  openTradeFiles,
  tradeView,
  editColumn,
  undoTrade,
  exportOriginal,
  exportTables,
  excludeTradeRows,
} from "../src/core/trading/workbook";
import { inspectTradeData } from "../src/core/trading/quality";
import { tradePredicate } from "../src/core/trading/rules";
import {
  tradeRecipeSchema,
  type TradeTable,
  type TradeCell,
  type TradeRecipe,
  type TradeView,
  type TradePlan,
} from "../src/shared/trading";
import { ruleSchema, type RuleNode, type CondOp } from "../src/shared/rules";
import { suggestTradeMapping } from "../src/shared/trade-mapping";
import { Service } from "../src/core/service";

const roots: string[] = [],
  services: Service[] = [];
afterEach(async () => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const r of roots.splice(0))
    await fs.rm(r, { recursive: true, force: true });
});
async function root() {
  const r = await fs.mkdtemp(path.join(os.tmpdir(), "storeflow-trading-"));
  roots.push(r);
  return r;
}
const headers = [
  "SKU",
  "Store",
  "Stock",
  "Sales",
  "Reserve",
  "Minimum",
  "Maximum",
  "Pack",
  "Priority",
  "Weight",
  "Promo",
];
const mapping = {
  sku: "SKU",
  store: "Store",
  stock: "Stock",
  sales: "Sales",
  reserve: "Reserve",
  minimum: "Minimum",
  maximum: "Maximum",
  pack: "Pack",
  priority: "Priority",
  weight: "Weight",
};
const table = (rows: TradeCell[][], labels = headers): TradeTable => ({
  id: randomUUID(),
  file: "synthetic.xlsx",
  sheet: "Data",
  headers: labels,
  rows,
  rowNumbers: rows.map((_, i) => i + 2),
  formulaCells: [],
  warnings: [],
});
const recipe = (
  rules: unknown[] = [
    {
      name: "deficit",
      sources: ["A"],
      targets: ["B", "C"],
      minimum: 2,
      targetStock: 8,
    },
  ],
): TradeRecipe => tradeRecipeSchema.parse({ version: 1, mapping, rules });
const stock = () =>
  table([
    ["007", "A", 12, 0, 2, 2, 30, 1, 1, 1, null],
    ["007", "B", 1, 9, 0, 0, 8, 1, 2, 70, null],
    ["007", "C", 0, 3, 0, 0, 8, 1, 1, 30, null],
  ]);
async function workbook(
  file: string,
  rows: ExcelJS.CellValue[][],
  formula = false,
) {
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet("Data");
  ws.addRows(rows);
  if (formula) {
    ws.getCell("D2").value = {
      formula: 'IF(MAX(0,ROUNDUP(C2*2,0))=0,"",MAX(0,ROUNDUP(C2*2,0)))',
      result: 24,
    };
    ws.getCell("D2").numFmt = "0.00";
    ws.getCell("A1").font = { bold: true };
    book.addWorksheet("Lookup").getCell("A1").value = {
      formula: "Data!$D$2",
      result: 24,
    };
  }
  await book.xlsx.writeFile(file);
}
describe("inventory allocation", () => {
  it("conserves stock and respects reserve plus source minimum", () => {
    const t = stock(),
      original = structuredClone(t);
    const { plan, proposed } = simulate([t], recipe(), 0);
    expect(plan.before).toBe(13);
    expect(plan.after).toBe(13);
    expect(plan.quantity).toBe(8);
    expect(proposed[0].rows.map((r) => r[2])).toEqual([4, 5, 4]);
    expect(t).toEqual(original);
    expect(plan.lines.every((l) => l.sku === "007")).toBe(true);
  });
  it("several sources and several rules share destination capacity", () => {
    const t = stock();
    t.rows.push(["007", "D", 20, 0, 0, 0, 50, 1, 1, 1, null]);
    t.rowNumbers.push(5);
    const r = recipe([
      { name: "first", sources: ["A", "D"], targets: ["B"], targetStock: 5 },
      { name: "again", sources: ["A", "D"], targets: ["B"], targetStock: 5 },
    ]);
    const result = simulate([t], r, 0);
    expect(result.plan.quantity).toBe(4);
    expect(result.proposed[0].rows[1][2]).toBe(5);
  });
  it.each([
    "sales",
    "percent",
    "equal",
    "fixed",
    "priority",
    "deficit",
  ] as const)("supports %s while retaining caps", (mode) => {
    const result = simulate(
      [stock()],
      recipe([
        {
          name: mode,
          mode,
          sources: ["A"],
          targets: ["B", "C"],
          targetStock: 8,
          fixed: 2,
        },
      ]),
      0,
    );
    expect(result.plan.quantity).toBeGreaterThan(0);
    expect(result.plan.after).toBe(result.plan.before);
    for (const line of result.plan.lines) {
      expect(line.sourceAfter).toBeGreaterThanOrEqual(4);
      expect(line.targetAfter).toBeLessThanOrEqual(8);
    }
  });
  it("respects fractional packs with exact thousandths", () => {
    const t = stock();
    t.rows[0][2] = 1.3;
    t.rows[0][4] = 0.1;
    t.rows[0][5] = 0.2;
    for (const r of t.rows) r[7] = 0.25;
    t.rows[1][2] = 0;
    t.rows[2][2] = 0;
    const result = simulate(
      [t],
      recipe([
        {
          name: "fraction",
          sources: ["A"],
          targets: ["B", "C"],
          targetStock: 0.5,
        },
      ]),
      0,
    );
    expect(result.plan.quantity).toBe(1);
    expect(result.plan.before).toBe(1.3);
    expect(result.plan.after).toBe(1.3);
    expect(result.proposed[0].rows.map((r) => r[2])).toEqual([0.3, 0.5, 0.5]);
  });
  it("does not fabricate stock for a missing destination SKU", () => {
    const t = stock();
    t.rows[1][0] = "008";
    t.rows[2][0] = "009";
    expect(simulate([t], recipe(), 0).plan.lines).toHaveLength(0);
  });
  it("rejects duplicate snapshots and mixed pack sizes", () => {
    const t = stock();
    t.rows.push(t.rows[0]);
    expect(() => simulate([t], recipe(), 0)).toThrow(/Повторный остаток/);
    const u = stock();
    u.rows[1][7] = 2;
    expect(() => simulate([u], recipe(), 0)).toThrow(/кратность/);
  });
  it("separate files can supply compatible tables", () => {
    const a = stock(),
      b = table(a.rows.splice(1));
    a.rowNumbers = [2];
    const r = simulate([a, b], recipe(), 0);
    expect(r.plan.quantity).toBe(8);
    expect(r.proposed).toHaveLength(2);
  });
  it("priorities are deterministic and received stock is not re-exported", () => {
    const r = simulate(
      [stock()],
      recipe([
        {
          name: "low",
          priority: 0,
          sources: ["A"],
          targets: ["C"],
          targetStock: 8,
        },
        {
          name: "high",
          priority: 10,
          sources: ["A"],
          targets: ["B"],
          targetStock: 8,
        },
        { name: "cycle", sources: ["B"], targets: ["C"], targetStock: 8 },
      ]),
      0,
    );
    expect(r.plan.lines[0].rule).toBe("high");
    expect(r.plan.lines.every((l) => l.from === "A")).toBe(true);
  });
  it("requires period data for demand and refuses unknown numeric inputs", () => {
    const r = recipe();
    delete r.mapping.sales;
    r.rules[0].useDemand = true;
    expect(() => simulate([stock()], r, 0)).toThrow(/продаж/);
    const t = stock();
    t.rows[0][2] = null;
    expect(() => simulate([t], recipe(), 0)).toThrow(/Пустое/);
    t.rows[0][4] = 0;
    const zero = recipe();
    zero.blankNumbers = "zero";
    expect(simulate([t], zero, 0).plan.quantity).toBe(0);
  });
  it("largest remainder remains capped under 2000 deterministic allocations", () => {
    let seed = 91;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    for (let n = 0; n < 2000; n++) {
      const caps = Array.from(
          { length: 2 + (random() % 12) },
          () => random() % 500,
        ),
        weights = caps.map(() => random() % 100),
        total = random() % 3000;
      const q = allocate(total, caps, weights);
      expect(
        q.every((v, i) => Number.isInteger(v) && v >= 0 && v <= caps[i]),
      ).toBe(true);
      expect(q.reduce((a, b) => a + b, 0)).toBe(
        Math.min(
          total,
          caps.reduce((n, v, i) => n + (weights[i] ? v : 0), 0),
        ),
      );
    }
  });
  it.each([-1, "=1+1", true, "#VALUE!", " ", 0.0001])(
    "rejects invalid quantity %s",
    (value) => expect(() => units(value, "Stock", "zero")).toThrow(),
  );
});
describe("typed conditions and validation", () => {
  const values: TradeCell[][] = [[null], [""], [" "], [0], ["0"], [1], [1], []];
  const count = (op: CondOp) => {
    const t = table(values, ["Value"]),
      test = tradePredicate({ type: "cond", field: "Value", op }, t);
    return t.rows.map((_, i) => i).filter(test);
  };
  it("distinguishes blank, absent, spaces, number zero and string zero", () => {
    expect(count("blank")).toEqual([0, 1]);
    expect(count("whitespace")).toEqual([2]);
    expect(count("missing")).toEqual([7]);
    expect(count("numberZero")).toEqual([3]);
    expect(count("textZero")).toEqual([4]);
    expect(count("notZero")).toEqual([5, 6]);
  });
  it("counts typed duplicate/unique values", () => {
    expect(count("duplicate")).toEqual([5, 6]);
    expect(count("unique")).toEqual([0, 1, 2, 3, 4, 7]);
  });
  it("supports nested AND OR NOT plus comparison to another column", () => {
    const t = stock(),
      rule: RuleNode = {
        type: "group",
        op: "and",
        rules: [
          { type: "cond", field: "Stock", op: "gt", valueField: "Reserve" },
          {
            type: "group",
            op: "or",
            not: true,
            rules: [{ type: "cond", field: "Store", op: "in", value: "B|C" }],
          },
        ],
      };
    expect(t.rows.map((_, i) => i).filter(tradePredicate(rule, t))).toEqual([
      0,
    ]);
    expect(
      t.rows
        .map((_, i) => i)
        .filter(
          tradePredicate(
            { type: "cond", field: "Store", op: "notIn", value: "A|B" },
            t,
          ),
        ),
    ).toEqual([2]);
  });
  it("bounds depth before recursive validation", () => {
    let node: unknown = { type: "cond", field: "a", op: "eq", value: "x" };
    for (let i = 0; i < 1000; i++)
      node = { type: "group", op: "and", rules: [node] };
    expect(() => ruleSchema.parse(node)).toThrow(/100 узлов/);
  });
  it("does not automatically merge ambiguous fields", () => {
    expect(
      suggestTradeMapping([
        "SKU",
        "Product Code",
        "Цена закупки",
        "Цена продажи",
        "Stock",
      ]),
    ).toEqual({ stock: "Stock" });
  });
  it("leaves unavailable analytics null", () => {
    const m = { sku: "SKU", store: "Store", stock: "Stock" };
    const r = analyze([stock()], m, 365, 30, "reject");
    expect(r.products[0].sales).toBeNull();
    expect(r.products[0].abc).toBeNull();
    expect(r.products[0].purchase).toBeNull();
    const a = analyze([stock()], mapping, 30, 30, "reject");
    expect(a.products[0].sales).toBe(12);
    expect(a.products[0].demand).toBe(12);
  });
  it("reports negative ledger quantities without inventing demand or allowing transfers", () => {
    const t = stock();
    t.rows[0][2] = -2;
    t.rows[0][3] = -1;
    const a = analyze([t], mapping, 30, 30, "reject");
    expect(a.products[0].stock).toBe(-1);
    expect(a.products[0].sales).toBe(11);
    expect(a.products[0].demand).toBeNull();
    expect(a.products[0].purchase).toBeNull();
    expect(a.warnings.join(" ")).toContain("Отрицательные");
    expect(() => simulate([t], recipe(), 0)).toThrow(/неотрицательное/);
  });
  it("aggregates fractional quantities exactly and rejects ambiguous analytical snapshots", () => {
    const t = table(
      [
        ["x", "a", 0.1, 0.1],
        ["x", "b", 0.2, 0.2],
      ],
      ["SKU", "Store", "Stock", "Sales"],
    );
    const m = { sku: "SKU", store: "Store", stock: "Stock", sales: "Sales" };
    const a = analyze([t], m, 30, 30, "reject");
    expect(a.products[0].stock).toBe(0.3);
    expect(a.products[0].sales).toBe(0.3);
    t.rows.push(t.rows[0]);
    expect(() => analyze([t], m, 30, 30, "reject")).toThrow(
      /Повторный остаток/,
    );
  });
});
describe("workbook safety and service integration", () => {
  it("never treats cached array formula output as stock and protects original array structure", async () => {
    const dir = await root(),
      file = path.join(dir, "array.xlsx"),
      out = path.join(dir, "copy.xlsx");
    const b = new ExcelJS.Workbook(),
      w = b.addWorksheet("Data");
    w.addRows([
      ["SKU", "Store", "Stock", "Array1", "Array2"],
      [
        "007",
        "A",
        10,
        { formula: "{1,2}", shareType: "array", ref: "D2:E2", result: 1 },
        2,
      ],
    ]);
    await b.xlsx.writeFile(file);
    const before = await fs.readFile(file),
      s = await openTradeFiles([file]),
      t = s.tables[0];
    expect(t.rows[0][4]).toBe("#ARRAY_RESULT:D2:E2");
    await exportOriginal(s, t.id, out);
    expect(await fs.readFile(out)).toEqual(before);
    expect(() =>
      editColumn(s, t.id, { operation: "fill", column: "Array2", value: 0 }),
    ).toThrow(/формулу/);
    editColumn(s, t.id, { operation: "fill", column: "Stock", value: 5 });
    await expect(exportOriginal(s, t.id, out)).rejects.toThrow(/массив/);
  });
  it("diagnoses all conflicts without modifying data and bounds the diagnostic preview", () => {
    const t = stock();
    t.rows[0][2] = -1;
    t.rows.push([...t.rows[1]]);
    t.rowNumbers.push(5);
    t.rows[2][0] = "";
    const before = structuredClone(t),
      q = inspectTradeData([t], mapping, "reject");
    expect(q.counts).toEqual({
      duplicate: 2,
      negative: 1,
      invalid: 0,
      missing: 1,
    });
    expect(t).toEqual(before);
    const many = table(
      Array.from({ length: 1500 }, () => ["dup", "store", 1]),
      ["SKU", "Store", "Stock"],
    );
    const report = inspectTradeData(
      [many],
      { sku: "SKU", store: "Store", stock: "Stock" },
      "reject",
    );
    expect(report.issueCount).toBe(1500);
    expect(report.issues.length).toBe(1000);
    expect(report.truncated).toBe(true);
  });
  it("excludes only explicitly chosen physical rows, validates all rows before edits, and supports undo", async () => {
    const dir = await root(),
      file = path.join(dir, "source.xlsx"),
      out = path.join(dir, "copy.xlsx");
    await workbook(file, [headers, ...stock().rows]);
    const s = await openTradeFiles([file]),
      t = s.tables[0];
    expect(() =>
      excludeTradeRows(s, [
        { table: t.id, row: 2 },
        { table: t.id, row: 999 },
      ]),
    ).toThrow(/уже исключена/);
    expect(s.revision).toBe(0);
    expect(s.tables[0].rows.length).toBe(3);
    excludeTradeRows(s, [
      { table: t.id, row: 3 },
      { table: t.id, row: 3 },
    ]);
    expect(s.tables[0].rowNumbers).toEqual([2, 4]);
    expect(s.tables[0].excludedRows).toBe(1);
    expect(
      analyze(s.tables, mapping, 30, 30, "reject").warnings.join(" "),
    ).toContain("Исключённые строки:");
    // Исключение сужает рабочий набор, но не меняет исходную книгу: копия с формулами по-прежнему доступна,
    // а исключённая строка остаётся в ней как была (подробные проверки — test/trading-exclude-export.test.ts).
    await exportOriginal(s, t.id, out);
    expect((await fs.readFile(out)).equals(await fs.readFile(file))).toBe(true);
    undoTrade(s);
    expect(s.tables[0].rowNumbers).toEqual([2, 3, 4]);
    expect(s.tables[0].excludedRows).toBeUndefined();
  });
  it("requires IPC confirmation for exclusion, records chosen rows and invalidates old plans", async () => {
    const dir = await root(),
      file = path.join(dir, "stock.xlsx");
    await workbook(file, [headers, ...stock().rows]);
    const svc = new Service(path.join(dir, "data"));
    services.push(svc);
    const view = (await svc.execute("tradeOpen", {}, undefined, undefined, [
      file,
    ])) as TradeView;
    const plan = (await svc.execute("tradePlan", {
      session: view.session,
      tables: [view.tables[0].id],
      recipe: recipe(),
    })) as TradePlan;
    const input = {
      session: view.session,
      rows: [{ table: view.tables[0].id, row: 3 }],
    };
    await expect(
      svc.execute("tradeExcludeRows", { ...input, confirm: false }),
    ).rejects.toThrow();
    const changed = (await svc.execute("tradeExcludeRows", {
      ...input,
      confirm: true,
    })) as TradeView;
    expect(changed.tables[0].count).toBe(2);
    await expect(
      svc.execute("tradeApply", {
        session: view.session,
        plan: plan.id,
        confirm: true,
      }),
    ).rejects.toThrow(/устарел/);
    expect(
      svc.db.one<{ n: number }>(
        "SELECT count(*) n FROM audit WHERE action='trade.exclude'",
      )!.n,
    ).toBe(1);
  });
  it("keeps unknown OOXML parts, drawing relations and untouched values byte for byte after an edit", async () => {
    const dir = await root(),
      file = path.join(dir, "source.xlsx"),
      out = path.join(dir, "copy.xlsx");
    await workbook(
      file,
      [
        ["SKU", "Store", "Stock", "Order"],
        ["007", "A", 12, null],
      ],
      true,
    );
    const zip = await JSZip.loadAsync(await fs.readFile(file));
    const sheet = (
      await zip.file("xl/worksheets/sheet1.xml")!.async("string")
    ).replace('<c r="C2"', '<c r="B3"/><c r="C2"');
    zip.file("xl/worksheets/sheet1.xml", sheet);
    zip.file("customXml/item1.xml", '<unknown keep="yes">opaque</unknown>');
    zip.file("xl/drawings/drawing1.xml", '<drawing custom="preserve"/>');
    const before = await zip.generateAsync({ type: "nodebuffer" });
    await fs.writeFile(file, before);
    const s = await openTradeFiles([file]);
    editColumn(s, s.tables[0].id, {
      operation: "fill",
      column: "Stock",
      value: 7,
    });
    await exportOriginal(s, s.tables[0].id, out);
    const after = await JSZip.loadAsync(await fs.readFile(out));
    for (const name of [
      "customXml/item1.xml",
      "xl/drawings/drawing1.xml",
      "xl/styles.xml",
      "xl/sharedStrings.xml",
    ]) {
      expect(await after.file(name)!.async("nodebuffer")).toEqual(
        await zip.file(name)!.async("nodebuffer"),
      );
    }
    const parsed = readXlsx(await fs.readFile(out), {
      type: "buffer",
      cellFormula: true,
      sheetStubs: true,
    });
    expect(parsed.Sheets.Data.C2.v).toBe(7);
    expect(parsed.Sheets.Data.A2.v).toBe("007");
    expect(parsed.Sheets.Data.D2.f).toContain("ROUNDUP");
    expect(
      (await after.file("xl/worksheets/sheet1.xml")!.async("string")).match(
        /<c\b[^>]*\br="D2"[^>]*>([\s\S]*?)<\/c>/,
      )![1],
    ).not.toContain("<v>");
    expect(await fs.readFile(file)).toEqual(before);
  });
  it("invalidates only formula caches after a preceding self closing cell", async () => {
    const dir = await root(),
      file = path.join(dir, "source.xlsx");
    await workbook(
      file,
      [
        ["SKU", "Store", "Stock", "Order"],
        ["007", "A", 12, null],
      ],
      true,
    );
    const zip = await JSZip.loadAsync(await fs.readFile(file));
    zip.file(
      "xl/worksheets/sheet1.xml",
      (await zip.file("xl/worksheets/sheet1.xml")!.async("string")).replace(
        '<c r="C2"',
        '<c r="X9"/><c r="C2"',
      ),
    );
    const before = await zip.generateAsync({ type: "nodebuffer" });
    const after = await patchWorkbook(before, [
      { sheet: "Data", row: 2, column: 1, value: "B & <x>" },
    ]);
    const book = readXlsx(after, {
      type: "buffer",
      cellFormula: true,
      sheetStubs: true,
    });
    expect(book.Sheets.Data.B2.v).toBe("B & <x>");
    expect(book.Sheets.Data.C2.v).toBe(12);
    const patched = await JSZip.loadAsync(after);
    expect(
      (await patched.file("xl/worksheets/sheet1.xml")!.async("string")).match(
        /<c\b[^>]*\br="D2"[^>]*>([\s\S]*?)<\/c>/,
      )![1],
    ).not.toContain("<v>");
    expect(
      await patched.file("xl/worksheets/sheet2.xml")!.async("string"),
    ).not.toContain("<v>");
    await expect(
      patchWorkbook(before, [
        { sheet: "Data", row: 2, column: 1, value: "\u0001" },
      ]),
    ).rejects.toThrow(/символ XML/);
  });
  it.each([
    '<dimension ref="A1:XFD1048576"/>',
    '<x:mergeCell xmlns:x="urn:test" ref="A1:XFD1048576"/>',
  ])(
    "rejects oversized metadata before workbook allocation: %s",
    async (part) => {
      const zip = new JSZip();
      zip.file(
        "xl/worksheets/sheet1.xml",
        "<worksheet>" + part + "</worksheet>",
      );
      await expect(
        preflightWorkbook(await zip.generateAsync({ type: "nodebuffer" })),
      ).rejects.toThrow(/координаты/);
    },
  );
  it("preserves formula text, cross-sheet links, style and identifiers; invalidates caches", async () => {
    const dir = await root(),
      file = path.join(dir, "source.xlsx"),
      out = path.join(dir, "copy.xlsx");
    await workbook(
      file,
      [
        ["SKU", "Store", "Stock", "Order"],
        ["007", "A", 12, null],
      ],
      true,
    );
    const before = await fs.readFile(file),
      s = await openTradeFiles([file]),
      t = s.tables[0];
    expect(t.rows[0][3]).toMatch(/^=IF/);
    editColumn(s, t.id, { operation: "fill", column: "Stock", value: 7 });
    await exportOriginal(s, t.id, out);
    const result = new ExcelJS.Workbook();
    await result.xlsx.readFile(out);
    expect(result.getWorksheet("Data")!.getCell("A2").value).toBe("007");
    expect(result.getWorksheet("Data")!.getCell("C2").value).toBe(7);
    expect(result.getWorksheet("Data")!.getCell("D2").formula).toContain(
      "ROUNDUP",
    );
    expect(result.getWorksheet("Data")!.getCell("D2").result).toBeUndefined();
    expect(result.getWorksheet("Data")!.getCell("D2").numFmt).toBe("0.00");
    expect(result.getWorksheet("Lookup")!.getCell("A1").formula).toBe(
      "Data!$D$2",
    );
    expect(await fs.readFile(file)).toEqual(before);
    await expect(exportOriginal(s, t.id, file)).rejects.toThrow(/защищён/);
    expect(() =>
      editColumn(s, t.id, { operation: "fill", column: "Order", value: 0 }),
    ).toThrow(/формулу/);
  });
  it("supports 260 arbitrary columns and stable undo, type preservation and hidden export", async () => {
    const dir = await root(),
      file = path.join(dir, "wide.xlsx"),
      out = path.join(dir, "tables.xlsx");
    await workbook(file, [
      Array.from({ length: 260 }, (_, i) => "Column " + i),
      Array.from({ length: 260 }, (_, i) => i),
    ]);
    const s = await openTradeFiles([file]),
      id = s.tables[0].id;
    expect(s.tables[0].headers).toHaveLength(260);
    editColumn(s, id, {
      operation: "copy",
      column: "Column 259",
      name: "copy",
    });
    expect(s.tables[0].rows[0].at(-1)).toBe(259);
    editColumn(s, id, { operation: "move", column: "copy", position: 0 });
    expect(s.tables[0].headers[0]).toBe("copy");
    undoTrade(s);
    expect(s.tables[0].headers.at(-1)).toBe("copy");
    editColumn(s, id, { operation: "hide", column: "Column 0" });
    await exportTables(s, out);
    const result = new ExcelJS.Workbook();
    await result.xlsx.readFile(out);
    expect(result.worksheets[0].getColumn(1).hidden).toBe(true);
    expect(result.worksheets[0].getCell("A2").value).toBe(0);
    expect(tradeView(s).tables[0].columns[0].hidden).toBe(true);
  });
  it("normalizes section headers without counting store totals as products", async () => {
    const dir = await root(),
      file = path.join(dir, "sections.xlsx"),
      b = new ExcelJS.Workbook(),
      w = b.addWorksheet("Report");
    w.addRows([
      ["Місце зберігання", null, "Конец"],
      ["Номенклатура.Артикул", "Номенклатура.Найменування", "Кількість"],
      ["Branch A", null, 999],
      [" 007 ", " Product ", 2],
      ["Branch B", null, 888],
      ["007", "Product", 0],
    ]);
    w.mergeCells("A1:B1");
    w.mergeCells("A3:B3");
    w.mergeCells("A5:B5");
    await b.xlsx.writeFile(file);
    const s = await openTradeFiles([file]);
    expect(s.tables[0].rows).toEqual([
      ["007", "Product", 2, "Branch A"],
      ["007", "Product", 0, "Branch B"],
    ]);
    expect(s.tables[0].headers).toEqual([
      "Номенклатура.Артикул",
      "Номенклатура.Найменування",
      "Конец",
      "Магазин",
    ]);
  });
  it("applies only current confirmed plans, logs, prevents replay and supports undo", async () => {
    const dir = await root(),
      file = path.join(dir, "stock.xlsx");
    await workbook(file, [headers, ...stock().rows]);
    const svc = new Service(path.join(dir, "data"));
    services.push(svc);
    const view = (await svc.execute("tradeOpen", {}, undefined, undefined, [
      file,
    ])) as TradeView;
    const p = {
      session: view.session,
      tables: [view.tables[0].id],
      recipe: recipe(),
    };
    const plan = (await svc.execute("tradePlan", p)) as TradePlan;
    await expect(
      svc.execute("tradeApply", {
        session: view.session,
        plan: plan.id,
        confirm: false,
      }),
    ).rejects.toThrow();
    const applied = (await svc.execute("tradeApply", {
      session: view.session,
      plan: plan.id,
      confirm: true,
    })) as TradeView;
    expect(applied.tables[0].sample[0][2]).toBe(4);
    await expect(
      svc.execute("tradeApply", {
        session: view.session,
        plan: plan.id,
        confirm: true,
      }),
    ).rejects.toThrow(/уже применён/);
    const undone = (await svc.execute("tradeUndo", {
      session: view.session,
    })) as TradeView;
    expect(undone.tables[0].sample[0][2]).toBe(12);
    expect(
      svc.db.one<{ n: number }>(
        "SELECT count(*) n FROM audit WHERE action='trade.apply'",
      )!.n,
    ).toBe(1);
    const next = (await svc.execute("tradePlan", p)) as TradePlan;
    await svc.execute("tradeColumn", {
      session: view.session,
      table: view.tables[0].id,
      operation: "hide",
      column: "Promo",
    });
    await expect(
      svc.execute("tradeApply", {
        session: view.session,
        plan: next.id,
        confirm: true,
      }),
    ).rejects.toThrow(/устарел/);
  });
  it("templates survive a service restart and imported recipes are validated", async () => {
    const dir = await root(),
      s = new Service(path.join(dir, "data"));
    services.push(s);
    await s.execute("tradeTemplateSave", { name: "Restock", recipe: recipe() });
    const dest = path.join(dir, "recipe.json");
    await s.execute("tradeTemplateExport", { recipe: recipe() }, dest);
    const another = new Service(path.join(dir, "data"));
    services.push(another);
    expect(await another.execute("tradeTemplates", {})).toEqual([
      { name: "Restock", recipe: recipe() },
    ]);
    expect(await another.execute("tradeTemplateImport", {}, dest)).toEqual(
      recipe(),
    );
    await fs.writeFile(dest, '{"version":9000}');
    await expect(
      another.execute("tradeTemplateImport", {}, dest),
    ).rejects.toThrow();
  });
  it("allows safe computed columns but fails atomically on expression errors", async () => {
    const dir = await root(),
      file = path.join(dir, "simple.xlsx");
    await workbook(file, [
      ["Stock", "Price"],
      [3, 12],
      [4, 10],
    ]);
    const s = await openTradeFiles([file]),
      id = s.tables[0].id;
    editColumn(s, id, {
      operation: "calculate",
      name: "Value",
      expression: "[Stock] * [Price]",
    });
    expect(s.tables[0].rows.map((r) => r[2])).toEqual([36, 40]);
    const revision = s.revision;
    expect(() =>
      editColumn(s, id, {
        operation: "calculate",
        name: "Invalid",
        expression: "process.exit()",
      }),
    ).toThrow();
    expect(s.revision).toBe(revision);
  });
});
