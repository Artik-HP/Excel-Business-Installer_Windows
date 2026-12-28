import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate } from "node:timers/promises";
import yauzl from "yauzl";
import { SaxesParser } from "saxes";
import { XMLParser } from "fast-xml-parser";
import { SSF } from "xlsx";
import { LIMITS } from "./sheet.js";
import { nativeDate, type NativeCell } from "./cell-values.js";
import { assertSafeXml } from "./xml.js";
import { decodeXstring } from "./xstring.js";

type Node = {
  name: string;
  attrs: Record<string, string>;
  text: string;
  children: Node[];
};
export type WorkbookHooks = {
  /** Read-only provenance observer; never changes parsed values or validation policy. */
  cellInfo?: (info: { sheet: string; address: string; kind: "formula-empty" | "formula-no-cache" | "excel-error"; value: string }) => void;
  cancelled?: () => boolean;
  progress?: (phase: string, done: number, total: number) => void;
  /** Предел общих строк в памяти (число и символы); больше — индекс на диске. Для проверок. */
  memoryStrings?: { count: number; chars: number };
  /**
   * Ячейка, где Excel сохранил ошибку формулы (#N/A, #DIV/0!): по умолчанию ("reject") ошибку не принимают за данные
   * и читать лист отказываются; "keep" оставляет код ошибки текстом — для чтения «только посмотреть» (вложение чата).
   * Пометка «ошибка» без значения — пустая ячейка, а не ошибка: её читают всегда.
   */
  errorCells?: "reject" | "keep";
  /**
   * Объединённые ячейки в области данных: по умолчанию ("reject") отказ — правка и перенос не должны терять структуру;
   * "ignore" читает такой лист как есть (значение остаётся в верхней левой ячейке) — для чтения «только посмотреть».
   */
  mergedCells?: "reject" | "ignore";
};
/** Таблица общих строк обычной книги умещается в память: так чтение быстрее запросов к диску в 10 раз. */
const MEMORY_STRINGS = { count: 500_000, chars: 16_000_000 };
const array = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];
const local = (name: string) => name.split(":").at(-1)!;
const child = (node: Node, name: string) =>
  node.children.find((c) => c.name === name);
const textOf = (node: Node): string =>
  node.name === "rPh"
    ? ""
    : node.name === "t"
      ? node.text
      : node.children.map(textOf).join("");

/** ZIP entries and shared strings stay on disk. RAM holds at most one XML chunk and its rows. */
/**
 * Дни от 1970-01-01 для серийного номера Excel. В системе 1900 Excel считает несуществующий
 * 29.02.1900 (номер 60), поэтому номера 1–59 сдвинуты на день относительно номеров от 61.
 */
export function excelDays(serial: number, date1904: boolean): number {
  if (date1904) return serial - 25569 + 1462;
  if (serial >= 1 && serial < 60) return serial - 25568;
  if (serial >= 60 && serial < 61)
    throw new Error("Дата 29.02.1900 в Excel не существует");
  return serial - 25569;
}

export class StreamingWorkbook {
  private entries = new Map<string, yauzl.Entry>();
  private strings?: DatabaseSync;
  /** Общие строки в памяти, пока их немного; иначе null и индекс на диске (`strings`). */
  private sharedMemory: string[] | null = null;
  private temp?: string;
  private closed = false;
  private date1904 = false;
  private styles: string[] = [];
  sheets: { name: string; entry: string }[] = [];
  dataStartsAt = 0;
  private merges: { start: number; end: number }[] = [];
  checkMerges(start: number) {
    this.dataStartsAt = start;
    if (
      this.hooks.mergedCells !== "ignore" &&
      this.merges.some((m) => m.end >= start)
    )
      throw new Error(
        "Объединённые ячейки данных требуют разделения в исходной книге",
      );
  }
  private constructor(
    private zip: yauzl.ZipFile,
    private hooks: WorkbookHooks,
  ) {}

  static async open(
    file: string,
    hooks: WorkbookHooks = {},
  ): Promise<StreamingWorkbook> {
    if (fs.statSync(file).size > 512 * 1024 * 1024)
      throw new Error("Потоковый XLSX: максимальный размер архива — 512 МБ");
    const zip = await new Promise<yauzl.ZipFile>((resolve, reject) =>
      yauzl.open(
        file,
        { lazyEntries: true, autoClose: false, strictFileNames: true },
        (e, z) =>
          e || !z
            ? reject(new Error("Повреждённый XLSX или зашифрованная книга"))
            : resolve(z),
      ),
    );
    const source = new StreamingWorkbook(zip, hooks);
    try {
      await new Promise<void>((resolve, reject) => {
        let expanded = 0;
        zip.on("error", reject);
        zip.on("entry", (entry: yauzl.Entry) => {
          expanded += entry.uncompressedSize;
          if (
            source.entries.has(entry.fileName) ||
            entry.generalPurposeBitFlag & 1 ||
            expanded > 4 * 1024 ** 3 ||
            source.entries.size >= 10000
          ) {
            reject(new Error("Небезопасный или слишком большой архив XLSX"));
            return;
          }
          source.entries.set(entry.fileName, entry);
          zip.readEntry();
        });
        zip.once("end", resolve);
        zip.readEntry();
      });
      await source.initialize();
      return source;
    } catch (e) {
      source.close();
      throw e;
    }
  }

  private check() {
    if (this.hooks.cancelled?.()) throw new Error("Операция отменена");
  }
  private async stream(name: string): Promise<fs.ReadStream> {
    this.check();
    const entry = this.entries.get(name);
    if (!entry) throw new Error("Повреждённый XLSX: отсутствует " + name);
    return new Promise((resolve, reject) =>
      this.zip.openReadStream(entry, (e, stream) =>
        e || !stream
          ? reject(new Error("Не удалось распаковать XLSX"))
          : resolve(stream as fs.ReadStream),
      ),
    );
  }
  private async xml(name: string) {
    const entry = this.entries.get(name);
    if (!entry || entry.uncompressedSize > 4 * 1024 * 1024)
      throw new Error("Повреждённые или слишком большие метаданные XLSX");
    const stream = await this.stream(name);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      this.check();
      chunks.push(chunk as Buffer);
    }
    const buffer = Buffer.concat(chunks);
    const text = new TextDecoder(
      buffer[0] === 0xff && buffer[1] === 0xfe ? "utf-16le" : "utf-8",
    ).decode(buffer);
    assertSafeXml(text);
    return new XMLParser({
      ignoreAttributes: false,
      removeNSPrefix: true,
      parseTagValue: false,
    }).parse(text);
  }
  private async initialize() {
    const book = await this.xml("xl/workbook.xml");
    const rels = await this.xml("xl/_rels/workbook.xml.rels");
    this.date1904 = ["1", "true"].includes(
      String(book.workbook?.workbookPr?.["@_date1904"]),
    );
    const relationships = array<{ [key: string]: string }>(
      rels.Relationships?.Relationship,
    );
    for (const sheet of array<Record<string, string>>(
      book.workbook?.sheets?.sheet,
    )) {
      const rel = relationships.find((r) => r["@_Id"] === sheet["@_id"]);
      if (
        !rel ||
        rel["@_TargetMode"] === "External" ||
        typeof rel["@_Target"] !== "string"
      )
        throw new Error("Некорректная ссылка листа XLSX");
      const entry = path.posix.normalize(
        rel["@_Target"].startsWith("/")
          ? rel["@_Target"].slice(1)
          : "xl/" + rel["@_Target"],
      );
      if (!entry.startsWith("xl/") || !this.entries.has(entry))
        throw new Error("Некорректный путь листа XLSX");
      this.sheets.push({ name: sheet["@_name"], entry });
    }
    if (this.entries.has("xl/styles.xml")) {
      const styles = (await this.xml("xl/styles.xml")).styleSheet;
      const formats = new Map(
        array<Record<string, string>>(styles?.numFmts?.numFmt).map((f) => [
          Number(f["@_numFmtId"]),
          f["@_formatCode"],
        ]),
      );
      this.styles = array<Record<string, string>>(styles?.cellXfs?.xf).map(
        (f) =>
          formats.get(Number(f["@_numFmtId"])) ??
          SSF.get_table()[Number(f["@_numFmtId"])] ??
          "General",
      );
    }
    if (this.entries.has("xl/sharedStrings.xml")) {
      const limit = this.hooks.memoryStrings ?? MEMORY_STRINGS;
      let memory: string[] | null = [];
      let chars = 0;
      let insert: ReturnType<DatabaseSync["prepare"]> | undefined;
      // Переход на диск: книга с огромной таблицей строк не должна занимать оперативную память.
      const spill = () => {
        this.temp = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-xlsx-"));
        this.strings = new DatabaseSync(path.join(this.temp, "strings.sqlite"));
        this.strings.exec(
          "PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-32768; CREATE TABLE strings(id INTEGER PRIMARY KEY,value TEXT NOT NULL)",
        );
        insert = this.strings.prepare("INSERT INTO strings VALUES(?,?)");
        this.strings.exec("BEGIN");
        memory!.forEach((value, i) => insert!.run(i, value));
        memory = null;
      };
      if (limit.count <= 0) spill();
      let id = 0;
      for await (const item of this.items("xl/sharedStrings.xml", "si")) {
        const text = decodeXstring(textOf(item));
        if (text.length > LIMITS.maxCell)
          throw new Error("Слишком длинное значение ячейки");
        if (memory) {
          memory.push(text);
          chars += text.length;
          if (memory.length > limit.count || chars > limit.chars) spill();
        } else insert!.run(id, text);
        id++;
        if (id % 2000 === 0) {
          this.check();
          await setImmediate();
        }
      }
      if (this.strings) this.strings.exec("COMMIT");
      else this.sharedMemory = memory;
    }
  }

  private async *items(name: string, tag: string): AsyncGenerator<Node> {
    const stream = await this.stream(name);
    const parser = new SaxesParser();
    let stack: Node[] = [];
    let depth = 0;
    let size = 0;
    let characters = 0;
    let queue: Node[] = [];
    let decoded = 0;
    let decoder: TextDecoder | undefined;
    parser.on("doctype", () => {
      throw new Error("DOCTYPE запрещён в XLSX");
    });
    parser.on("opentag", (t) => {
      if (++depth > 64) throw new Error("Слишком глубокий XML в XLSX");
      const name = local(t.name);
      if (name === tag || stack.length) {
        if (++size > 10000) throw new Error("Слишком сложная строка XLSX");
        const node: Node = {
          name,
          attrs: t.attributes as Record<string, string>,
          text: "",
          children: [],
        };
        stack.at(-1)?.children.push(node);
        stack.push(node);
      }
      if (tag === "row" && name === "mergeCell") {
        const range = String(t.attributes.ref ?? "").match(
          /^[A-Z]+(\d+):[A-Z]+(\d+)$/,
        );
        if (range) {
          if (this.merges.length >= 10000)
            throw new Error("Слишком много объединённых диапазонов XLSX");
          this.merges.push({ start: Number(range[1]), end: Number(range[2]) });
        }
        if (
          this.hooks.mergedCells !== "ignore" &&
          range &&
          Number(range[2]) >= this.dataStartsAt &&
          this.dataStartsAt > 0
        )
          throw new Error(
            "Объединённые ячейки данных требуют разделения в исходной книге",
          );
      }
    });
    const addText = (text: string) => {
      const node = stack.at(-1);
      if (node) {
        characters += text.length;
        if (
          characters >
          LIMITS.maxCell * (tag === "si" ? 1 : LIMITS.maxColumns)
        )
          throw new Error("Слишком длинная строка XLSX");
        node.text += text;
        if (node.text.length > LIMITS.maxCell)
          throw new Error("Слишком длинное значение ячейки");
      }
    };
    parser.on("text", addText);
    parser.on("cdata", addText);
    parser.on("closetag", () => {
      depth--;
      if (stack.length) {
        const node = stack.pop()!;
        if (!stack.length) {
          queue.push(node);
          size = 0;
          characters = 0;
        }
      }
    });
    try {
      for await (const chunk of stream) {
        this.check();
        const buffer = chunk as Buffer;
        decoder ??= new TextDecoder(
          buffer[0] === 0xff && buffer[1] === 0xfe ? "utf-16le" : "utf-8",
          { fatal: true },
        );
        parser.write(decoder.decode(buffer, { stream: true }));
        decoded += buffer.length;
        this.hooks.progress?.(
          "read",
          decoded,
          this.entries.get(name)!.uncompressedSize,
        );
        for (const node of queue) yield node;
        queue = [];
      }
      parser.write(decoder?.decode() ?? "").close();
      for (const node of queue) yield node;
    } finally {
      stream.destroy();
      stack = [];
    }
  }

  async *rows(
    sheetName: string,
  ): AsyncGenerator<{ cells: string[]; values: NativeCell[]; number: number; problem?: string }> {
    this.merges = [];
    this.dataStartsAt = 0;
    const sheet = this.sheets.find((s) => s.name === sheetName);
    if (!sheet) throw new Error("Лист не найден: " + sheetName);
    // Один запрос на блок вместо поячеечных чтений диска. Два блока ограничены по
    // сумме символов, чтобы случайные ссылки и длинные строки не раздували память.
    const lookup = this.strings?.prepare("SELECT id,value FROM strings WHERE id>=? AND id<? ORDER BY id");
    const blocks = new Map<number, Map<number, string>>();
    const sharedString = (index: number): string | undefined => {
      if (this.sharedMemory) return this.sharedMemory[index];
      if (!lookup) return undefined;
      const start = Math.floor(index / 4096) * 4096;
      let block = blocks.get(start);
      if (!block) {
        block = new Map();
        let chars = 0;
        for (const row of lookup.iterate(start, start + 4096) as Iterable<{ id: number; value: string }>) {
          block.set(row.id, row.value);
          chars += row.value.length;
          if (chars > 2_000_000) break;
        }
        if (blocks.size >= 2) blocks.delete(blocks.keys().next().value!);
        blocks.set(start, block);
      }
      if (block.has(index)) return block.get(index);
      // Блок с очень длинными строками мог обрезаться по бюджету; точечный запрос остаётся корректным.
      return (this.strings!.prepare("SELECT value FROM strings WHERE id=?").get(index) as {value:string}|undefined)?.value;
    };
    let previous = 0;
    for await (const row of this.items(sheet.entry, "row")) {
      const number = Number(row.attrs.r ?? previous + 1);
      if (
        !Number.isSafeInteger(number) ||
        number <= previous ||
        number > 1048576
      )
        throw new Error("Некорректный номер строки XLSX");
      previous = number;
      const cells: string[] = [];
      const values: NativeCell[] = [];
      let problem: string | undefined;
      for (const cell of row.children.filter((n) => n.name === "c")) {
        const ref = cell.attrs.r?.match(/^([A-Z]+)\d+$/)?.[1];
        let col = 0;
        if (ref) for (const c of ref) col = col * 26 + c.charCodeAt(0) - 64;
        else col = cells.length + 1;
        if (col > LIMITS.maxColumns) throw new Error("Лимит: 200 столбцов");
        while (cells.length < col) cells.push("");
        const value = child(cell, "v");
        let text = value?.text ?? "";
        const address = cell.attrs.r ?? `R${number}C${col}`;
        if (child(cell, "f") && !text) this.hooks.cellInfo?.({ sheet: sheetName, address, kind: value && cell.attrs.t === "str" ? "formula-empty" : "formula-no-cache", value: text });
        if (cell.attrs.t === "e" && text.trim()) this.hooks.cellInfo?.({ sheet: sheetName, address, kind: "excel-error", value: text.trim() });
        // Настоящая дата ячейки: редактор показывает ISO-текст, а книга при сохранении получает дату.
        let when: Date | undefined;
        if (child(cell, "f") && (!value || (!text && cell.attrs.t !== "str")))
          problem = `Формула без сохранённого результата (ячейка ${address}): откройте файл в Excel и сохраните его`;
        if (cell.attrs.t === "s") {
          const index = Number(text);
          const found =
            Number.isSafeInteger(index) && index >= 0
              ? sharedString(index)
              : undefined;
          if (found === undefined)
            throw new Error("Повреждённый индекс общей строки XLSX");
          text = found;
        } else if (cell.attrs.t === "inlineStr")
          text = decodeXstring(textOf(child(cell, "is") ?? cell));
        else if (cell.attrs.t === "str") text = decodeXstring(text);
        else if (cell.attrs.t === "e") {
          // Пометка «ошибка» без значения (так пишут некоторые выгрузки) — пустая ячейка: Excel показывает её пустой.
          // Настоящий код ошибки остаётся в тексте ячейки, а лист отклоняется, если не выбран режим «keep».
          text = text.trim();
          if (text && this.hooks.errorCells !== "keep")
            problem = `Ошибка формулы Excel: ${text} (ячейка ${address})`;
        }
        else if (cell.attrs.t === "b") text = text === "1" ? "true" : "false";
        else if (cell.attrs.t === "d" && text) {
          const date = new Date(text);
          if (!Number.isFinite(date.getTime()))
            throw new Error("Некорректная дата XLSX");
          text = date.toISOString();
          when = nativeDate(date, this.styles[Number(cell.attrs.s ?? 0)]);
        } else if (
          text &&
          SSF.is_date(this.styles[Number(cell.attrs.s ?? 0)] ?? "General") &&
          !["str", "inlineStr"].includes(cell.attrs.t)
        ) {
          const serial = Number(text);
          if (!Number.isFinite(serial))
            throw new Error("Некорректная дата XLSX");
          const date = new Date(
            Math.round(excelDays(serial, this.date1904) * 86400000),
          );
          if (!Number.isFinite(date.getTime()))
            throw new Error("Дата вне диапазона XLSX");
          text = date.toISOString();
          when = nativeDate(date, this.styles[Number(cell.attrs.s ?? 0)]);
        }
        if (text.length > LIMITS.maxCell)
          throw new Error("Слишком длинное значение ячейки");
        cells[col - 1] = text;
        values[col - 1] = when
          ? when
          : cell.attrs.t === "b"
            ? text === "true"
            : (!cell.attrs.t || cell.attrs.t === "n") && text !== "" && Number.isFinite(Number(text))
              ? Number(text)
              : text;
      }
      yield { cells, values, number, problem };
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.strings?.close();
    this.sharedMemory = null;
    this.zip.close();
    if (!this.temp) return;
    try {
      fs.rmSync(this.temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {
      /* Индекс строк ещё держит антивирус: книга уже прочитана, отказ уборки не должен отменить результат. */
    }
  }
}
