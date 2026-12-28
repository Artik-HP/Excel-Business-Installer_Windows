import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { read, utils } from "xlsx";
import { inspectZip } from "../table/xlsx.js";
import { preflightWorkbook } from "./preflight.js";
import { patchWorkbook, type CellEdit } from "./ooxml.js";
import { readTableFile, writeTableFile, type WriteOptions } from "../table/formats.js";
import { findHeaderRow, uniqueHeaders } from "../table/sheet.js";
import { nativeRows, plainRow } from "../table/cell-values.js";
import { compile } from "../table/expr.js";
import { Decimal } from "../table/decimal.js";
import { tradePredicate } from "./rules.js";
import {
  excelProfiles,
  inspectFormulaFunctions,
  sinceLabel,
  type ExcelVersion,
  type WorkbookCompatibility,
} from "../../shared/excel-compatibility.js";
import type { RuleNode } from "../../shared/rules.js";
import { removeStaleSiblingTemps } from "../table/stale-temps.js";
import type {
  TradeCell,
  TradeTable,
  TradeView,
  TradePreview,
  TradePlan,
  TradeAnalysis,
  TradeQuality,
  TradeRowRef,
} from "../../shared/trading.js";
import { replaceFile } from "../atomic-file.js";

export const TRADE_LIMITS = {
  cells: 2_000_000,
  rows: 100_000,
  columns: 16_384,
  files: 10,
  bytes: 30 * 1024 * 1024,
};
type Source = {
  path: string;
  name?: string;
  /** Imported names/paths are metadata, never authority to read the former source. */
  detached?: boolean;
  originalPath?: string;
  identity?: { dev: string; ino: string };
  hash: string;
  buffer: Buffer;
  xlsx?: boolean;
  arrayFormulas?: boolean;
};
type Raw = {
  source: Source;
  sheet: string;
  matrix: TradeCell[][];
  sections: Map<number, string>;
  formulas: Set<string>;
  headerRow: number;
  grouped: boolean;
  dateCells?: TradeTable["dateCells"];
  warnings?: string[];
};
export type TradeSession = {
  id: string;
  revision: number;
  tables: TradeTable[];
  raw: Map<string, Raw>;
  hidden: Map<string, Set<string>>;
  undo: { tables: TradeTable[]; hidden: Map<string, Set<string>> }[];
  plan?: TradePlan;
  proposed?: TradeTable[];
  analysis?: TradeAnalysis;
  demand?: {revision:number;result:import("../../shared/trading.js").TradeDemandResult};
  quality?: { revision: number; result: TradeQuality };
  used: Set<string>;
  busy?: boolean;
  document?: { path: string; savedAt: string };
  recovery?: { owner: string; demo: boolean; id: string; fingerprint?: string; savedAt?: string; draft?: import("../../shared/trading.js").TradeDraft };
};
const hash = (buffer: Buffer) =>
  createHash("sha256").update(buffer).digest("hex");
const text = (v: TradeCell | undefined) => (v == null ? "" : String(v));
const label = (v: TradeCell | undefined) => text(v).trim();
const dateText = (value: Date) => {
  const iso = value.toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso;
};
function exactNumber(value: Decimal): number {
  const number = Number(value.toString());
  let representation = String(number);
  const scientific = representation.match(/^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/);
  if (scientific) {
    const [, sign, whole, fraction = "", exponent] = scientific;
    const digits = whole + fraction,
      point = whole.length + Number(exponent);
    representation =
      sign +
      (point <= 0
        ? "0." + "0".repeat(-point) + digits
        : point >= digits.length
          ? digits + "0".repeat(point - digits.length)
          : digits.slice(0, point) + "." + digits.slice(point));
  }
  if (
    !Number.isFinite(number) ||
    (Number.isInteger(number) && !Number.isSafeInteger(number)) ||
    !Decimal.parse(representation)?.equals(value)
  )
    throw new Error(
      "Число нельзя сохранить без потери точности; округлите выражение явно",
    );
  return number;
}

export function makeTable(id: string, raw: Raw): TradeTable {
  const { matrix, headerRow, grouped } = raw;
  if (headerRow < 1 || headerRow > matrix.length)
    throw new Error("Строка заголовков вне листа");
  const width = matrix.reduce((n, r) => Math.max(n, r.length), 0);
  const warnings: string[] = [...(raw.warnings ?? [])];
  let headers = Array.from({ length: width }, (_, c) =>
    label(matrix[headerRow - 1]?.[c]),
  );
  let start = headerRow;
  if (grouped) {
    if (!raw.sections.size)
      throw new Error(
        "Не найдены объединённые строки магазинов; выберите обычную таблицу",
      );
    // Lower header names identify SKU/name; upper names identify movement measures.
    headers = headers.map((h, c) =>
      c < 2
        ? label(matrix[headerRow]?.[c]) || h
        : h || label(matrix[headerRow]?.[c]),
    );
    start++;
  }
  headers = uniqueHeaders(headers, warnings);
  if (grouped)
    headers.push(uniqueHeaders([...headers, "Магазин"], [])[headers.length]);
  const rows: TradeCell[][] = [],
    rowNumbers: number[] = [],
    formulaCells: string[] = [];
  let store = "";
  for (let r = start; r < matrix.length; r++) {
    if (grouped && raw.sections.has(r + 1)) {
      store = raw.sections.get(r + 1)!;
      continue;
    }
    const row = matrix[r].slice();
    if (!row.some((v) => v !== null && text(v).trim() !== "")) continue;
    if (grouped) {
      if (!store) throw new Error(`Строка ${r + 1}: товар до первого магазина`);
      // Report layout whitespace is removed from identifiers only in the explicit adapter.
      row[0] = label(row[0]);
      row[1] = label(row[1]);
      while (row.length < width) row.push(null);
      row.push(store);
    }
    rows.push(row);
    rowNumbers.push(r + 1);
    for (let c = 0; c < row.length; c++)
      if (raw.formulas.has(`${r + 1}:${c}`)) formulaCells.push(`${r + 1}:${c}`);
  }
  if (grouped)
    warnings.push(
      "Итоги магазинов исключены. Пустые числовые ячейки остаются пустыми; считать их нулём можно только отдельной настройкой.",
    );
  if (raw.formulas.size)
    warnings.push(
      `Формул в исходном листе: ${raw.formulas.size}. Показан исходный текст, вычисление и кэш не используются. Копия исходной XLSX сохраняет формулы; Excel пересчитает их при открытии.`,
    );
  if (raw.source.arrayFormulas)
    warnings.push(
      "В книге есть формулы массива. Их зависимые результаты не используются как количества. Копия исходной XLSX доступна без изменения значений; редактирование массива и его зависимостей требует Excel.",
    );
  return {
    id,
    file: raw.source.name ?? path.basename(raw.source.path),
    sheet: raw.sheet,
    headers,
    rows,
    rowNumbers,
    formulaCells,
    warnings,
    dateCells: raw.dateCells,
  };
}

export type CapturedTradeSource = {file: string; buffer: Buffer; identity: {dev:string;ino:string}};
export async function openTradeFiles(files: string[], captured?: CapturedTradeSource): Promise<TradeSession> {
  if(captured && (files.length!==1 || path.resolve(files[0])!==captured.file)) throw new Error("Некорректный снимок торговой книги");
  if (!files.length || files.length > TRADE_LIMITS.files)
    throw new Error("Выберите от 1 до 10 файлов");
  const session: TradeSession = {
    id: randomUUID(),
    revision: 0,
    tables: [],
    raw: new Map(),
    hidden: new Map(),
    undo: [],
    used: new Set(),
  };
  const paths = new Set<string>();
  let cells = 0,
    bytes = 0;
  for (const file of files) {
    const real = captured ? captured.file : await fs.realpath(file);
    if (paths.has(real.toLowerCase()))
      throw new Error("Один исходный файл выбран дважды");
    paths.add(real.toLowerCase());
    const size = captured ? captured.buffer.length : (await fs.stat(real)).size;
    bytes += size;
    if (size > TRADE_LIMITS.bytes || bytes > TRADE_LIMITS.bytes * 3)
      throw new Error("Лимит: 30 МБ на файл и 90 МБ на сеанс");
    const buffer = captured ? captured.buffer : await fs.readFile(real);
    const identity = captured ? captured.identity : await fs.stat(real, { bigint: true });
    const source: Source = { path: real, name: path.basename(real), buffer, hash: hash(buffer), identity: { dev: identity.dev.toString(), ino: identity.ino.toString() } };
    const ext = path.extname(real).toLowerCase();
    const raws: Omit<Raw, "source">[] = [];
    if (ext === ".xlsx") {
      await inspectZip(buffer);
      await preflightWorkbook(buffer);
      const book = read(buffer, {
        type: "buffer",
        cellFormula: true,
        cellDates: true,
        cellNF: true,
        sheetStubs: true,
        sheetRows: TRADE_LIMITS.rows + 1,
      });
      source.xlsx = true;
      for (const name of book.SheetNames) {
        const ws = book.Sheets[name],
          range = utils.decode_range(ws["!fullref"] ?? ws["!ref"] ?? "A1");
        const rowCount = range.e.r + 1,
          columnCount = range.e.c + 1;
        if (rowCount > TRADE_LIMITS.rows || columnCount > TRADE_LIMITS.columns)
          throw new Error("Лимит: 100 000 строк и 16 384 столбца");
        cells += rowCount * columnCount;
        if (cells > TRADE_LIMITS.cells)
          throw new Error("Лимит сеанса: 2 000 000 ячеек");
        const matrix: TradeCell[][] = [],
          formulas = new Set<string>(),
          sections = new Map<number, string>(),
          dateCells: NonNullable<TradeTable["dateCells"]> = {};
        for (let r = 1; r <= rowCount; r++) {
          const values: TradeCell[] = [];
          for (let c = 1; c <= columnCount; c++) {
            const cell = ws[utils.encode_cell({ r: r - 1, c: c - 1 })];
            const value: TradeCell = cell?.f
              ? "=" + cell.f
              : cell?.F
                ? "#ARRAY_RESULT:" + cell.F
                : cell?.t === "e"
                  ? cell.w || (cell.v === undefined ? null : "#ERROR:" + cell.v)
                  : cell?.v instanceof Date
                    ? dateText(cell.v)
                    : (cell?.v ?? null);
            if (typeof value === "string" && value.length > 10000)
              throw new Error("Слишком длинная ячейка");
            values.push(value);
            if (cell?.v instanceof Date && !cell.f && !cell.F)
              dateCells[`${r}:${c - 1}`] = {
                text: String(value),
                format: cell.z || "yyyy-mm-dd hh:mm:ss",
              };
            if (cell?.F) source.arrayFormulas = true;
            if (cell?.f || cell?.F) formulas.add(`${r}:${c - 1}`);
          }
          matrix.push(values);
        }
        for (const merge of ws["!merges"] ?? []) {
          if (
            merge.s.r > 1 &&
            merge.s.r === merge.e.r &&
            merge.s.c === 0 &&
            merge.e.c === 1 &&
            label(matrix[merge.s.r]?.[0])
          )
            sections.set(merge.s.r + 1, label(matrix[merge.s.r][0]));
        }
        const grouped =
          sections.size > 0 &&
          /артикул|sku|product code/i.test(label(matrix[1]?.[0]));
        raws.push({
          sheet: name,
          matrix,
          sections,
          formulas,
          headerRow: grouped
            ? 1
            : findHeaderRow(
                matrix.slice(0, 30).map((r) => r.map(text)),
                columnCount,
              ) || 1,
          grouped,
          dateCells,
        });
      }
    } else if (ext === ".xls" || ext === ".xlsb") {
      if (buffer[0] === 0x50 && buffer[1] === 0x4b) await inspectZip(buffer);
      const book = read(buffer, {
        type: "buffer",
        cellFormula: true,
        cellDates: true,
        cellNF: true,
        sheetRows: TRADE_LIMITS.rows + 1,
      });
      for (const name of book.SheetNames) {
        const ws = book.Sheets[name],
          range = utils.decode_range(ws["!fullref"] ?? ws["!ref"] ?? "A1");
        if (range.e.r >= TRADE_LIMITS.rows || range.e.c >= TRADE_LIMITS.columns)
          throw new Error("Превышен размер листа");
        cells += (range.e.r + 1) * (range.e.c + 1);
        if (cells > TRADE_LIMITS.cells)
          throw new Error("Лимит сеанса: 2 000 000 ячеек");
        const matrix: TradeCell[][] = [],
          formulas = new Set<string>(),
          dateCells: NonNullable<TradeTable["dateCells"]> = {};
        for (let r = 0; r <= range.e.r; r++) {
          const row: TradeCell[] = [];
          for (let c = 0; c <= range.e.c; c++) {
            const cell = ws[utils.encode_cell({ r, c })];
            if (cell?.f || cell?.F) {
              row.push(cell.f ? `=${cell.f}` : "#ARRAY_RESULT:" + cell.F);
              formulas.add(`${r + 1}:${c}`);
            } else
              row.push(
                cell?.v instanceof Date ? dateText(cell.v) : (cell?.v ?? null),
              );
            if (cell?.v instanceof Date && !cell.f && !cell.F)
              dateCells[`${r + 1}:${c}`] = {
                text: dateText(cell.v),
                format: cell.z || "yyyy-mm-dd hh:mm:ss",
              };
          }
          matrix.push(row);
        }
        raws.push({
          sheet: name,
          matrix,
          sections: new Map(),
          formulas,
          headerRow:
            findHeaderRow(
              matrix.slice(0, 30).map((r) => r.map(text)),
              range.e.c + 1,
            ) || 1,
          grouped: false,
          dateCells,
        });
      }
    } else {
      const readResult = await readTableFile(real);
      for (const table of readResult.sheets) {
        cells += (table.rows.length + 1) * table.headers.length;
        if (cells > TRADE_LIMITS.cells)
          throw new Error("Лимит сеанса: 2 000 000 ячеек");
        raws.push({
          sheet: table.name,
          matrix: [table.headers, ...nativeRows(table).map(plainRow)],
          sections: new Map(),
          formulas: new Set(),
          headerRow: 1,
          grouped: false,
          warnings: readResult.warnings,
        });
      }
    }
    for (const value of raws) {
      const id = randomUUID(),
        raw: Raw = { ...value, source };
      if (!raw.matrix.length) continue;
      session.raw.set(id, raw);
      session.tables.push(makeTable(id, raw));
    }
  }
  if (!session.tables.length) throw new Error("В файлах нет таблиц");
  return session;
}

export function tradeView(s: TradeSession): TradeView {
  return {
    session: s.id,
    revision: s.revision,
    canUndo: s.undo.length > 0,
    tables: s.tables.map((t) => {
      const columns: TradePreview["columns"] = t.headers.map((name, c) => {
        const types = new Set(
          t.rows
            .slice(0, 1000)
            .map((r) => r[c])
            .filter((v) => v != null && v !== "")
            .map((v) => typeof v),
        );
        const kind = [...types][0];
        return {
          name,
          hidden: s.hidden.get(t.id)?.has(name) ?? false,
          type:
            types.size === 0
              ? "empty"
              : types.size > 1
                ? "mixed"
                : kind === "number"
                  ? "number"
                  : kind === "boolean"
                    ? "boolean"
                    : "text",
        };
      });
      const { rows, ...rest } = t;
      return {
        ...rest,
        headerRow: s.raw.get(t.id)!.headerRow,
        grouped: s.raw.get(t.id)!.grouped,
        count: rows.length,
        sample: rows.slice(0, 20),
        columns,
      };
    }),
  };
}

export function checkpoint(s: TradeSession) {
  s.undo.push({
    tables: s.tables,
    hidden: new Map([...s.hidden].map(([id, set]) => [id, new Set(set)])),
  });
  if (s.undo.length > 5) s.undo.shift();
  s.revision++;
  s.plan = undefined;
  s.proposed = undefined;
  s.analysis = undefined;
  s.demand = undefined;
}
export function configureTrade(
  s: TradeSession,
  id: string,
  headerRow: number,
  grouped: boolean,
) {
  const raw = s.raw.get(id);
  if (!raw) throw new Error("Лист не найден");
  if (s.revision)
    throw new Error(
      "После правок структуру можно перечитать только в новом сеансе, чтобы не потерять изменения",
    );
  const next = { ...raw, headerRow, grouped };
  const table = makeTable(id, next);
  s.raw.set(id, next);
  s.tables = s.tables.map((t) => (t.id === id ? table : t));
  s.plan = undefined;
  s.proposed = undefined;
  s.analysis = undefined;
  s.demand = undefined;
}
export function undoTrade(s: TradeSession) {
  const old = s.undo.pop();
  if (!old) throw new Error("Нет изменений для отмены");
  s.tables = old.tables;
  s.hidden = old.hidden;
  s.revision++;
  s.plan = undefined;
  s.proposed = undefined;
  s.analysis = undefined;
  s.demand = undefined;
}
export function excludeTradeRows(s: TradeSession, selection: TradeRowRef[]) {
  const byTable = new Map<string, Set<number>>();
  for (const { table, row } of selection) {
    const rows = byTable.get(table) ?? new Set<number>();
    rows.add(row);
    byTable.set(table, rows);
  }
  for (const [id, rows] of byTable) {
    const table = s.tables.find((t) => t.id === id);
    if (!table) throw new Error("Лист не найден");
    const existing = new Set(table.rowNumbers);
    for (const row of rows)
      if (!existing.has(row))
        throw new Error("Строка уже исключена; обновите проверку данных");
  }
  const next = s.tables.map((t) => {
    const omitted = byTable.get(t.id);
    if (!omitted) return t;
    const excludedRows = (t.excludedRows ?? 0) + omitted.size;
    return {
      ...t,
      excludedRows,
      warnings: [
        ...t.warnings.filter((w) => !w.startsWith("Исключённые строки:")),
        `Исключённые строки: ${t.file} / ${t.sheet}: ${excludedRows}. Расчёты относятся только к оставшимся строкам; полный исходный баланс не восстанавливается автоматически.`,
      ],
      rows: t.rows.filter((_, i) => !omitted.has(t.rowNumbers[i])),
      rowNumbers: t.rowNumbers.filter((n) => !omitted.has(n)),
      formulaCells: t.formulaCells.filter(
        (a) => !omitted.has(Number(a.split(":")[0])),
      ),
    };
  });
  checkpoint(s);
  s.tables = next;
}
export function editColumn(
  s: TradeSession,
  id: string,
  input: {
    operation: string;
    column?: string;
    name?: string;
    position?: number;
    value?: TradeCell;
    expression?: string;
    filter?: RuleNode;
  },
) {
  const table = s.tables.find((t) => t.id === id);
  if (!table) throw new Error("Лист не найден");
  const c = table.headers.indexOf(input.column ?? "");
  const add =
    input.operation === "add" ||
    input.operation === "copy" ||
    input.operation === "calculate";
  if (!["add", "calculate"].includes(input.operation) && c < 0)
    throw new Error("Выберите столбец");
  const name = input.name?.trim();
  if (
    (add || input.operation === "rename") &&
    (!name || table.headers.includes(name))
  )
    throw new Error("Укажите новое уникальное имя столбца");
  if (
    add &&
    (table.headers.length >= TRADE_LIMITS.columns ||
      s.tables.reduce((n, t) => n + t.rows.length * t.headers.length, 0) +
        table.rows.length >
        TRADE_LIMITS.cells)
  )
    throw new Error("Превышен лимит ячеек/столбцов");
  if (["delete", "move"].includes(input.operation) && table.formulaCells.length)
    throw new Error(
      "Перестановка/удаление столбцов с Excel-формулами требует пересчёта ссылок; используйте скрытие или копирование",
    );
  if (input.operation === "delete" && table.headers.length === 1)
    throw new Error("Нельзя удалить последний столбец");
  const headers = table.headers.slice();
  // Track source column identity through structural operations, including dates.
  const columns = table.headers.map((_, i) => i);
  let rows = table.rows;
  if (add) {
    headers.push(name!);
    columns.push(input.operation === "copy" ? c : -1);
  }
  if (input.operation === "rename") headers[c] = name!;
  if (input.operation === "delete") {
    headers.splice(c, 1);
    columns.splice(c, 1);
    rows = rows.map((r) => r.filter((_, i) => i !== c));
  }
  if (input.operation === "move") {
    const position = input.position ?? 0;
    if (position >= headers.length) throw new Error("Позиция вне таблицы");
    headers.splice(position, 0, headers.splice(c, 1)[0]);
    columns.splice(position, 0, columns.splice(c, 1)[0]);
    rows = rows.map((r) => {
      const copy = r.slice();
      copy.splice(position, 0, copy.splice(c, 1)[0] ?? null);
      return copy;
    });
  }
  if (input.operation === "add")
    rows = rows.map((r) => [...r, input.value ?? null]);
  if (input.operation === "copy") rows = rows.map((r) => [...r, r[c] ?? null]);
  if (input.operation === "calculate") {
    if (table.formulaCells.length)
      throw new Error(
        "Вычисляемые столбцы не используют непересчитанные Excel-формулы; откройте таблицу без формул",
      );
    const expression = compile(input.expression ?? "", table.headers);
    rows = rows.map((r) => {
      const value = expression.evaluate(r.map(text));
      return [...r, value instanceof Decimal ? exactNumber(value) : value];
    });
  }
  if (input.operation === "fill") {
    const test = tradePredicate(input.filter, table);
    rows = rows.map((r, i) => {
      if (!test(i)) return r;
      if (s.raw.get(id)!.formulas.has(`${table.rowNumbers[i]}:${c}`))
        throw new Error(
          "Нельзя заменить исходную Excel-формулу массовым заполнением",
        );
      const copy = r.slice();
      copy[c] = input.value ?? null;
      return copy;
    });
  }
  checkpoint(s);
  if (input.operation === "rename" || input.operation === "delete") {
    const hidden = new Set(s.hidden.get(id));
    if (hidden.delete(table.headers[c]) && input.operation === "rename")
      hidden.add(name!);
    s.hidden.set(id, hidden);
  }
  if (input.operation === "hide") {
    const hidden = new Set(s.hidden.get(id));
    if (hidden.has(table.headers[c])) hidden.delete(table.headers[c]);
    else hidden.add(table.headers[c]);
    s.hidden.set(id, hidden);
  }
  const dateCells: NonNullable<TradeTable["dateCells"]> = {};
  for (const [address, value] of Object.entries(table.dateCells ?? {})) {
    const [row, source] = address.split(":").map(Number);
    columns.forEach((column, target) => {
      if (column === source) dateCells[`${row}:${target}`] = value;
    });
  }
  s.tables = s.tables.map((t) =>
    t.id === id ? { ...table, headers, rows, dateCells } : t,
  );
}

export async function assertTradeOutput(s: TradeSession, output: string) {
  let real = path.resolve(output);
  try {
    real = await fs.realpath(output);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const dest = await fs.stat(output, { bigint: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e;
    return null;
  });
  for (const source of new Set([...s.raw.values()].map(raw => raw.source))) {
    const stat = source.detached ? source.identity : await fs.stat(source.path, { bigint: true }).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return source.identity;
    });
    if (
      real.toLowerCase() === path.resolve(source.originalPath ?? source.path).toLowerCase() ||
      (dest && stat && stat.dev.toString() === dest.dev.toString() && stat.ino.toString() === dest.ino.toString())
    )
      throw new Error("Исходный файл защищён: выберите новый файл");
  }
}
export async function saveBook(output: string, book: ExcelJS.Workbook) {
  // Старые «…<uuid>.tmp» от прерванной записи этого же файла (src/core/table/stale-temps.ts).
  await removeStaleSiblingTemps(output);
  const temp = `${output}.${randomUUID()}.tmp`;
  try {
    await book.xlsx.writeFile(temp);
    await replaceFile(temp, output);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

/** Only recognised additive measures with a verified baseline may replace static totals. */
function groupedTotalEdits(
  raw: Raw,
  initial: TradeTable,
  table: TradeTable,
): CellEdit[] {
  if (!raw.grouped) return [];
  const result: CellEdit[] = [],
    sections = [...raw.sections.keys()].sort((a, b) => a - b);
  const bySection = new Map<number, number[]>();
  let group = -1;
  table.rowNumbers.forEach((n, i) => {
    while (group + 1 < sections.length && sections[group + 1] < n) group++;
    if (group < 0) return;
    const items = bySection.get(sections[group]) ?? [];
    items.push(i);
    bySection.set(sections[group], items);
  });
  for (const row of sections) {
    const items = bySection.get(row) ?? [];
    for (let c = 2; c < table.headers.length - 1; c++) {
      if (!items.some((i) => !Object.is(table.rows[i][c], initial.rows[i][c])))
        continue;
      const total = raw.matrix[row - 1]?.[c];
      if (total == null || total === "" || raw.formulas.has(`${row}:${c}`))
        continue;
      const fail = () =>
        new Error(
          `Магазин «${raw.sections.get(row)}», строка ${row}, «${table.headers[c]}»: статический итог нельзя согласовать автоматически. Проверьте исходные итоги в Excel либо экспортируйте торговые таблицы`,
        );
      if (
        /price|ц[еі]на|цен|margin|марж|percent|процент|відсот|ставк|коеф|rate|average|середн|средн/i.test(
          table.headers[c],
        ) ||
        !/остат|колич|кільк|конец|начало|приход|расход|почат|кінец|надход|stock|quantity|sales|reserve|revenue|сумм|сума|собіварт/i.test(
          table.headers[c],
        )
      )
        throw fail();
      const sum = (rows: TradeCell[][]) =>
        items.reduce((sum, i) => {
          const value = rows[i][c];
          const number =
            value == null || value === ""
              ? Decimal.zero
              : typeof value === "boolean"
                ? null
                : Decimal.parse(String(value));
          if (!number) throw fail();
          return sum.add(number);
        }, Decimal.zero);
      const baseline =
        typeof total === "boolean" ? null : Decimal.parse(String(total));
      if (!baseline?.equals(sum(initial.rows))) throw fail();
      result.push({
        sheet: raw.sheet,
        row,
        column: c,
        value: exactNumber(sum(table.rows)),
      });
    }
  }
  return result;
}
export async function exportOriginal(
  s: TradeSession,
  id: string,
  output: string,
  version: ExcelVersion = "2007",
) {
  await assertTradeOutput(s, output);
  if (path.extname(output).toLowerCase() !== ".xlsx")
    throw new Error("Для сохранения формул выберите XLSX");
  const raw = s.raw.get(id);
  if (!raw?.source.xlsx)
    throw new Error("Копия исходной книги доступна для XLSX");
  const compatibility = inspectTradeCompatibility(s, version, id);
  if (compatibility.unsupported.length) {
    const first = compatibility.unsupported[0];
    throw new Error(
      `${first.sheet}!${first.cell}: ${first.name} требует ${sinceLabel(first.since)}, выбран ${excelProfiles[version].label}`,
    );
  }
  const edits: CellEdit[] = [];
  for (const table of s.tables.filter(
    (t) => s.raw.get(t.id)?.source === raw.source,
  )) {
    const r = s.raw.get(table.id)!,
      full = makeTable(table.id, r),
      // Исключённые строки остаются в книге без изменений: сравниваются только оставшиеся физические строки.
      position = new Map(full.rowNumbers.map((n, i) => [n, i])),
      kept = table.rowNumbers.map((n) => position.get(n));
    if (
      JSON.stringify(full.headers) !== JSON.stringify(table.headers) ||
      kept.some((i) => i === undefined) ||
      full.rows.length !== table.rows.length + (table.excludedRows ?? 0)
    )
      throw new Error(
        "Структура изменена: экспортируйте торговые таблицы либо отмените изменения столбцов для копии исходной книги",
      );
    const initial: TradeTable = {
      ...full,
      rows: kept.map((i) => full.rows[i!]),
      rowNumbers: table.rowNumbers,
    };
    table.rows.forEach((row, i) =>
      row.forEach((v, c) => {
        if (Object.is(v, initial.rows[i]?.[c])) return;
        if (
          c >= r.matrix[0].length ||
          r.formulas.has(`${table.rowNumbers[i]}:${c}`)
        )
          throw new Error(
            "Нельзя перезаписать формулу или вычисленный столбец группировки",
          );
        edits.push({
          sheet: table.sheet,
          row: table.rowNumbers[i],
          column: c,
          value: v,
        });
      }),
    );
    edits.push(...groupedTotalEdits(r, initial, table));
  }
  if (edits.length && raw.source.arrayFormulas)
    throw new Error(
      "Книга содержит формулы массива: экспорт исходной XLSX с изменением значений пока запрещён; сохраните неизменную копию или торговую таблицу",
    );
  const outputBytes = await patchWorkbook(raw.source.buffer, edits);
  // Старые «…<uuid>.tmp» от прерванной записи этого же файла (src/core/table/stale-temps.ts).
  await removeStaleSiblingTemps(output);
  const temp = `${output}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, outputBytes);
    await replaceFile(temp, output);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

export function inspectTradeCompatibility(
  s: TradeSession,
  version: ExcelVersion,
  id?: string,
): WorkbookCompatibility {
  const result: WorkbookCompatibility = {
    version,
    formulaCount: 0,
    unsupported: [],
    unknown: [],
    truncated: false,
  };
  const source = id ? s.raw.get(id)?.source : undefined;
  if (id && !source) throw new Error("Лист не найден");
  const unknown = new Set<string>();
  for (const raw of s.raw.values()) {
    if (source && raw.source !== source) continue;
    for (const ref of raw.formulas) {
      const [row, column] = ref.split(":").map(Number);
      const value = raw.matrix[row - 1]?.[column];
      if (typeof value !== "string" || !value.startsWith("=")) continue;
      result.formulaCount++;
      for (const fn of inspectFormulaFunctions(value, version)) {
        if (fn.supported === false && fn.since) {
          if (result.unsupported.length < 1000)
            result.unsupported.push({
              sheet: raw.sheet,
              cell: utils.encode_cell({ r: row - 1, c: column }),
              name: fn.name,
              since: fn.since,
            });
          else result.truncated = true;
        }
        if (fn.supported === null) unknown.add(fn.name);
      }
    }
  }
  result.unknown = [...unknown];
  return result;
}

/** Explicit formula insertion into a copy, retaining the original XLSX package. */
export async function exportFormulaCopy(
  s: TradeSession,
  id: string,
  output: string,
  address: string,
  formula: string,
  version: ExcelVersion,
) {
  await assertTradeOutput(s, output);
  const raw = s.raw.get(id);
  if (!raw?.source.xlsx)
    throw new Error("Нужна исходная XLSX / An XLSX source is required");
  if (raw.source.arrayFormulas)
    throw new Error(
      "Книга содержит формулы массива: вставьте формулу в Excel / Insert in Excel when array formulas exist",
    );
  const compatibility = inspectTradeCompatibility(s, version, id);
  if (compatibility.unsupported.length)
    throw new Error(
      "Исходная книга содержит функции новее выбранной версии Excel / Source contains newer functions",
    );
  const cell = utils.decode_cell(address);
  if (cell.r >= raw.matrix.length)
    throw new Error(
      "Выберите существующую строку исходника / Choose an existing source row",
    );
  const bytes = await patchWorkbook(raw.source.buffer, [
    { sheet: raw.sheet, row: cell.r + 1, column: cell.c, value: null, formula },
  ]);
  // Старые «…<uuid>.tmp» от прерванной записи этого же файла (src/core/table/stale-temps.ts).
  await removeStaleSiblingTemps(output);
  const temp = `${output}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, bytes);
    await replaceFile(temp, output);
  } finally {
    await fs.rm(temp, { force: true });
  }
}
export async function exportTables(
  s: TradeSession,
  output: string,
  id?: string,
  /** Настройки CSV программы (разделитель, кодировка, десятичный знак); без них — значения по умолчанию. */
  write?: WriteOptions,
) {
  await assertTradeOutput(s, output);
  const tables = id ? s.tables.filter((t) => t.id === id) : s.tables;
  if (!tables.length) throw new Error("Нет таблиц для экспорта");
  if (path.extname(output).toLowerCase() !== ".xlsx") {
    if (tables.length !== 1) throw new Error("Для CSV выберите один лист");
    // Числа остаются числами: десятичный знак настройки применяется к ним, а артикулы и текст не меняются.
    await writeTableFile(
      output,
      tables[0].headers,
      tables[0].rows.map((r) => r.map((v) => v ?? "")),
      write,
    );
    return;
  }
  const book = new ExcelJS.Workbook();
  tables.forEach((t, i) => {
    const ws = book.addWorksheet(
      `${i + 1} ${t.sheet}`.replace(/[\\/:?*\[\]]/g, "_").slice(0, 31),
    );
    ws.addRow(t.headers);
    t.rows.forEach((row, i) => {
      const excelRow = ws.addRow(row);
      row.forEach((value, c) => {
        const date = t.dateCells?.[`${t.rowNumbers[i]}:${c}`];
        if (date && date.text === value) {
          const cell = excelRow.getCell(c + 1);
          cell.value = new Date(date.text);
          cell.numFmt = date.format;
        }
      });
    });
    // Formula strings intentionally remain text in the transformed table. Rebased references are never guessed.
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    const dateColumns = new Set(
      Object.keys(t.dateCells ?? {}).map((address) =>
        Number(address.split(":")[1]),
      ),
    );
    t.headers.forEach((h, c) => {
      ws.getColumn(c + 1).width = Math.min(
        42,
        Math.max(dateColumns.has(c) ? 24 : 14, h.length + 2),
      );
      ws.getColumn(c + 1).hidden = s.hidden.get(t.id)?.has(h) ?? false;
    });
  });
  await saveBook(output, book);
}
