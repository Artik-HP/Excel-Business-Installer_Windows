import fs from "node:fs";
import fsp from "node:fs/promises";
import {
  type Encoding,
  type EncodingChoice,
  resolveEncoding,
  encodeText,
} from "./encoding.js";

// CSV/TSV/TXT: RFC 4180 с терпимостью к «грязным» файлам. Все значения остаются строками —
// ведущие нули артикулов и штрихкодов сохраняются.
export type CsvReadOptions = {
  encoding?: EncodingChoice;
  /** "auto" или один символ-разделитель. */
  delimiter?: string;
  skipEmptyRows?: boolean;
};
export const delimiterCandidates = [";", ",", "\t", "|"] as const;

/** Выбор разделителя по первым строкам: нужен тот, что даёт одинаковое число полей в строках. */
export function detectDelimiter(text: string): string {
  const lines: Record<string, number[]> = {};
  for (const d of delimiterCandidates) lines[d] = [];
  const fresh = () =>
    Object.fromEntries(delimiterCandidates.map((d) => [d, 0])) as Record<
      string,
      number
    >;
  let inQuotes = false;
  let counts = fresh();
  let sawContent = false;
  let rows = 0;
  for (let i = 0; i < text.length && rows < 40; i++) {
    const c = text[i];
    if (c === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (c === "\n" || c === "\r")) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      if (sawContent) {
        for (const d of delimiterCandidates) lines[d].push(counts[d]);
        rows++;
      }
      counts = fresh();
      sawContent = false;
    } else if (!inQuotes) {
      sawContent = true;
      if (c in counts) counts[c]++;
    }
  }
  if (sawContent && rows < 40)
    for (const d of delimiterCandidates) lines[d].push(counts[d]);
  let best = ",";
  let bestScore = 0;
  for (const d of delimiterCandidates) {
    const values = lines[d];
    if (!values.length) continue;
    const frequency = new Map<number, number>();
    for (const v of values) frequency.set(v, (frequency.get(v) ?? 0) + 1);
    let mode = 0;
    let modeLines = 0;
    for (const [v, n] of frequency)
      if (v > 0 && n > modeLines) {
        mode = v;
        modeLines = n;
      }
    if (!mode) continue;
    // Согласованность важнее количества: десятичная запятая («1,5») даёт нестабильные счётчики.
    const score = (modeLines / values.length) * 1000 + Math.min(mode, 100);
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

/** Потоковый разбор: push() можно вызывать кусками произвольного размера. */
export class CsvParser {
  private field = "";
  private row: string[] = [];
  private state: "start" | "plain" | "quoted" | "afterQuote" = "start";
  private skipLf = false;
  private any = false;
  constructor(
    private delimiter: string,
    private onRow: (row: string[]) => void,
    private skipEmpty = true,
  ) {
    if (delimiter.length !== 1) throw new Error("Разделитель — один символ");
  }
  private endField() {
    this.row.push(this.field);
    this.field = "";
    this.state = "start";
    this.any = true;
  }
  private endRow() {
    this.endField();
    const empty = this.row.length === 1 && this.row[0] === "";
    const row = this.row;
    this.row = [];
    this.any = false;
    if (!(empty && this.skipEmpty)) this.onRow(row);
  }
  push(chunk: string) {
    const delimiter = this.delimiter;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (this.skipLf) {
        this.skipLf = false;
        if (c === "\n") continue;
      }
      switch (this.state) {
        case "quoted":
          if (c === '"') this.state = "afterQuote";
          else this.field += c;
          break;
        case "afterQuote":
          if (c === '"') {
            this.field += '"';
            this.state = "quoted";
          } else if (c === delimiter) this.endField();
          else if (c === "\n") this.endRow();
          else if (c === "\r") {
            this.skipLf = true;
            this.endRow();
          } else {
            this.field += c; // «"abc"def» → abcdef (терпимо)
            this.state = "plain";
          }
          break;
        default: // start | plain
          if (c === delimiter) this.endField();
          else if (c === "\n") this.endRow();
          else if (c === "\r") {
            this.skipLf = true;
            this.endRow();
          } else if (c === '"' && this.state === "start") {
            this.state = "quoted";
            this.any = true;
          } else {
            this.field += c;
            this.state = "plain";
            this.any = true;
          }
      }
    }
  }
  end() {
    // Незакрытая кавычка: остаток считается значением последнего поля.
    if (this.state === "quoted") this.state = "plain";
    if (this.any || this.field !== "" || this.row.length) this.endRow();
  }
}

export function parseCsv(
  text: string,
  delimiter: string,
  skipEmpty = true,
): string[][] {
  const rows: string[][] = [];
  const parser = new CsvParser(delimiter, (r) => rows.push(r), skipEmpty);
  parser.push(text);
  parser.end();
  return rows;
}

export type CsvFileInfo = {
  encoding: Encoding;
  bom: boolean;
  delimiter: string;
};

/** Определяет кодировку и разделитель по началу файла (первые 256 КБ). */
export async function sniffCsv(
  file: string,
  options: CsvReadOptions = {},
): Promise<CsvFileInfo> {
  const handle = await fsp.open(file, "r");
  try {
    const buffer = Buffer.alloc(256 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const sample = buffer.subarray(0, bytesRead);
    const detected = resolveEncoding(options.encoding, sample);
    let delimiter =
      options.delimiter && options.delimiter !== "auto"
        ? options.delimiter
        : "";
    if (!delimiter) {
      const text = new TextDecoder(detected.encoding).decode(sample, {
        stream: true,
      });
      delimiter = detectDelimiter(text);
    }
    return { ...detected, delimiter };
  } finally {
    await handle.close();
  }
}

/** Потоковое чтение строк. Память — размер одного куска, а не файла. */
export async function* readCsvRows(
  file: string,
  options: CsvReadOptions = {},
  info?: CsvFileInfo,
): AsyncGenerator<string[]> {
  const meta = info ?? (await sniffCsv(file, options));
  const decoder = new TextDecoder(meta.encoding);
  const buffered: string[][] = [];
  const parser = new CsvParser(
    meta.delimiter,
    (row) => buffered.push(row),
    options.skipEmptyRows ?? true,
  );
  const stream = fs.createReadStream(file, { highWaterMark: 1 << 20 });
  for await (const chunk of stream) {
    parser.push(decoder.decode(chunk as Buffer, { stream: true }));
    if (buffered.length) {
      const rows = buffered.splice(0, buffered.length);
      for (const row of rows) yield row;
    }
  }
  parser.push(decoder.decode());
  parser.end();
  for (const row of buffered.splice(0, buffered.length)) yield row;
}

// ---------- запись ----------

/**
 * Защита от CSV/Formula Injection: ячейка, начинающаяся с = + - @ (а также TAB/CR), может быть
 * исполнена Excel как формула. Обычные числа ("-5,5", "+7") не меняются.
 */
export function neutralizeFormula(value: string): string {
  if (!value) return value;
  const first = value[0];
  if (!"=+-@\t\r".includes(first)) return value;
  if (/^[+-]?\d+([.,]\d+)?$/.test(value)) return value;
  return "'" + value;
}
/** Настройка «Десятичный разделитель в текстовых выгрузках»: автоматически, запятая или точка. */
export type DecimalSetting = "auto" | "comma" | "dot";
export const decimalSettings: readonly DecimalSetting[] = [
  "auto",
  "comma",
  "dot",
];
/** Значение из настроек; неизвестное или отсутствующее (старые базы) означает «автоматически». */
export const parseDecimalSetting = (value: unknown): DecimalSetting =>
  decimalSettings.includes(value as DecimalSetting)
    ? (value as DecimalSetting)
    : "auto";
/**
 * Какой десятичный разделитель писать в числовые ячейки. Автоматически: запятая при разделителе «;» — так
 * русскоязычный Excel читает CSV (точка превращала «10.5» в дату или текст), иначе точка, чтобы запятая
 * не путалась с разделителем столбцов; TSV и другие разделители остаются машиночитаемыми. Явный выбор
 * пользователя имеет приоритет.
 */
export function resolveDecimal(
  setting: DecimalSetting | undefined,
  delimiter: string,
): "." | "," {
  if (setting === "comma") return ",";
  if (setting === "dot") return ".";
  return delimiter === ";" ? "," : ".";
}
export type CsvWriteOptions = {
  delimiter?: string;
  encoding?: Encoding;
  bom?: boolean;
  eol?: "\r\n" | "\n";
  /** По умолчанию включено. */
  neutralize?: boolean;
  /** Десятичный разделитель чисел (не строк): запятая — для Excel с русскими настройками. */
  decimal?: "." | ",";
};
export function csvLine(
  cells: (string | number | boolean | null | undefined)[],
  delimiter: string,
  neutralize: boolean,
  decimal: "." | "," = ".",
): string {
  return cells
    .map((cell) => {
      let s = cell === null || cell === undefined ? "" : String(cell);
      // Десятичная запятая нужна числам, а не тексту: артикулы, названия и строки таблиц остаются как есть.
      if (decimal === "," && typeof cell === "number") s = s.replace(".", ",");
      if (neutralize && typeof cell !== "number") s = neutralizeFormula(s);
      return s.includes(delimiter) ||
        s.includes('"') ||
        s.includes("\n") ||
        s.includes("\r") ||
        s.startsWith(" ") ||
        s.endsWith(" ")
        ? '"' + s.replaceAll('"', '""') + '"'
        : s;
    })
    .join(delimiter);
}
/** Потоковая запись: write() накапливает блок и сбрасывает на диск с учётом обратного давления. */
export class CsvWriter {
  private stream: fs.WriteStream;
  private block: string[] = [];
  private size = 0;
  private delimiter: string;
  private neutralize: boolean;
  private decimal: "." | ",";
  private eol: string;
  private encoding: Encoding;
  private first = true;
  private bom: boolean;
  constructor(file: string, options: CsvWriteOptions = {}) {
    this.stream = fs.createWriteStream(file);
    this.delimiter = options.delimiter ?? ";";
    this.neutralize = options.neutralize ?? true;
    this.decimal = options.decimal ?? ".";
    this.eol = options.eol ?? "\r\n";
    this.encoding = options.encoding ?? "utf-8";
    this.bom = options.bom ?? this.encoding === "utf-8";
  }
  async write(cells: (string | number | boolean | null | undefined)[]) {
    const line = csvLine(cells, this.delimiter, this.neutralize, this.decimal) + this.eol;
    this.block.push(line);
    this.size += line.length;
    if (this.size >= 1 << 20) await this.flush();
  }
  async flush() {
    if (!this.block.length) return;
    const data = encodeText(
      this.block.join(""),
      this.encoding,
      this.first && this.bom,
    );
    this.first = false;
    this.block = [];
    this.size = 0;
    if (!this.stream.write(data))
      await new Promise<void>((resolve) => this.stream.once("drain", resolve));
  }
  async close() {
    await this.flush();
    if (this.first && this.bom)
      this.stream.write(encodeText("", this.encoding, true));
    await new Promise<void>((resolve, reject) => {
      this.stream.once("error", reject);
      this.stream.end(resolve);
    });
  }
  /** Прервать запись и закрыть поток (файл удаляет вызывающий код). */
  async abort() {
    if(this.stream.closed)return;
    await new Promise<void>((resolve)=>{this.stream.once("close",resolve);this.stream.destroy();});
  }
}
