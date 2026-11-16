import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { read, utils, write } from "xlsx";
import {
  openTradeFiles,
  editColumn,
  exportTables,
  exportOriginal,
  tradeView,
  undoTrade,
} from "../src/core/trading/workbook";
import { inspectTradeData } from "../src/core/trading/quality";
import { tradeRecipeSchema, type TradeTable } from "../src/shared/trading";
import { simulate } from "../src/core/trading/planner";
import { tradePredicate } from "../src/core/trading/rules";
import { Service } from "../src/core/service";
import { actions, type Preview } from "../src/shared/contracts";

const roots: string[] = [],
  services: Service[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) {
    service.workflow.dispose();
    service.db.close();
  }
  for (const root of roots.splice(0)) {
    const resolved = await fs.realpath(root),
      temp = await fs.realpath(os.tmpdir());
    if (
      !resolved.startsWith(temp + path.sep) ||
      !path.basename(resolved).startsWith("sf-audit-regression-")
    )
      throw new Error("Unexpected cleanup path");
    await fs.rm(resolved, { recursive: true, force: true });
  }
});
async function root() {
  const r = await fs.mkdtemp(path.join(os.tmpdir(), "sf-audit-regression-"));
  roots.push(r);
  return r;
}
async function fixture(rows: ExcelJS.CellValue[][], grouped = false) {
  const dir = await root(),
    source = path.join(dir, "source.xlsx");
  const book = new ExcelJS.Workbook(),
    ws = book.addWorksheet("Data");
  ws.addRows(rows);
  if (grouped) {
    ws.mergeCells("A1:B1");
    for (const r of [3, 6]) if (r <= rows.length) ws.mergeCells(`A${r}:B${r}`);
  }
  await book.xlsx.writeFile(source);
  const session = await openTradeFiles([source]);
  return { dir, source, session, id: session.tables[0].id };
}
const groupedRows = (): ExcelJS.CellValue[][] => [
  ["Stores", null, "Stock", "Price"],
  ["SKU", "Name", "Quantity", "Price"],
  ["A", null, 0.3, 2],
  ["007", "Tea", 0.1, 1],
  ["008", "Tea", 0.2, 1],
  ["B", null, 0, 2],
  ["007", "Tea", 0, 1],
  ["008", "Tea", 0, 1],
];

describe("EX01 native date/time provenance", () => {
  for (const format of ["xlsx", "xls", "xlsb"] as const)
    for (const date1904 of [false, true])
      for (const time of [false, true]) {
        it(`${format}, ${date1904 ? 1904 : 1900} date system, ${time ? "timestamp" : "date only"}`, async () => {
          const dir = await root(),
            source = path.join(dir, `dates.${format}`),
            out = path.join(dir, "out.xlsx");
          const serial =
            46312 -
            (date1904 ? 1462 : 0) +
            (time ? (15 * 3600 + 30 * 60 + 45) / 86400 : 0);
          const ws = utils.aoa_to_sheet([
            ["SKU", "Timestamp", "Literal"],
            ["007", serial, "2026-10-17T15:30:45.000Z"],
          ]);
          ws.B2.z = time ? "yyyy-mm-dd hh:mm:ss" : "yyyy-mm-dd";
          const book = utils.book_new();
          utils.book_append_sheet(book, ws, "Data");
          book.Workbook = { WBProps: { date1904 } };
          await fs.writeFile(
            source,
            write(book, { type: "buffer", bookType: format }),
          );
          const s = await openTradeFiles([source]);
          expect(s.tables[0].rows[0][1]).toBe(
            time ? "2026-10-17T15:30:45.000Z" : "2026-10-17",
          );
          await exportTables(s, out);
          const result = read(await fs.readFile(out), {
            type: "buffer",
            cellDates: true,
          });
          const sheet = result.Sheets[result.SheetNames[0]];
          expect(sheet.B2.v).toBeInstanceOf(Date);
          expect((sheet.B2.v as Date).toISOString()).toBe(
            time ? "2026-10-17T15:30:45.000Z" : "2026-10-17T00:00:00.000Z",
          );
          expect(sheet.C2.t).toBe("s");
        });
      }
  it("carries date identity through copy, rename, move, delete, undo and a stock edit", async () => {
    const {
      session: s,
      id,
      dir,
    } = await fixture([
      ["SKU", "Timestamp", "Stock"],
      ["007", new Date("2026-10-17T15:30:45Z"), 3],
    ]);
    editColumn(s, id, {
      operation: "copy",
      column: "Timestamp",
      name: "Copied",
    });
    editColumn(s, id, {
      operation: "rename",
      column: "Copied",
      name: "Date copy",
    });
    editColumn(s, id, { operation: "move", column: "Date copy", position: 1 });
    editColumn(s, id, { operation: "delete", column: "Timestamp" });
    editColumn(s, id, { operation: "fill", column: "Stock", value: 5 });
    const out = path.join(dir, "dates.xlsx");
    await exportTables(s, out);
    const b = new ExcelJS.Workbook();
    await b.xlsx.readFile(out);
    expect(b.worksheets[0].getCell("B2").value).toEqual(
      new Date("2026-10-17T15:30:45Z"),
    );
    undoTrade(s);
    undoTrade(s);
    expect(s.tables[0].headers).toContain("Timestamp");
    await exportTables(s, out);
    await b.xlsx.readFile(out);
    expect(b.worksheets[0].getCell("C2").value).toEqual(
      new Date("2026-10-17T15:30:45Z"),
    );
  });
});

describe("EX02 / EX03 grouped reports", () => {
  it("keeps incomplete and numeric-only rows with physical addresses for diagnostics", async () => {
    const { session: s } = await fixture(
      [
        ["Stores", null, "Stock"],
        ["SKU", "Name", "Quantity"],
        ["A", null, 15],
        ["007", null, 5],
        [null, "Missing SKU", 7],
        [null, null, 3],
      ],
      true,
    );
    expect(s.tables[0].rowNumbers).toEqual([4, 5, 6]);
    const q = inspectTradeData(
      s.tables,
      { sku: "SKU", store: "Магазин", stock: "Stock" },
      "reject",
    );
    expect(q.records).toBe(3);
    expect(q.counts.missing).toBe(2);
  });
  it("updates verified fractional static stock totals without summing price", async () => {
    const { session: s, id, dir, source } = await fixture(groupedRows(), true);
    const before = await fs.readFile(source);
    editColumn(s, id, { operation: "fill", column: "Stock", value: 0.2 });
    const out = path.join(dir, "totals.xlsx");
    await exportOriginal(s, id, out);
    const b = new ExcelJS.Workbook();
    await b.xlsx.readFile(out);
    const w = b.worksheets[0];
    expect(w.getCell("C3").value).toBe(0.4);
    expect(w.getCell("C6").value).toBe(0.4);
    expect(w.getCell("D3").value).toBe(2);
    expect(w.getCell("D6").value).toBe(2);
    expect(await fs.readFile(source)).toEqual(before);
    undoTrade(s);
    await exportOriginal(s, id, out);
    expect(await fs.readFile(out)).toEqual(before);
  });
  it("keeps formula totals as formulas", async () => {
    const rows = groupedRows();
    rows[2][2] = { formula: "SUM(C4:C5)", result: 0.3 };
    rows[5][2] = { formula: "SUM(C7:C8)", result: 0 };
    const { session: s, id, dir } = await fixture(rows, true);
    editColumn(s, id, { operation: "fill", column: "Stock", value: 0.2 });
    const out = path.join(dir, "formula-totals.xlsx");
    await exportOriginal(s, id, out);
    const b = new ExcelJS.Workbook();
    await b.xlsx.readFile(out);
    expect(b.worksheets[0].getCell("C3").value).toMatchObject({
      formula: "SUM(C4:C5)",
    });
  });
  it.each(["mismatch", "price"])(
    "refuses ambiguous %s totals before creating an output",
    async (kind) => {
      const rows = groupedRows();
      if (kind === "mismatch") rows[2][2] = 15;
      const { session: s, id, dir } = await fixture(rows, true);
      editColumn(s, id, {
        operation: "fill",
        column: kind === "price" ? "Price" : "Stock",
        value: 4,
      });
      const out = path.join(dir, "blocked.xlsx");
      await expect(exportOriginal(s, id, out)).rejects.toThrow(
        "статический итог",
      );
      await expect(fs.stat(out)).rejects.toThrow();
    },
  );
});

it("EX06 hidden rename / undo / deleted-name reuse and export", async () => {
  const {
    session: s,
    id,
    dir,
  } = await fixture([
    ["SKU", "Stock"],
    ["007", 3],
  ]);
  editColumn(s, id, { operation: "hide", column: "Stock" });
  editColumn(s, id, { operation: "rename", column: "Stock", name: "Qty" });
  expect(tradeView(s).tables[0].columns[1].hidden).toBe(true);
  const out = path.join(dir, "hidden.xlsx");
  await exportTables(s, out);
  const b = new ExcelJS.Workbook();
  await b.xlsx.readFile(out);
  expect(b.worksheets[0].getColumn(2).hidden).toBe(true);
  undoTrade(s);
  expect(tradeView(s).tables[0].columns[1]).toMatchObject({
    name: "Stock",
    hidden: true,
  });
  editColumn(s, id, { operation: "delete", column: "Stock" });
  editColumn(s, id, { operation: "add", name: "Stock", value: 0 });
  expect(tradeView(s).tables[0].columns[1].hidden).toBe(false);
});

describe("EX07 computed native values", () => {
  it.each([
    ["[Stock] * 0", 0, "number"],
    ["0.1 + 0.2", 0.3, "number"],
    ["1 / 10000000", 0.0000001, "number"],
    ['"0"', "0", "text"],
    ["FALSE", false, "boolean"],
  ] as const)(
    "preserves %s in filters and XLSX",
    async (expression, value, type) => {
      const {
        session: s,
        id,
        dir,
      } = await fixture([
        ["SKU", "Stock"],
        ["007", 3],
      ]);
      editColumn(s, id, {
        operation: "calculate",
        name: "Computed",
        expression,
      });
      const table = s.tables[0];
      expect(table.rows[0][2]).toBe(value);
      expect(tradeView(s).tables[0].columns[2].type).toBe(type);
      if (value === 0 || value === "0") {
        expect(
          tradePredicate(
            { type: "cond", field: "Computed", op: "numberZero" },
            table,
          )(0),
        ).toBe(value === 0);
        expect(
          tradePredicate(
            { type: "cond", field: "Computed", op: "textZero" },
            table,
          )(0),
        ).toBe(value === "0");
      }
      const out = path.join(dir, "computed.xlsx");
      await exportTables(s, out);
      const b = read(await fs.readFile(out), { type: "buffer" });
      expect(b.Sheets[b.SheetNames[0]].C2.v).toBe(value);
      undoTrade(s);
      expect(s.tables[0].headers).toEqual(["SKU", "Stock"]);
    },
  );
  it("rejects precision loss atomically", async () => {
    const { session: s, id } = await fixture([
      ["SKU", "Stock"],
      ["007", 3],
    ]);
    expect(() =>
      editColumn(s, id, {
        operation: "calculate",
        name: "Unsafe",
        expression: "9007199254740993",
      }),
    ).toThrow("точности");
    expect(s.revision).toBe(0);
    expect(s.tables[0].headers).toHaveLength(2);
  });
});

describe("EX08 diagnostic and planner agree about packs", () => {
  const table = (pack: string | number, store: string): TradeTable => ({
    id: store,
    file: `${store}.xlsx`,
    sheet: "Data",
    headers: ["SKU", "Store", "Stock", "Pack"],
    rows: [["007", store, store === "A" ? 10 : 0, pack]],
    rowNumbers: [2],
    formulaCells: [],
    warnings: [],
  });
  const mapping = { sku: "SKU", store: "Store", stock: "Stock", pack: "Pack" };
  it("reports both physical rows across files, before planning", () => {
    const tables = [table(1, "A"), table(2, "B")];
    const q = inspectTradeData(tables, mapping, "reject");
    expect(q.counts.invalid).toBe(2);
    expect(q.issues.map((i) => [i.file, i.row, i.field])).toEqual([
      ["A.xlsx", 2, "Pack"],
      ["B.xlsx", 2, "Pack"],
    ]);
    expect(() =>
      simulate(
        tables,
        tradeRecipeSchema.parse({
          version: 1,
          mapping,
          rules: [{ name: "Move" }],
        }),
        0,
      ),
    ).toThrow("Разная кратность");
  });
  it("normalizes equivalent decimal sizes", () => {
    expect(
      inspectTradeData([table("1,000", "A"), table(1, "B")], mapping, "reject")
        .issueCount,
    ).toBe(0);
  });
});

it("EX09 edits columns 100 / 101 / 120 / 200 through Service and saves real cells", async () => {
  const dir = await root(),
    source = path.join(dir, "wide.csv"),
    out = path.join(dir, "wide.xlsx");
  await fs.writeFile(
    source,
    Array.from({ length: 200 }, (_, i) => `Column${i + 1}`).join(";") +
      "\n" +
      Array.from({ length: 200 }, () => "1").join(";"),
  );
  const service = new Service(path.join(dir, "data"));
  services.push(service);
  const preview = (await service.execute("excelOpen", {}, source)) as Preview;
  for (const column of [99, 100, 119, 199])
    await service.execute("excelEdit", {
      token: preview.token,
      sheet: preview.sheets[0].name,
      row: 0,
      column,
      value: `Edited${column}`,
    });
  await service.execute("excelExportBook", { token: preview.token }, out);
  const book = read(await fs.readFile(out), { type: "buffer" }),
    ws = book.Sheets[book.SheetNames[0]];
  for (const c of [99, 100, 119, 199])
    expect(ws[utils.encode_cell({ r: 1, c })].v).toBe(`Edited${c}`);
  expect(
    actions.excelEdit.safeParse({
      token: preview.token,
      sheet: preview.sheets[0].name,
      row: 0,
      column: 200,
      value: "No",
    }).success,
  ).toBe(false);
});

it("L01 explains rectangular CSV empty-field semantics in the visible warnings", async () => {
  const dir = await root(),
    source = path.join(dir, "ragged.csv");
  await fs.writeFile(source, "SKU;Store;Stock\n007;A\n008;B;\n");
  const s = await openTradeFiles([source]);
  const t = s.tables[0];
  expect(t.warnings.join(" ")).toContain("отсутствующие поля");
  expect(
    t.rows.map((_, i) =>
      tradePredicate({ type: "cond", field: "Stock", op: "blank" }, t)(i),
    ),
  ).toEqual([true, true]);
  expect(
    t.rows.map((_, i) =>
      tradePredicate({ type: "cond", field: "Stock", op: "missing" }, t)(i),
    ),
  ).toEqual([false, false]);
});
