import type { ExcelSheet } from "../../shared/contracts.js";
import { autoMapping } from "./aliases.js";
import { WORKING_TABLE_COLUMNS } from "../../shared/table-limits.js";

// Пределы обработки в памяти. Потоковый конвейер переноса CSV их не использует.
export const LIMITS = {
  maxRows: 250_000,
  maxColumns: WORKING_TABLE_COLUMNS,
  maxCell: 10_000,
  headerScanRows: 30,
  /** Рабочий редактор хранит строки в памяти и после потокового чтения XLSX. */
  maxXlsxRows: 50_000,
  maxXlsxColumns: 100,
  maxXlsxBytes: 30 * 1024 * 1024,
  maxTextBytes: 200 * 1024 * 1024,
  maxStructuredBytes: 100 * 1024 * 1024,
};

export type MatrixRowCheck = (rowIndex: number) => void;

const pad = (row: string[], width: number) =>
  row.length >= width
    ? row
    : [...row, ...Array.from({ length: width - row.length }, () => "")];

/** Находит строку заголовка в первых строках: сначала с SKU+названием, иначе первую «табличную». */
export function findHeaderRow(matrix: string[][], width: number): number {
  let fallback = 0;
  const scan = Math.min(matrix.length, LIMITS.headerScanRows);
  for (let i = 0; i < scan; i++) {
    const labels = pad(matrix[i], width).map((s) => s.trim());
    if (labels.filter(Boolean).length >= 2) {
      fallback ||= i + 1;
      const mapping = autoMapping(labels);
      if (mapping.sku && mapping.name) return i + 1;
    }
  }
  if (fallback) return fallback;
  // Таблица из одного столбца (например, список артикулов): заголовок — первая непустая строка.
  for (let i = 0; i < scan; i++)
    if (matrix[i].some((cell) => cell.trim())) return i + 1;
  return 0;
}

/** Делает заголовки уникальными: «Цена», «Цена (2)». Пустые → «Колонка N». */
export function uniqueHeaders(raw: string[], warnings: string[]): string[] {
  const seen = new Map<string, number>();
  const reserved = new Set(raw.map((cell, index) => cell.trim() || `Колонка ${index + 1}`));
  const used = new Set<string>();
  return raw.map((cell, index) => {
    const base = cell.trim() || `Колонка ${index + 1}`;
    let count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    if (!used.has(base)) {
      used.add(base);
      return base;
    }
    while (reserved.has(`${base} (${count})`) || used.has(`${base} (${count})`)) count++;
    seen.set(base, count);
    const renamed = `${base} (${count})`;
    used.add(renamed);
    warnings.push(
      `Повторяющийся заголовок «${base}» переименован в «${renamed}»`,
    );
    return renamed;
  });
}

/**
 * Строит лист из матрицы строк (индекс строки + 1 = номер строки в источнике).
 * checkDataRow вызывается для строк данных и может бросить ошибку (например, для объединённых ячеек).
 */
export function buildSheet(
  name: string,
  matrix: string[][],
  warnings: string[] = [],
  checkDataRow?: MatrixRowCheck,
): ExcelSheet {
  let width = 0;
  for (const row of matrix) if (row.length > width) width = row.length;
  if (width > LIMITS.maxColumns)
    throw new Error(`Лимит: ${LIMITS.maxColumns} столбцов`);
  const headerRow = findHeaderRow(matrix, width);
  if (!headerRow) return { name, headers: [], rows: [] };
  const headers = uniqueHeaders(pad(matrix[headerRow - 1], width), warnings);
  const rows: string[][] = [];
  const rowNumbers: number[] = [];
  for (let i = headerRow; i < matrix.length; i++) {
    checkDataRow?.(i);
    const cells = pad(matrix[i], width);
    let blank = true;
    for (const cell of cells) {
      if (cell.length > LIMITS.maxCell)
        throw new Error("Слишком длинное значение ячейки");
      if (blank && cell.trim()) blank = false;
    }
    if (!blank) {
      rows.push(cells.length === width ? cells : cells.slice(0, width));
      rowNumbers.push(i + 1);
      if (rows.length > LIMITS.maxRows)
        throw new Error(`Лимит: ${LIMITS.maxRows} строк данных`);
    }
  }
  return { name, headers, rows, headerRow, rowNumbers };
}
