import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { read } from "xlsx";
import JSZip from "jszip";
import {
  openTradeFiles,
  exportOriginal,
  editColumn,
  excludeTradeRows,
} from "../../src/core/trading/workbook.js";
import { inspectTradeData } from "../../src/core/trading/quality.js";
import { simulate, analyze } from "../../src/core/trading/planner.js";
import { suggestTradeMapping } from "../../src/shared/trade-mapping.js";
import { tradeRecipeSchema, type TradeMapping } from "../../src/shared/trading.js";

const names = [
  "sales-order-t1-20261014-051329-6516903e-d385-49a3-8f73-a0870aa611e0.xlsx",
  "1 ujl dct vfufpbyb.xlsx",
  "peremeshchenie-iz-nachala-20261001-124714.xlsx",
  "peremeshchenie-po-prodazham-20261001-095909.xlsx",
];
const root = await fs.mkdtemp(path.join(os.tmpdir(), "StoreFlow-real-inputs-"));
const digest = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const results: unknown[] = [];
try {
  for (const name of names) {
    const file = path.join(os.homedir(), "Downloads", name),
      before = digest(await fs.readFile(file));
    const start = performance.now(),
      s = await openTradeFiles([file]);
    const sheets = s.tables.map((t) => ({
      name: t.sheet,
      rows: t.rows.length,
      columns: t.headers,
      formulaCount: t.formulaCells.length,
      warnings: t.warnings,
    }));
    const output = path.join(root, name);
    await exportOriginal(s, s.tables[0].id, output);
    const sourceBook = read(await fs.readFile(file), {
        type: "buffer",
        cellFormula: true,
      }),
      outBook = read(await fs.readFile(output), {
        type: "buffer",
        cellFormula: true,
      });
    let formulas = 0,
      formulaMismatch = 0;
    for (const name of sourceBook.SheetNames)
      for (const [address, cell] of Object.entries(sourceBook.Sheets[name])) {
        if (!address.startsWith("!") && cell.f) {
          formulas++;
          if (outBook.Sheets[name]?.[address]?.f !== cell.f) formulaMismatch++;
        }
      }
    let analysis: unknown,
      plan: unknown,
      quality: unknown,
      editedExport: unknown,
      subsetValidation: unknown;
    if (formulas) {
      const t = s.tables[0],
        column = t.headers.indexOf("Конец");
      editColumn(s, t.id, {
        operation: "fill",
        column: t.headers[column],
        value: Number(t.rows[0][column]) + 1,
        filter: {
          type: "cond",
          field: t.headers[0],
          op: "eq",
          value: String(t.rows[0][0]),
          matchCase: true,
        },
      });
      const edited = path.join(root, "edited.xlsx");
      await exportOriginal(s, t.id, edited);
      const sourceZip = await JSZip.loadAsync(await fs.readFile(file)),
        editedZip = await JSZip.loadAsync(await fs.readFile(edited));
      const changedParts: string[] = [];
      for (const [name, entry] of Object.entries(sourceZip.files))
        if (!entry.dir) {
          if (
            !(await entry.async("nodebuffer")).equals(
              await editedZip.file(name)!.async("nodebuffer"),
            )
          )
            changedParts.push(name);
        }
      const b = read(await fs.readFile(edited), {
        type: "buffer",
        cellFormula: true,
        sheetStubs: true,
      });
      let kept = 0;
      for (const name of sourceBook.SheetNames)
        for (const [address, cell] of Object.entries(sourceBook.Sheets[name]))
          if (
            !address.startsWith("!") &&
            cell.f &&
            b.Sheets[name]?.[address]?.f === cell.f
          )
            kept++;
      editedExport = {
        formulasPreserved: kept,
        changedParts,
        expectedCellChanges: true,
      };
    }
    if (name === "1 ujl dct vfufpbyb.xlsx") {
      const t = s.tables[0],
        mapping = suggestTradeMapping(t.headers) as TradeMapping;
      const seen = new Map<string, number[]>(),
        negativeStock: number[] = [],
        negativeSales: number[] = [];
      const at = (field: keyof TradeMapping) =>
        t.headers.indexOf(mapping[field] ?? "");
      for (let i = 0; i < t.rows.length; i++) {
        const row = t.rows[i],
          key = JSON.stringify([row[at("sku")], row[at("store")]]);
        const rows = seen.get(key) ?? [];
        rows.push(t.rowNumbers[i]);
        seen.set(key, rows);
        if (Number(row[at("stock")]) < 0) negativeStock.push(t.rowNumbers[i]);
        if (Number(row[at("sales")]) < 0) negativeSales.push(t.rowNumbers[i]);
      }
      const duplicates = [...seen.entries()].filter(
        ([, rows]) => rows.length > 1,
      );
      quality = {
        stores: new Set(t.rows.map((r) => r[at("store")])).size,
        skus: new Set(t.rows.map((r) => r[at("sku")])).size,
        duplicateGroups: duplicates.length,
        duplicateRows: duplicates.reduce((n, [, rs]) => n + rs.length, 0),
        duplicateExamples: duplicates
          .slice(0, 5)
          .map(([key, rows]) => ({ key: JSON.parse(key), rows })),
        negativeStockRows: negativeStock.length,
        negativeSalesRows: negativeSales.length,
        negativeStockExamples: negativeStock.slice(0, 10),
      };
      try {
        const a = analyze([t], mapping, 365, 30, "zero");
        analysis = {
          records: a.records,
          stores: a.stores.length,
          products: a.products.length,
          model: a.model,
          warnings: a.warnings,
        };
      } catch (e) {
        analysis = { error: String(e) };
      }
      try {
        const r = tradeRecipeSchema.parse({
          version: 1,
          mapping,
          blankNumbers: "zero",
          rules: [
            {
              name: "Неликвиды",
              sourceFilter: {
                type: "group",
                op: "or",
                rules: [
                  { type: "cond", field: mapping.sales, op: "blank" },
                  { type: "cond", field: mapping.sales, op: "numberZero" },
                ],
              },
              targetFilter: {
                type: "cond",
                field: mapping.sales,
                op: "gt",
                value: "0",
              },
              useDemand: true,
              periodDays: 365,
              coverDays: 30,
              minimum: 1,
              mode: "sales",
            },
          ],
        });
        const p = simulate([t], r, 0).plan;
        plan = {
          lines: p.lines.length,
          quantity: p.quantity,
          before: p.before,
          after: p.after,
          conserved: p.before === p.after,
        };
      } catch (e) {
        plan = { error: String(e) };
      }
      // Deliberate test-only subset: exclude ALL conflicting rows, rather than choose
      // which duplicate or negative ledger position represents the real business.
      const issues = inspectTradeData([t], mapping, "zero");
      const refs = [
        ...new Map(
          issues.issues.map((i) => [
            i.table + ":" + i.row,
            { table: i.table, row: i.row },
          ]),
        ).values(),
      ];
      if (issues.truncated)
        throw new Error("Test subset requires all issue rows");
      excludeTradeRows(s, refs);
      const a = analyze(s.tables, mapping, 365, 30, "zero");
      const r = tradeRecipeSchema.parse({
        version: 1,
        mapping,
        blankNumbers: "zero",
        rules: [
          {
            name: "Контроль поднабора",
            sourceFilter: {
              type: "group",
              op: "or",
              rules: [
                { type: "cond", field: mapping.sales, op: "blank" },
                { type: "cond", field: mapping.sales, op: "numberZero" },
              ],
            },
            targetFilter: {
              type: "cond",
              field: mapping.sales,
              op: "gt",
              value: "0",
            },
            useDemand: true,
            periodDays: 365,
            coverDays: 30,
            minimum: 1,
            mode: "sales",
          },
        ],
      });
      const p = simulate(s.tables, r, s.revision).plan;
      subsetValidation = {
        scope:
          "test-only subset, not a recommendation for the complete annual report",
        excludedRows: refs.length,
        records: a.records,
        stores: a.stores.length,
        products: a.products.length,
        analysisWarnings: a.warnings,
        plan: {
          lines: p.lines.length,
          quantity: p.quantity,
          before: p.before,
          after: p.after,
          conserved: p.before === p.after,
          warnings: p.warnings,
        },
      };
    }
    results.push({
      file: name,
      sha256: before,
      sourceUnchanged: before === digest(await fs.readFile(file)),
      copyByteIdentical: before === digest(await fs.readFile(output)),
      seconds: (performance.now() - start) / 1000,
      sheets,
      formulas,
      formulaMismatch,
      editedExport,
      quality,
      analysis,
      plan,
      subsetValidation,
    });
  }
  await fs.mkdir("excel-compatibility/20261017", { recursive: true });
  await fs.writeFile(
    "excel-compatibility/20261017/real-files.json",
    JSON.stringify(results, null, 2),
  );
  console.log(JSON.stringify(results, null, 2));
} finally {
  const resolved = await fs.realpath(root),
    tempRoot = await fs.realpath(os.tmpdir());
  if (
    !resolved.startsWith(tempRoot + path.sep) ||
    !path.basename(resolved).startsWith("StoreFlow-real-inputs-")
  )
    throw new Error("Unexpected cleanup path");
  await fs.rm(resolved, { recursive: true, force: true });
}

