import type { Handlers } from "./types.js";
import type { Service } from "../service.js";
import type { CleanReport } from "../../shared/clean.js";
import type { ExcelSheet, Preview } from "../../shared/contracts.js";
import { applyClean } from "../table/clean.js";
import { runChecks } from "../table/validate.js";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { utils, write } from "xlsx";
import { nativeRows, rememberCellValues, carryCellValues, sheetFromRows } from "../table/cell-values.js";
import { removeStaleSiblingTemps } from "../table/stale-temps.js";
import { replaceFile } from "../atomic-file.js";

// Инструменты данных открытой таблицы: очистка с предпросмотром, проверки, удаление строк, undo/redo.
// Рабочая копия живёт в памяти; исходный файл не изменяется.
type Snapshot = Pick<ExcelSheet, "headers" | "rows" | "rowNumbers">;
type History = { undo: Snapshot[]; redo: Snapshot[] };
const histories = new WeakMap<object, Map<string, History>>();
const MAX_HISTORY = 20;
const PREVIEW_ROWS = 20;

function entryOf(svc: Service, token: string) {
  const entry = svc.excel.files.get(token);
  if (!entry) throw new Error("Выберите файл повторно");
  return entry;
}
function sheetOf(svc: Service, token: string, name: string) {
  const entry = entryOf(svc, token);
  const sheet = entry.sheets.find((s) => s.name === name);
  if (!sheet) throw new Error("Выберите файл и лист повторно");
  return { entry, sheet };
}
function historyOf(entry: object, sheet: string): History {
  let all = histories.get(entry);
  if (!all) histories.set(entry, (all = new Map()));
  let h = all.get(sheet);
  if (!h) all.set(sheet, (h = { undo: [], redo: [] }));
  return h;
}
const snapshot = (s: ExcelSheet): Snapshot => ({
  headers: s.headers,
  rows: s.rows,
  rowNumbers: s.rowNumbers,
});
function restore(sheet: ExcelSheet, s: Snapshot) {
  sheet.headers = s.headers;
  sheet.rows = s.rows;
  sheet.rowNumbers = s.rowNumbers;
}
function commit(
  svc: Service,
  token: string,
  entry: ReturnType<typeof entryOf>,
): Preview {
  // Идентичность содержимого изменилась: повторный импорт не будет принят за прежний.
  svc.excel.updateWorkingIdentity(entry);
  return svc.excel.preview(token);
}
export type CleanResponse = {
  applied: boolean;
  reports: CleanReport[];
  rowsBefore: number;
  rowsAfter: number;
  headers: string[];
  /** Первые строки результата для предпросмотра. */
  sample: string[][];
  preview?: Preview;
  canUndo: boolean;
  canRedo: boolean;
};

export const tableHandlers: Handlers = {
  excelEditRange: (svc, input) => {
    const { entry, sheet } = sheetOf(svc, input.token, input.sheet);
    if (input.row + input.values.length > sheet.rows.length || input.column + input.values[0].length > sheet.headers.length)
      throw new Error("Диапазон вне таблицы");
    const history = historyOf(entry, input.sheet);
    history.undo.push(snapshot(sheet));
    if (history.undo.length > MAX_HISTORY) history.undo.shift();
    history.redo = [];
    const before = sheet.rows;
    const rows = before.slice();
    input.values.forEach((values, r) => {
      const copy = rows[input.row + r].slice();
      values.forEach((v, c) => copy[input.column + c] = v);
      rows[input.row + r] = copy;
    });
    const numbers = sheet.rowNumbers ?? before.map((_, i) => i + 2);
    sheet.rows = carryCellValues({ rows: before, numbers }, { rows, numbers }, sheet.headers.map((_, i) => i));
    return commit(svc, input.token, entry);
  },
  excelSheet: (svc, input) => {
    const { entry, sheet } = sheetOf(svc, input.token, input.sheet);
    const index = entry.sheets.indexOf(sheet);
    if (input.operation === "move") {
      if (input.position === undefined || input.position >= entry.sheets.length) throw new Error("Позиция листа вне книги");
      entry.sheets.splice(index, 1);
      entry.sheets.splice(input.position, 0, sheet);
    } else {
      const name = input.name;
      if (!name || /[\\/:?*\[\]]/.test(name) || name.startsWith("'") || name.endsWith("'") ||
          entry.sheets.some(s => s !== (input.operation === "rename" ? sheet : null) && s.name.toLowerCase() === name.toLowerCase()))
        throw new Error("Укажите уникальное допустимое имя листа (до 31 символа)");
      if (input.operation === "rename") {
        const history = histories.get(entry)?.get(sheet.name);
        histories.get(entry)?.delete(sheet.name);
        sheet.name = name;
        if (history) histories.get(entry)?.set(name, history);
      } else {
        if (entry.sheets.length >= 100) throw new Error("Лимит: 100 листов");
        const copy = { ...sheet, name, headers: sheet.headers.slice(), rows: sheet.rows.map(r => r.slice()), rowNumbers: sheet.rowNumbers?.slice() };
        rememberCellValues(copy, new Map(nativeRows(sheet).map((r, i) => [copy.rowNumbers?.[i] ?? i + 2, r])));
        entry.sheets.splice(index + 1, 0, copy);
      }
    }
    return commit(svc, input.token, entry);
  },
  excelExportBook: async (svc, input, ctx) => {
    if (!ctx.file) return null;
    const entry = entryOf(svc, input.token);
    await svc.excel.assertWritable(ctx.file);
    const extension = path.extname(ctx.file).toLowerCase();
    if (extension !== ".xlsx" && extension !== ".ods") throw new Error("Для всей книги выберите XLSX или ODS");
    const book = utils.book_new();
    for (const sheet of entry.sheets) utils.book_append_sheet(book, sheetFromRows(sheet.headers, nativeRows(sheet)), sheet.name);
    // Старые «…<uuid>.tmp» от прерванной записи этого же файла (src/core/table/stale-temps.ts).
    await removeStaleSiblingTemps(ctx.file);
    const temp = `${ctx.file}.${randomUUID()}.tmp`;
    try { await fs.writeFile(temp, write(book, { type: "buffer", bookType: extension === ".ods" ? "ods" : "xlsx" })); await replaceFile(temp, ctx.file); }
    finally { await fs.rm(temp, { force: true }); }
    return { sheets: entry.sheets.length };
  },
  excelReopen: async (svc, input) => {
    const entry = svc.excel.files.get(input.token);
    if (!entry) throw new Error("Выберите файл повторно");
    const preview = await svc.excel.open(entry.source, input.token, {
      encoding: input.encoding,
      delimiter: input.delimiter,
    });
    svc.excel.files.delete(input.token);
    return preview;
  },
  // Путь уже проверен в main; без него (прямой вызов) действие ничего не делает.
  excelOpenPath: (svc, _input, ctx) =>
    ctx.file ? svc.excel.open(ctx.file) : null,
  excelClean: (svc, input): CleanResponse => {
    const { entry, sheet } = sheetOf(svc, input.token, input.sheet);
    const result = applyClean(
      {
        headers: sheet.headers,
        rows: sheet.rows,
        rowNumbers: sheet.rowNumbers,
      },
      input.ops,
    );
    const history = historyOf(entry, input.sheet);
    const response: CleanResponse = {
      applied: input.apply,
      reports: result.reports,
      rowsBefore: sheet.rows.length,
      rowsAfter: result.table.rows.length,
      headers: result.table.headers,
      sample: result.table.rows.slice(0, PREVIEW_ROWS),
      canUndo: history.undo.length > 0,
      canRedo: history.redo.length > 0,
    };
    if (!input.apply) return response;
    history.undo.push(snapshot(sheet));
    if (history.undo.length > MAX_HISTORY) history.undo.shift();
    history.redo = [];
    sheet.headers = result.table.headers;
    sheet.rows = result.table.rows;
    sheet.rowNumbers = result.table.rowNumbers;
    svc.ledger.audit("excel.clean", input.token, {
      sheet: input.sheet,
      steps: result.reports.map((r) => ({
        op: r.op,
        changed: r.changed,
        removed: r.removed,
        added: r.added,
      })),
    });
    return {
      ...response,
      preview: commit(svc, input.token, entry),
      canUndo: true,
      canRedo: false,
    };
  },
  excelCheck: (svc, input) => {
    const { sheet } = sheetOf(svc, input.token, input.sheet);
    return runChecks(
      {
        headers: sheet.headers,
        rows: sheet.rows,
        rowNumbers: sheet.rowNumbers,
      },
      input.checks,
    );
  },
  excelDeleteRows: (svc, input): CleanResponse => {
    const { entry, sheet } = sheetOf(svc, input.token, input.sheet);
    const drop = new Set(input.rows);
    if ([...drop].some((i) => i >= sheet.rows.length))
      throw new Error("Строка вне таблицы");
    const history = historyOf(entry, input.sheet);
    history.undo.push(snapshot(sheet));
    if (history.undo.length > MAX_HISTORY) history.undo.shift();
    history.redo = [];
    const keep = sheet.rows.map((_, i) => !drop.has(i));
    const before = sheet.rows.length;
    sheet.rowNumbers = (
      sheet.rowNumbers ??
      sheet.rows.map((_, i) => i + (sheet.headerRow ?? 1) + 1)
    ).filter((_, i) => keep[i]);
    sheet.rows = sheet.rows.filter((_, i) => keep[i]);
    return {
      applied: true,
      reports: [],
      rowsBefore: before,
      rowsAfter: sheet.rows.length,
      headers: sheet.headers,
      sample: sheet.rows.slice(0, PREVIEW_ROWS),
      preview: commit(svc, input.token, entry),
      canUndo: true,
      canRedo: false,
    };
  },
  excelUndo: (svc, input) => {
    const { entry, sheet } = sheetOf(svc, input.token, input.sheet);
    const history = historyOf(entry, input.sheet);
    const previous = history.undo.pop();
    if (!previous) throw new Error("Нечего отменять");
    history.redo.push(snapshot(sheet));
    restore(sheet, previous);
    return {
      preview: commit(svc, input.token, entry),
      canUndo: history.undo.length > 0,
      canRedo: true,
    };
  },
  excelRedo: (svc, input) => {
    const { entry, sheet } = sheetOf(svc, input.token, input.sheet);
    const history = historyOf(entry, input.sheet);
    const next = history.redo.pop();
    if (!next) throw new Error("Нечего повторять");
    history.undo.push(snapshot(sheet));
    restore(sheet, next);
    return {
      preview: commit(svc, input.token, entry),
      canUndo: true,
      canRedo: history.redo.length > 0,
    };
  },
};
