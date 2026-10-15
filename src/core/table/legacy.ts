import fs from "node:fs/promises";
import { createRequire } from "node:module";
import * as XLSX from "xlsx";
import type { ExcelSheet } from "../../shared/contracts.js";
import { LIMITS, buildSheet } from "./sheet.js";
import { inspectZip } from "./xlsx.js";

/** BIFF/XLSB are parsed with SheetJS; cached values only, macros are never executed. */
export async function readLegacy(
  file: string,
  cancelled: () => boolean,
): Promise<ExcelSheet[]> {
  // SheetJS ESM does not auto-load the legacy BIFF codepage tables (unlike its CJS build).
  XLSX.set_cptable(createRequire(import.meta.url)("xlsx/dist/cpexcel.js"));
  const stat = await fs.stat(file);
  if (stat.size > LIMITS.maxXlsxBytes)
    throw new Error(
      "XLS/XLSB: максимальный размер — 30 МБ; сохраните большую книгу как XLSX для потокового переноса",
    );
  const data = await fs.readFile(file);
  const zip = data[0] === 0x50 && data[1] === 0x4b;
  const ole = data
    .subarray(0, 8)
    .equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  if (!zip && !ole)
    throw new Error("Повреждённая книга XLS/XLSB: неверная сигнатура");
  if (zip) await inspectZip(data);
  let book: XLSX.WorkBook;
  try {
    book = XLSX.read(data, {
      type: "buffer",
      cellDates: true,
      cellFormula: true,
      cellNF: true,
      sheetRows: LIMITS.maxXlsxRows + 32,
      WTF: false,
    });
  } catch {
    throw new Error(
      "Не удалось прочитать XLS/XLSB: файл повреждён или зашифрован",
    );
  }
  if (cancelled()) throw new Error("Операция отменена");
  return book.SheetNames.map((name) => {
    const sheet = book.Sheets[name];
    if (!sheet) throw new Error("Повреждённая книга XLS/XLSB: лист «" + name + "» не читается");
    const range = XLSX.utils.decode_range(
      sheet["!fullref"] ?? sheet["!ref"] ?? "A1",
    );
    if (
      range.e.r > LIMITS.maxXlsxRows + 30 ||
      range.e.c >= LIMITS.maxXlsxColumns
    )
      throw new Error(
        "XLS/XLSB: лимит редактора — 50 000 строк и 100 столбцов",
      );
    const matrix: string[][] = [];
    const problems = new Map<number, string>();
    for (let r = 0; r <= range.e.r; r++) {
      const row: string[] = [];
      for (let c = 0; c <= range.e.c; c++) {
        const cell = sheet[XLSX.utils.encode_cell({ r, c })] as
          XLSX.CellObject | undefined;
        if (cell?.f && cell.v === undefined)
          problems.set(r, "Формула без сохранённого результата");
        if (cell?.t === "e")
          problems.set(r, "Ошибка формулы Excel: " + (cell.w ?? cell.v));
        row.push(
          cell?.v instanceof Date
            ? cell.v.toISOString()
            : cell?.v === undefined || cell.v === null
              ? ""
              : String(cell.v),
        );
      }
      matrix.push(row);
    }
    for (const merge of sheet["!merges"] ?? [])
      for (let r = merge.s.r; r <= merge.e.r; r++)
        problems.set(
          r,
          "Объединённые ячейки данных требуют разделения в исходной книге",
        );
    return buildSheet(name, matrix, [], (r) => {
      if (problems.has(r)) throw new Error(problems.get(r));
    });
  });
}
