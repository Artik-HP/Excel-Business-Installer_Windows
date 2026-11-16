import ExcelJS from "exceljs";
import path from "node:path";
import { utils } from "xlsx";
import type { Handlers } from "./types.js";
import {
  buildFormulaPrompt,
  checkExcelFormula,
  excelProfiles,
  formulaProviders,
} from "../../shared/excel-compatibility.js";
import { dateFormatFor, nativeRows } from "../table/cell-values.js";
import {
  saveBook,
  openTradeFiles,
  exportFormulaCopy,
} from "../trading/workbook.js";

export const formulaHandlers: Handlers = {
  excelFormulaCopy: () => ({ mode: "main-clipboard" }),
  excelFormulaCheck: (_svc, input) =>
    checkExcelFormula(input.formula, input.version, input.syntax),
  excelFormulaPrompt: (_svc, input) => ({ prompt: buildFormulaPrompt(input) }),
  // Opening the browser is handled in main; the core exposes only the fixed destination.
  excelFormulaProviderOpen: (_svc, input) => ({
    url: formulaProviders[input.provider].url,
    mode: "browser",
  }),
  excelFormulaExport: async (svc, input, ctx) => {
    if (!ctx.file) return null;
    if (path.extname(ctx.file).toLowerCase() !== ".xlsx")
      throw new Error("Для формулы выберите XLSX / Choose XLSX for a formula");
    await svc.excel.assertWritable(ctx.file);
    const check = checkExcelFormula(input.formula, input.version, input.syntax);
    if (!check.compatible) throw new Error(check.issues.join("; "));
    const address = utils.decode_cell(input.cell.toUpperCase());
    if (address.r >= 100000 || address.c >= 200)
      throw new Error(
        "Лимит экспорта: 100 000 строк, 200 столбцов / Export limit: 100,000 rows, 200 columns",
      );
    const entry = input.token ? svc.excel.files.get(input.token) : undefined;
    if (input.token && !entry)
      throw new Error("Выберите файл повторно / Reopen the file");
    if (entry && !entry.sheets.some((s) => s.name === input.sheet))
      throw new Error("Выберите лист / Select a worksheet");
    if (entry?.format === "xlsx" && entry.hash === entry.sourceHash) {
      await svc.excel.assertSourceUnchanged(input.token!);
      const source = await openTradeFiles([entry.source]);
      await svc.excel.assertSourceUnchanged(input.token!);
      const table = source.tables.find((t) => t.sheet === input.sheet);
      if (!table)
        throw new Error(
          "Лист переименован в редакторе; откройте исходник повторно / Reopen the source after renaming sheets",
        );
      await exportFormulaCopy(
        source,
        table.id,
        ctx.file,
        input.cell.toUpperCase(),
        check.serialized,
        input.version,
      );
    } else {
      const book = new ExcelJS.Workbook();
      if (entry)
        for (const source of entry.sheets) {
          const worksheet = book.addWorksheet(source.name);
          const rows = nativeRows(source);
          worksheet.addRows([source.headers, ...rows]);
          // Даты остаются датами в исходном формате ячейки.
          rows.forEach((row, r) =>
            row.forEach((value, c) => {
              if (value instanceof Date)
                worksheet.getCell(r + 2, c + 1).numFmt = dateFormatFor(value);
            }),
          );
        }
      else book.addWorksheet("Sheet1");
      const sheet = book.getWorksheet(input.sheet ?? "Sheet1")!;
      // Only an explicit confirmed action creates a real Excel formula. Text imports remain text.
      sheet.getCell(input.cell.toUpperCase()).value = {
        formula: check.serialized,
      };
      book.calcProperties.fullCalcOnLoad = true;
      book.creator = "StoreFlow";
      book.subject = `Target: ${excelProfiles[input.version].label}. Formula not calculated by StoreFlow.`;
      await saveBook(ctx.file, book);
    }
    svc.ledger.audit("excel.formula.export", input.cell.toUpperCase(), {
      version: input.version,
      functions: check.functions.map((f) => f.name),
      scope: "export-copy",
    });
    return {
      version: input.version,
      cell: input.cell.toUpperCase(),
      formula: check.normalized,
      recalculationRequired: true,
    };
  },
};
