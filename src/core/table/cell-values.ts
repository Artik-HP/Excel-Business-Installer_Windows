import { utils } from "xlsx";
import type { ExcelSheet } from "../../shared/contracts.js";

/** Дата хранится как Date (время «как в книге», без пересчёта часовых поясов) и пишется в книгу датой, а не текстом. */
export type NativeCell = string | number | boolean | Date;
type SourceCell = { text: string; value: number | boolean | Date };
// Core-only provenance: preview and IPC continue to expose editable text.
const rowSources = new WeakMap<object, Map<number, SourceCell>>();
const dateFormats = new WeakMap<Date, string>();

/** Дата ячейки Excel вместе с её числовым форматом («dd.mm.yyyy»). */
export function nativeDate(date: Date, format?: string): Date {
  if (format && format.toLowerCase() !== "general") dateFormats.set(date, format);
  return date;
}
/** Формат даты для записи: исходный формат ячейки либо ISO без времени/с временем. */
export function dateFormatFor(date: Date): string {
  return (
    dateFormats.get(date) ??
    (date.getTime() % 86_400_000 === 0 ? "yyyy-mm-dd" : "yyyy-mm-dd hh:mm:ss")
  );
}
/**
 * Серийный номер даты Excel (система 1900) для времени «как в книге». Обратная операция к `excelDays` в
 * xlsx-stream.ts: Excel считает несуществующий 29.02.1900 (номер 60), поэтому даты до 01.03.1900 на день меньше.
 */
export const excelSerial = (date: Date) => {
  const serial = date.getTime() / 86_400_000 + 25569;
  return serial >= 2 && serial < 61 ? serial - 1 : serial;
};
/** Текст значения для сравнения и текстовых форматов: даты — в ISO, как их показывает редактор. */
export const cellText = (value: NativeCell | null | undefined): string =>
  value === null || value === undefined
    ? ""
    : value instanceof Date
      ? value.toISOString()
      : String(value);
/** Строка для текстовых форматов (CSV, JSON, XML…): даты становятся ISO-текстом, остальное без изменений. */
export const plainRow = <T extends NativeCell | null>(row: T[]): Exclude<T, Date>[] =>
  row.map((v) => (v instanceof Date ? v.toISOString() : v)) as Exclude<T, Date>[];
/** Лист SheetJS из строк с датами: даты пишутся серийным числом с форматом ячейки, без сдвига часовых поясов. */
export function sheetFromRows(headers: string[], rows: (NativeCell | null)[][]) {
  const dates: [number, number, string][] = [];
  const data = [headers, ...rows].map((row, r) =>
    row.map((value, c) => {
      if (!(value instanceof Date)) return value;
      dates.push([r, c, dateFormatFor(value)]);
      return excelSerial(value);
    }),
  );
  const sheet = utils.aoa_to_sheet(data);
  for (const [r, c, format] of dates) {
    const cell = sheet[utils.encode_cell({ r, c })];
    if (cell) cell.z = format;
  }
  return sheet;
}

export function rememberCellValues(sheet: ExcelSheet, values: Map<number, NativeCell[]>) {
  const rows = new Map<number, Map<string, SourceCell>>();
  for (const number of sheet.rowNumbers ?? []) {
    const cells = new Map<string, SourceCell>();
    values.get(number)?.forEach((value, column) => {
      if (typeof value !== "string" && sheet.headers[column] !== undefined)
        cells.set(sheet.headers[column], { text: cellText(value), value });
    });
    if (cells.size) rows.set(number, cells);
  }
  sheet.rows.forEach((row, index) => {
    const original = rows.get(sheet.rowNumbers?.[index] ?? index + 2);
    if (original) rowSources.set(row, new Map(sheet.headers.flatMap((name, column) => {
      const cell = original.get(name);
      return cell ? [[column, cell] as const] : [];
    })));
  });
}

export function writerRow(row: (NativeCell | null)[]): (NativeCell | null)[] {
  const cells = rowSources.get(row);
  return row.map((value, column) => {
    const original = cells?.get(column);
    return original?.text === value ? original.value : value;
  });
}

/** Preserve a native value only while both its source row and text still match. */
export function nativeRows(sheet: ExcelSheet): NativeCell[][] {
  return sheet.rows.map((row) => writerRow(row) as NativeCell[]);
}

type TypedWork = { rows: string[][]; numbers: number[] };
/** Carry provenance through a pure operation using source-row and column identity.
 * Metadata belongs to row objects so undo/redo restores it with the row snapshot.
 * Shared rows are copied before a type-only change, including preview operations.
 */
export function carryCellValues(
  before: TypedWork,
  after: TypedWork,
  columns: number[],
  textColumns: readonly number[] = [],
  numberColumns: readonly number[] = [],
): string[][] {
  if (!numberColumns.length && !before.rows.some((row) => rowSources.has(row))) return after.rows;
  const originals = new Map(before.numbers.map((n, i) => [n, before.rows[i]]));
  return after.rows.map((row, index) => {
    const original = originals.get(after.numbers[index]);
    const previous = original ? rowSources.get(original) : undefined;
    if (!previous && !numberColumns.length) return row;
    const cells = new Map<number, SourceCell>();
    columns.forEach((source, target) => {
      const cell = previous?.get(source);
      if (cell?.text === row[target]) cells.set(target, cell);
    });
    for (const column of textColumns) cells.delete(column);
    for (const column of numberColumns) {
      const text = row[column];
      const value = Number(text);
      // Preserve long decimal strings rather than silently losing precision.
      if (text !== "" && Number.isFinite(value) && String(value) === text &&
          (!Number.isInteger(value) || Number.isSafeInteger(value)))
        cells.set(column, { text, value });
    }
    if (!previous && !cells.size) return row;
    const copy = row === original ? row.slice() : row;
    if (cells.size) rowSources.set(copy, cells);
    else rowSources.delete(copy);
    return copy;
  });
}
