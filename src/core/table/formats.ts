import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { utils as sheetUtils, write as writeSheetBook } from "xlsx";
import type { ExcelSheet } from "../../shared/contracts.js";
import {
  type Encoding,
  type EncodingChoice,
  decodeAll,
  resolveEncoding,
} from "./encoding.js";
import {
  CsvWriter,
  type CsvReadOptions,
  readCsvRows,
  sniffCsv,
} from "./csv.js";
import { LIMITS, buildSheet, findHeaderRow, uniqueHeaders } from "./sheet.js";
import {
  dateFormatFor,
  plainRow,
  rememberCellValues,
  sheetFromRows,
  writerRow,
  type NativeCell,
} from "./cell-values.js";
import { readLegacy } from "./legacy.js";
import { friendlyReadError } from "./read-errors.js";
import { StreamingWorkbook, type WorkbookHooks } from "./xlsx-stream.js";
import { readJsonTables } from "./json.js";
import { readXmlMatrix, xmlFooter, xmlHeader, xmlName, xmlRow } from "./xml.js";
import { readHtmlTables, htmlFooter, htmlHeader, htmlRow } from "./html.js";
import { readOdsTables } from "./ods.js";
import { readSqlTables, sqlHeader, sqlRows } from "./sql.js";
import { removeStaleSiblingTemps } from "./stale-temps.js";
import { replaceFile } from "../atomic-file.js";
import { FileSink } from "./file-sink.js";

export type TableFormat =
  | "xlsx"
  | "xlsm"
  | "xls"
  | "xlsb"
  | "ods"
  | "csv"
  | "tsv"
  | "txt"
  | "json"
  | "xml"
  | "html"
  | "sql";
const byExtension: Record<string, TableFormat> = {
  ".xlsx": "xlsx",
  ".xlsm": "xlsm",
  ".xls": "xls",
  ".xlsb": "xlsb",
  ".ods": "ods",
  ".csv": "csv",
  ".tsv": "tsv",
  ".txt": "txt",
  ".json": "json",
  ".xml": "xml",
  ".html": "html",
  ".htm": "html",
  ".sql": "sql",
};
export const readExtensions = [...new Set(Object.values(byExtension))];
/** Форматы записи; ODS ограничен размером рабочего редактора. XLSM — только чтение. */
export const writeFormats: TableFormat[] = [
  "xlsx",
  "ods",
  "csv",
  "tsv",
  "txt",
  "json",
  "xml",
  "html",
  "sql",
];

export function detectFormat(file: string): TableFormat {
  const ext = path.extname(file).toLowerCase();
  const format = byExtension[ext];
  if (!format)
    throw new Error(
      `Неподдерживаемый формат файла: ${ext || "без расширения"}. Поддерживаются: XLSX, XLSM, XLS, XLSB, ODS, CSV, TSV, TXT, JSON, XML, HTML, SQL.`,
    );
  return format;
}

export type ReadOptions = CsvReadOptions & WorkbookHooks;
export type ReadResult = {
  format: TableFormat;
  sheets: ExcelSheet[];
  warnings: string[];
  encoding?: Encoding;
  delimiter?: string;
  bytes: number;
};

async function readText(
  file: string,
  choice: EncodingChoice | undefined,
  xml = false,
): Promise<{ text: string; encoding: Encoding }> {
  const data = await fsp.readFile(file);
  let detected = resolveEncoding(choice, data.subarray(0, 262144));
  if (xml && (!choice || choice === "auto") && !detected.bom) {
    // XML объявляет кодировку в декларации
    const head = data.subarray(0, 200).toString("latin1");
    const declared = head.match(/^<\?xml[^>]*encoding=["']([\w-]+)["']/i)?.[1];
    const map: Record<string, Encoding> = {
      "utf-8": "utf-8",
      "windows-1251": "windows-1251",
      cp1251: "windows-1251",
      "utf-16": "utf-16le",
      "koi8-u": "koi8-u",
    };
    const known = declared ? map[declared.toLowerCase()] : undefined;
    if (known) detected = { encoding: known, bom: false };
  }
  return {
    text: decodeAll(data, detected.encoding),
    encoding: detected.encoding,
  };
}
const baseName = (file: string) => path.basename(file, path.extname(file));

export async function readTableFile(
  file: string,
  options: ReadOptions = {},
): Promise<ReadResult> {
  try {
    return await readTableFileRaw(file, options);
  } catch (e) {
    throw friendlyReadError(e, file);
  }
}
async function readTableFileRaw(
  file: string,
  options: ReadOptions = {},
): Promise<ReadResult> {
  const format = detectFormat(file);
  const stat = await fsp.stat(file);
  const warnings: string[] = [];
  if (format === "xls" || format === "xlsb") {
    const sheets = await readLegacy(
      file,
      options.cancelled ?? (() => false),
      options,
    );
    warnings.push(
      "XLS/XLSB: читаются значения и сохранённые результаты формул. Макросы и оформление не переносятся; результат сохраняется как XLSX/CSV.",
    );
    return { format, sheets, warnings, bytes: stat.size };
  }
  if (format === "xlsx" || format === "xlsm") {
    const workbook = await StreamingWorkbook.open(file, options);
    const sheets: ExcelSheet[] = [];
    try {
      for (const info of workbook.sheets) {
        const matrix: string[][] = [];
        const values = new Map<number, NativeCell[]>();
        const problems = new Map<number, string>();
        for await (const row of workbook.rows(info.name)) {
          if (row.number > LIMITS.maxXlsxRows + LIMITS.headerScanRows)
            throw new Error(
              "Лимит редактора: 50 000 строк; откройте большой XLSX в конструкторе переноса (потоковый режим)",
            );
          while (matrix.length < row.number) matrix.push([]);
          matrix[row.number - 1] = row.cells;
          values.set(row.number, row.values);
          if (row.problem) problems.set(row.number - 1, row.problem);
        }
        const sheet = buildSheet(info.name, matrix, warnings, (index) => {
          if (problems.has(index)) throw new Error(problems.get(index));
        });
        workbook.checkMerges((sheet.headerRow ?? 1) + 1);
        rememberCellValues(sheet, values);
        sheets.push(sheet);
      }
    } finally {
      workbook.close();
    }
    if (format === "xlsm")
      warnings.push(
        "Файл XLSM: макросы не читаются и не сохраняются; результат записывается как XLSX.",
      );
    return { format, sheets, warnings, bytes: stat.size };
  }
  if (stat.size > LIMITS.maxTextBytes)
    throw new Error(
      "Файл больше 200 МБ: для таких объёмов используйте конструктор переноса (потоковая обработка CSV).",
    );
  if (format === "csv" || format === "tsv" || format === "txt") {
    const csvOptions: CsvReadOptions = {
      ...options,
      // пустые строки остаются в матрице: номера строк совпадают с тем, что показывает Excel
      skipEmptyRows: false,
      delimiter:
        options.delimiter && options.delimiter !== "auto"
          ? options.delimiter
          : format === "tsv"
            ? "\t"
            : "auto",
    };
    const info = await sniffCsv(file, csvOptions);
    const matrix: string[][] = [];
    for await (const row of readCsvRows(file, csvOptions, info)) {
      matrix.push(row);
      if (matrix.length > LIMITS.maxRows + LIMITS.headerScanRows + 1)
        throw new Error(
          `В таблице больше ${LIMITS.maxRows} строк: для таких объёмов используйте конструктор переноса (потоковая обработка CSV).`,
        );
      if (options.cancelled?.()) throw new Error("Операция отменена");
    }
    const sheet = buildSheet(baseName(file), matrix, warnings);
    if (matrix.slice(sheet.headerRow).some(row => row.length < sheet.headers.length))
      warnings.push("CSV/TSV/TXT: отсутствующие поля коротких строк дополнены пустыми ячейками. Условие «пустая ячейка» выбирает их вместе с явно пустыми полями; условие «отсутствует» не различает исходный синтаксис CSV.");
    return {
      format,
      sheets: [sheet],
      warnings,
      encoding: info.encoding,
      delimiter: info.delimiter,
      bytes: stat.size,
    };
  }
  if (format === "ods") {
    const data = await fsp.readFile(file);
    if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b)
      throw new Error("Повреждённый ODS");
    const tables = await readOdsTables(data, { cancelled: options.cancelled });
    return {
      format,
      sheets: tables.map((t) => buildSheet(t.name, t.matrix, warnings)),
      warnings,
      bytes: stat.size,
    };
  }
  const { text, encoding } = await readText(
    file,
    options.encoding,
    format === "xml",
  );
  if (format === "json")
    return {
      format,
      sheets: readJsonTables(text).map((t) =>
        buildSheet(t.name, t.matrix, warnings),
      ),
      warnings,
      encoding,
      bytes: stat.size,
    };
  if (format === "xml")
    return {
      format,
      sheets: [buildSheet(baseName(file), readXmlMatrix(text), warnings)],
      warnings,
      encoding,
      bytes: stat.size,
    };
  if (format === "html")
    return {
      format,
      sheets: readHtmlTables(text).map((t) =>
        buildSheet(t.name, t.matrix, warnings),
      ),
      warnings,
      encoding,
      bytes: stat.size,
    };
  const { tables, skipped } = readSqlTables(text);
  if (skipped)
    warnings.push(
      `Пропущено операторов SQL: ${skipped}. Скрипт не выполняется: читаются только данные INSERT.`,
    );
  return {
    format,
    sheets: tables.map((t) => buildSheet(t.name, t.matrix, warnings)),
    warnings,
    encoding,
    bytes: stat.size,
  };
}

// ---------- потоковое чтение для конвейера переноса ----------
export type StreamRow = { cells: string[]; number: number };
export type RowStream = {
  format: TableFormat;
  sheet: string;
  headers: string[];
  headerRow: number;
  rows: AsyncGenerator<StreamRow>;
  warnings: string[];
  encoding?: Encoding;
  delimiter?: string;
};
const isBlank = (cells: string[]) => cells.every((c) => !c.trim());
const padTo = (cells: string[], width: number) =>
  cells.length >= width
    ? cells.slice(0, width)
    : [...cells, ...Array.from({ length: width - cells.length }, () => "")];

/**
 * Открывает таблицу построчно. CSV/TSV/TXT читаются потоком (память — один блок файла), остальные
 * форматы — целиком в память (см. LIMITS). sheetName выбирает лист многолистовых форматов.
 */
export async function openRowStream(
  file: string,
  options: ReadOptions & { sheet?: string } = {},
): Promise<RowStream> {
  try {
    const stream = await openRowStreamRaw(file, options);
    return { ...stream, rows: guardRows(stream.rows, file) };
  } catch (e) {
    throw friendlyReadError(e, file);
  }
}
/** Ошибки чтения строк (повреждённый файл посреди потока) получают тот же понятный вид. */
async function* guardRows(
  rows: AsyncGenerator<StreamRow>,
  file: string,
): AsyncGenerator<StreamRow> {
  try {
    yield* rows;
  } catch (e) {
    throw friendlyReadError(e, file);
  }
}
async function openRowStreamRaw(
  file: string,
  options: ReadOptions & { sheet?: string } = {},
): Promise<RowStream> {
  const format = detectFormat(file);
  const warnings: string[] = [];
  if (format === "xlsx" || format === "xlsm") {
    const workbook = await StreamingWorkbook.open(file, options);
    try {
      const selected = options.sheet
        ? workbook.sheets.find((s) => s.name === options.sheet)
        : workbook.sheets[0];
      if (!selected) throw new Error("Лист не найден или книга пуста");
      const source = workbook.rows(selected.name);
      const head: { cells: string[]; number: number; problem?: string }[] = [];
      while (head.length < LIMITS.headerScanRows) {
        const next = await source.next();
        if (next.done) break;
        head.push(next.value);
      }
      if (!head.length) throw new Error("Лист пуст");
      const matrix = head.map((r) => r.cells);
      const width = Math.max(...matrix.map((r) => r.length));
      const index = (findHeaderRow(matrix, width) || 1) - 1;
      const headerRow = head[index].number;
      workbook.checkMerges(headerRow + 1);
      const headers = uniqueHeaders(padTo(head[index].cells, width), warnings);
      if (format === "xlsm")
        warnings.push("Макросы не выполняются и не сохраняются.");
      async function* rows(): AsyncGenerator<StreamRow> {
        try {
          async function* remaining() {
            yield* head.slice(index + 1);
            yield* source;
          }
          for await (const row of remaining()) {
            if (options.cancelled?.()) throw new Error("Операция отменена");
            if (row.problem)
              throw new Error(`Строка ${row.number}: ${row.problem}`);
            if (row.cells.slice(width).some((v) => v.trim()))
              throw new Error(
                "Строка шире заголовка: проверьте структуру XLSX",
              );
            if (!isBlank(row.cells))
              yield { cells: padTo(row.cells, width), number: row.number };
          }
          workbook.checkMerges(headerRow + 1);
        } finally {
          await source.return(undefined);
          workbook.close();
        }
      }
      return {
        format,
        sheet: selected.name,
        headers,
        headerRow,
        rows: rows(),
        warnings,
      };
    } catch (e) {
      workbook.close();
      throw e;
    }
  }
  if (format === "csv" || format === "tsv" || format === "txt") {
    const csvOptions: CsvReadOptions = {
      ...options,
      // пустые строки остаются в матрице: номера строк совпадают с тем, что показывает Excel
      skipEmptyRows: false,
      delimiter:
        options.delimiter && options.delimiter !== "auto"
          ? options.delimiter
          : format === "tsv"
            ? "\t"
            : "auto",
    };
    const info = await sniffCsv(file, csvOptions);
    const source = readCsvRows(file, csvOptions, info);
    const head: string[][] = [];
    let ended = false;
    while (head.length < LIMITS.headerScanRows) {
      const next = await source.next();
      if (next.done) {
        ended = true;
        break;
      }
      head.push(next.value);
    }
    let width = 0;
    for (const row of head) width = Math.max(width, row.length);
    const headerRow = findHeaderRow(head, width) || 1;
    if (!head.length) throw new Error("Файл пуст");
    const headers = uniqueHeaders(padTo(head[headerRow - 1], width), warnings);
    async function* rows(): AsyncGenerator<StreamRow> {
      let number = headerRow;
      for (let i = headerRow; i < head.length; i++) {
        number = i + 1;
        if (!isBlank(head[i]))
          yield { cells: padTo(head[i], headers.length), number };
      }
      if (ended) return;
      number = head.length;
      for await (const row of source) {
        number++;
        if (options.cancelled?.()) throw new Error("Операция отменена");
        if (!isBlank(row)) yield { cells: padTo(row, headers.length), number };
      }
    }
    return {
      format,
      sheet: baseName(file),
      headers,
      headerRow,
      rows: rows(),
      warnings,
      encoding: info.encoding,
      delimiter: info.delimiter,
    };
  }
  const result = await readTableFile(file, options);
  const sheet =
    result.sheets.find((s) => s.name === options.sheet && s.headers.length) ??
    result.sheets.find((s) => s.headers.length && s.rows.length);
  if (!sheet) throw new Error("В файле нет таблицы с данными");
  async function* rows(): AsyncGenerator<StreamRow> {
    for (let i = 0; i < sheet!.rows.length; i++)
      yield {
        cells: sheet!.rows[i],
        number: sheet!.rowNumbers?.[i] ?? i + (sheet!.headerRow ?? 1) + 1,
      };
  }
  return {
    format,
    sheet: sheet.name,
    headers: sheet.headers,
    headerRow: sheet.headerRow ?? 1,
    rows: rows(),
    warnings: [...result.warnings, ...warnings],
    encoding: result.encoding,
    delimiter: result.delimiter,
  };
}

// ---------- запись ----------
export type WriteOptions = {
  delimiter?: string;
  encoding?: Encoding;
  bom?: boolean;
  /** Нейтрализация формул в текстовых форматах; по умолчанию включена. */
  neutralize?: boolean;
  /** Десятичный разделитель чисел в CSV/TSV/TXT; по умолчанию точка. */
  decimal?: "." | ",";
  /**
   * Номера столбцов, значения которых хранятся текстом, но по смыслу числа (столбцы конструктора переноса с типом
   * «число»): десятичный разделитель настройки применяется и к ним. Артикулы и прочий текст не затрагиваются.
   */
  decimalColumns?: number[];
  sheetName?: string;
  tableName?: string;
};
/** Ячейка строки для записи. Date — настоящая дата книги: XLSX/ODS пишут её датой, текстовые форматы — ISO-текстом. */
export type Cell = string | number | boolean | Date | null;
export interface TableWriter {
  write(row: Cell[]): Promise<void>;
  /** Атомарно завершает файл (временный файл переименовывается в целевой). */
  close(): Promise<void>;
  /** Отменяет запись и удаляет временный файл. */
  abort(): Promise<void>;
}
const XLSX_MAX_ROWS = 1_048_575;

/**
 * Таблица хранит значения строками, поэтому число и логическое значение из исходной книги дошли бы до
 * новой книги текстом. Возвращаем тип там, где это не может испортить данные: «true»/«false» и десятичные
 * числа в точной записи (12.5, но не 12.50 и не 1.2.3). Целые числа остаются текстом: так артикулы
 * («12345»), штрихкоды и коды с ведущими нулями («007») не превращаются в числа и находятся по тексту.
 */
export function typedXlsxCell(value: string | number | null): string | number | boolean {
  if (value === null) return "";
  if (typeof value !== "string") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?(0|[1-9]\d{0,14})\.\d{1,10}$/.test(value)) {
    const number = Number(value);
    if (String(number) === value) return number;
  }
  return value;
}

export async function createTableWriter(
  file: string,
  headers: string[],
  options: WriteOptions = {},
): Promise<TableWriter> {
  const ext = path.extname(file).toLowerCase();
  const format = byExtension[ext];
  if (!format || !writeFormats.includes(format))
    throw new Error(
      ext === ".ods" || ext === ".xlsm"
        ? "Запись в ODS/XLSM не поддерживается: выберите XLSX или CSV."
        : `Запись в формат ${ext || "без расширения"} не поддерживается.`,
    );
  // Старые «…<uuid>.tmp» от прерванной записи этого же файла и старые «.<uuid>.staged…» прерванных переносов в этой
  // папке (src/core/table/stale-temps.ts). Перенос пишет каждый результат через этот писатель — пустой результат тоже,
  // поэтому отдельная уборка в самом переносе не нужна; пробный прогон писателей не создаёт и ничего не убирает.
  await removeStaleSiblingTemps(file);
  const temp = `${file}.${randomUUID()}.tmp`;
  const finish = async () => {
    await replaceFile(temp, file);
  };
  // Отказ уборки не должен скрыть причину, по которой запись прервана; остаток уберёт следующая запись этого файла.
  const discard = async () => {
    await fsp.rm(temp, { force: true, maxRetries: 3, retryDelay: 50 }).catch(() => undefined);
  };
  // Начало файла пишется раньше, чем писатель отдан вызывающему: при сбое поток и временный файл убираются здесь.
  const begin = async (write: () => Promise<void>, abort: () => Promise<void>) => {
    try {
      await write();
    } catch (e) {
      await abort();
      throw e;
    }
  };
  if (format === "ods") {
    const rows: Cell[][] = [];
    return {
      write: async row => {
        if (rows.length >= LIMITS.maxXlsxRows) throw new Error(`Запись ODS: лимит ${LIMITS.maxXlsxRows} строк; выберите потоковый XLSX или CSV`);
        rows.push(writerRow(row));
      },
      close: async () => {
        const book = sheetUtils.book_new();
        sheetUtils.book_append_sheet(book, sheetFromRows(headers, rows), options.sheetName ?? "StoreFlow");
        await fsp.writeFile(temp, writeSheetBook(book, { type: "buffer", bookType: "ods" }));
        await finish();
      },
      abort: discard,
    };
  }
  if (format === "csv" || format === "tsv" || format === "txt") {
    const writer = new CsvWriter(temp, {
      // TSV — это табуляция: настройка разделителя CSV (по умолчанию «;») её не меняет.
      delimiter: format === "tsv" ? "\t" : (options.delimiter ?? ";"),
      encoding: options.encoding ?? "utf-8",
      bom: options.bom ?? (options.encoding ?? "utf-8") === "utf-8",
      neutralize: options.neutralize ?? true,
      decimal: options.decimal,
    });
    const abort = async () => {
      await writer.abort();
      await discard();
    };
    await begin(() => writer.write(headers), abort);
    const numeric = new Set(options.decimalColumns ?? []);
    const shape = (row: Cell[]) => {
      const plain = plainRow(row);
      if (options.decimal !== "," || !numeric.size) return plain;
      return plain.map((value, i) =>
        numeric.has(i) && typeof value === "string" && /^-?\d+\.\d+$/.test(value)
          ? value.replace(".", ",")
          : value,
      );
    };
    return {
      write: (row) => writer.write(shape(row)),
      close: async () => {
        await writer.close();
        await finish();
      },
      abort,
    };
  }
  if (format === "xlsx") {
    const sink = new FileSink(temp);
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: sink.stream,
      useStyles: true,
      useSharedStrings: false,
    });
    workbook.creator = "StoreFlow";
    let sheetIndex = 1;
    const newSheet = () => {
      const sheet = workbook.addWorksheet(
        (options.sheetName ?? "StoreFlow") +
          (sheetIndex > 1 ? ` ${sheetIndex}` : ""),
        { views: [{ state: "frozen", ySplit: 1 }] },
      );
      sheet.columns = headers.map((h) => ({ header: h, width: 24 }));
      const head = sheet.getRow(1);
      head.font = { bold: true, color: { argb: "FFFFFFFF" } };
      head.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF205E58" },
      };
      head.commit();
      return sheet;
    };
    let sheet = newSheet();
    let rows = 0;
    return {
      write: async (row) => {
        sink.check();
        if (rows >= XLSX_MAX_ROWS) {
          // Лист Excel вмещает 1 048 576 строк: продолжаем на следующем листе.
          await sheet.commit();
          sheetIndex++;
          sheet = newSheet();
          rows = 0;
        }
        const cells = writerRow(row).map((value) => value ?? "");
        const added = sheet.addRow(cells);
        // Дата пишется датой в исходном формате ячейки, а не текстом.
        cells.forEach((value, i) => {
          if (value instanceof Date) added.getCell(i + 1).numFmt = dateFormatFor(value);
        });
        added.commit();
        rows++;
      },
      close: async () => {
        await sheet.commit();
        // Сборщик книги ждёт поток, который после сбоя диска молчит: сбой ждём сами.
        await Promise.race([workbook.commit(), sink.failed()]);
        await sink.close();
        await finish();
      },
      abort: async () => {
        await sink.abort();
        await discard();
      },
    };
  }
  // текстовые структурные форматы: JSON, XML, HTML, SQL
  const sink = new FileSink(temp);
  const table = options.tableName ?? (path.basename(file, ext) || "data");
  const names = headers.map(xmlName);
  let first = true;
  let sqlBatch: Exclude<Cell, Date>[][] = [];
  const flushSql = async () => {
    if (sqlBatch.length)
      await sink.write(sqlRows(table, headers, sqlBatch));
    sqlBatch = [];
  };
  const abort = async () => {
    await sink.abort();
    await discard();
  };
  await begin(async () => {
    if (format === "json") await sink.write("[\n");
    if (format === "xml") await sink.write(xmlHeader());
    if (format === "html") await sink.write(htmlHeader(table, headers));
    if (format === "sql") await sink.write(sqlHeader(table, headers));
  }, abort);
  return {
    write: async (cells) => {
      const row = plainRow(cells);
      if (format === "json") {
        const object = Object.fromEntries(
          headers.map((h, i) => [h, row[i] ?? ""]),
        );
        await sink.write(
          (first ? "" : ",\n") + "  " + JSON.stringify(object),
        );
      } else if (format === "xml")
        await sink.write(xmlRow(names, headers, row));
      else if (format === "html") await sink.write(htmlRow(row));
      else {
        sqlBatch.push(row);
        if (sqlBatch.length >= 500) await flushSql();
      }
      first = false;
    },
    close: async () => {
      if (format === "json") await sink.write("\n]\n");
      if (format === "xml") await sink.write(xmlFooter);
      if (format === "html") await sink.write(htmlFooter);
      if (format === "sql") await flushSql();
      await sink.close();
      await finish();
    },
    abort,
  };
}

/** Запись небольшой таблицы целиком (экспорт отчётов и т.п.). */
export async function writeTableFile(
  file: string,
  headers: string[],
  rows: Cell[][],
  options: WriteOptions = {},
) {
  const writer = await createTableWriter(file, headers, options);
  try {
    for (const row of rows) await writer.write(row);
    await writer.close();
  } catch (e) {
    await writer.abort();
    throw e;
  }
}
