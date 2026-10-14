import ExcelJS from "exceljs";
import yauzl from "yauzl";
import type { ExcelSheet } from "../../shared/contracts.js";
import { LIMITS, buildSheet } from "./sheet.js";

// Чтение XLSX/XLSM загрузчиком ExcelJS. Логика проверок безопасности и сообщения об ошибках
// перенесены из ExcelEngine.open без изменений. Макросы XLSM читаются как значения и при записи
// НЕ сохраняются (ExcelJS не переносит vbaProject.bin) — об этом предупреждает формат.
export type XlsxHooks = { cancelled: () => boolean };

/** Проверка архива: размер распаковки и число записей (защита от zip-бомб). */
export async function inspectZip(data: Buffer): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    yauzl.fromBuffer(data, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) {
        reject(new Error("Повреждённый XLSX"));
        return;
      }
      let expanded = 0;
      let count = 0;
      zip.on("error", reject);
      zip.on("entry", (entry: yauzl.Entry) => {
        expanded += entry.uncompressedSize;
        count++;
        if (expanded > 200 * 1024 * 1024 || count > 10000) {
          zip.close();
          reject(new Error("Превышен безопасный размер распакованной книги"));
        } else zip.readEntry();
      });
      zip.on("end", resolve);
      zip.readEntry();
    });
  });
}

export function assertWorkbookBytes(data: Buffer, size: number) {
  if (size > LIMITS.maxXlsxBytes)
    throw new Error("Максимальный размер книги — 30 МБ");
  if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b)
    throw new Error("Повреждённый XLSX");
}

export async function readXlsxSheets(
  data: Buffer,
  hooks: XlsxHooks,
): Promise<ExcelSheet[]> {
  await inspectZip(data);
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(
      data as unknown as Parameters<typeof book.xlsx.load>[0],
    );
  } catch {
    throw new Error("Не удалось прочитать XLSX: файл повреждён или зашифрован");
  }
  if (hooks.cancelled()) throw new Error("Операция отменена");
  const sheets: ExcelSheet[] = [];
  for (const ws of book.worksheets) {
    const rowCount = ws.rowCount;
    const columnCount = ws.columnCount;
    if (
      rowCount > LIMITS.maxXlsxRows + 30 ||
      columnCount > LIMITS.maxXlsxColumns
    )
      throw new Error("Лимит: 50 000 строк и 100 столбцов");
    // Матрица текстов всех строк; проблемные ячейки отмечаются и проверяются только в строках данных:
    // объединённая «шапка» над таблицей допустима, как и раньше.
    const matrix: string[][] = [];
    const problems = new Map<number, string>();
    for (let r = 1; r <= rowCount; r++) {
      const row = ws.getRow(r);
      const cells: string[] = [];
      for (let c = 1; c <= columnCount; c++) {
        const cell = row.getCell(c);
        if (cell.isMerged) {
          if (!problems.has(r - 1))
            problems.set(
              r - 1,
              "Объединённые ячейки данных требуют разделения в исходной книге",
            );
        } else if (
          cell.type === ExcelJS.ValueType.Formula &&
          cell.result === undefined &&
          !problems.has(r - 1)
        )
          problems.set(r - 1, "Формула без сохранённого результата");
        const v =
          cell.type === ExcelJS.ValueType.Formula ? cell.result : cell.value;
        cells.push(v instanceof Date ? v.toISOString() : cell.text);
      }
      matrix.push(cells);
    }
    sheets.push(
      buildSheet(ws.name, matrix, [], (index) => {
        const problem = problems.get(index);
        if (problem) throw new Error(problem);
      }),
    );
  }
  return sheets;
}
