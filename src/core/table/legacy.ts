import fs from "node:fs/promises";
import { createRequire } from "node:module";
import * as XLSX from "xlsx";
import type { ExcelSheet } from "../../shared/contracts.js";
import { LIMITS, buildSheet } from "./sheet.js";
import { inspectZip } from "./xlsx.js";
import type { WorkbookHooks } from "./xlsx-stream.js";
import { nativeDate, rememberCellValues, type NativeCell } from "./cell-values.js";

/** BIFF/XLSB are parsed with SheetJS; cached values only, macros are never executed. */
export async function readLegacy(
  file: string,
  cancelled: () => boolean,
  /** Как в потоковом чтении XLSX: что делать с ячейками-ошибками и объединёнными ячейками данных (по умолчанию — отказ). */
  tolerance: Pick<WorkbookHooks, "errorCells" | "mergedCells"> = {},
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
      range.s.r < 0 || range.s.c < 0 ||
      range.e.r > LIMITS.maxXlsxRows + 30 ||
      range.e.c >= LIMITS.maxXlsxColumns
    )
      throw new Error(
        "XLS/XLSB: лимит редактора — 50 000 строк и 100 столбцов",
      );
    // Merge metadata is independent of !ref, including in XLSB. Never expand a
    // merge into one Map entry per declared row: malformed endpoints can be huge.
    const merges = [...(sheet["!merges"] ?? [])];
    for (const merge of merges) {
      if (cancelled()) throw new Error("Операция отменена");
      const coordinates = [merge.s.r, merge.s.c, merge.e.r, merge.e.c];
      if (coordinates.some((n) => !Number.isSafeInteger(n) || n < 0) ||
          merge.s.r > merge.e.r || merge.s.c > merge.e.c ||
          merge.e.r > LIMITS.maxXlsxRows + 30 || merge.e.c >= LIMITS.maxXlsxColumns)
        throw new Error("XLS/XLSB: недопустимый диапазон объединённых ячеек (лимит 50 000 строк и 100 столбцов)");
    }
    merges.sort((a, b) => a.s.r - b.s.r);
    const matrix: string[][] = [];
    const values = new Map<number, NativeCell[]>();
    const problems = new Map<number, string>();
    for (let r = 0; r <= range.e.r; r++) {
      if (cancelled()) throw new Error("Операция отменена");
      const row: string[] = [];
      const typed: NativeCell[] = [];
      for (let c = 0; c <= range.e.c; c++) {
        const cell = sheet[XLSX.utils.encode_cell({ r, c })] as
          XLSX.CellObject | undefined;
        if (cell?.f && cell.v === undefined)
          problems.set(
            r,
            `Формула без сохранённого результата (ячейка ${XLSX.utils.encode_cell({ r, c })}): откройте файл в Excel и сохраните его`,
          );
        // В ячейке с ошибкой SheetJS держит числовой код, а текст («#N/A») — в w: показывается текст.
        const failure = cell?.t === "e" ? String(cell.w ?? "#ERROR") : "";
        if (failure && tolerance.errorCells !== "keep")
          problems.set(
            r,
            `Ошибка формулы Excel: ${failure} (ячейка ${XLSX.utils.encode_cell({ r, c })})`,
          );
        row.push(
          failure ||
            (cell?.v instanceof Date
              ? cell.v.toISOString()
              : cell?.v === undefined || cell.v === null
                ? ""
                : String(cell.v)),
        );
        typed.push(
          cell?.v instanceof Date
            ? nativeDate(cell.v, typeof cell.z === "string" ? cell.z : undefined)
            : !failure && (typeof cell?.v === "number" || typeof cell?.v === "boolean")
              ? cell.v
              : row[c],
        );
      }
      matrix.push(row);
      values.set(r + 1, typed);
    }
    let mergeIndex = 0;
    const result = buildSheet(name, matrix, [], (r) => {
      if (problems.has(r)) throw new Error(problems.get(r));
      while (mergeIndex < merges.length && merges[mergeIndex].e.r < r) mergeIndex++;
      if (
        tolerance.mergedCells !== "ignore" &&
        mergeIndex < merges.length &&
        merges[mergeIndex].s.r <= r
      )
        throw new Error("Объединённые ячейки данных требуют разделения в исходной книге");
    });
    rememberCellValues(result, values);
    return result;
  });
}
