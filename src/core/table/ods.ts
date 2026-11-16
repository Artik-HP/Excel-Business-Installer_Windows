import yauzl from "yauzl";
import { XMLParser } from "fast-xml-parser";
import { LIMITS } from "./sheet.js";
import { assertSafeXml } from "./xml.js";
import { setImmediate } from "node:timers/promises";

// ODS (OpenDocument): zip с content.xml. Читаются значения и текст; формат ячеек не переносится.
const MAX_CONTENT = 200 * 1024 * 1024;
const MAX_REPEAT_COLUMNS = 200;
// Semantic expansion is separate from ZIP/XML byte limits. Charge the whole book
// before retaining repeated rows; buildSheet later copies their cells.
const BOOK_LIMITS = { sheets: 64, rows: 250_000, cells: 2_000_000, text: 50_000_000 };
// Title and header rows of each sheet are not data rows: same slack as the CSV reader.
const SHEET_ROW_ALLOWANCE = LIMITS.headerScanRows + 1;
type Budget = { sheets: number; rows: number; cells: number; text: number };
function reserve(budget: Budget, key: keyof Budget, amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > BOOK_LIMITS[key] - budget[key])
    throw new Error(`Лимит книги ODS: ${BOOK_LIMITS[key]} ${key === "sheets" ? "листов" : key === "rows" ? "суммарных строк" : key === "cells" ? "суммарных ячеек" : "символов"}`);
  budget[key] += amount;
}
function repetition(item: Item, name: string): number {
  const raw = String(attrOf(item, name) ?? "1");
  const count = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(count) || count < 1)
    throw new Error("Некорректное число повторений в ODS");
  return count;
}

async function readContent(data: Buffer): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    yauzl.fromBuffer(data, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) return reject(new Error("Повреждённый ODS"));
      let count = 0;
      let total = 0;
      zip.on("error", reject);
      zip.on("end", () => reject(new Error("В ODS нет content.xml")));
      zip.on("entry", (entry: yauzl.Entry) => {
        count++;
        total += entry.uncompressedSize;
        if (count > 10000 || total > MAX_CONTENT * 2) {
          zip.close();
          return reject(
            new Error("Превышен безопасный размер распакованной книги"),
          );
        }
        if (entry.fileName !== "content.xml") return zip.readEntry();
        if (entry.uncompressedSize > MAX_CONTENT) {
          zip.close();
          return reject(new Error("Слишком большой content.xml"));
        }
        zip.openReadStream(entry, (err, stream) => {
          if (err || !stream) return reject(new Error("Повреждённый ODS"));
          const chunks: Buffer[] = [];
          let size = 0;
          stream.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_CONTENT) {
              stream.destroy();
              zip.close();
              reject(new Error("Слишком большой content.xml"));
            } else chunks.push(chunk);
          });
          stream.on("end", () => {
            zip.close();
            resolve(Buffer.concat(chunks).toString("utf8"));
          });
          stream.on("error", reject);
        });
      });
      zip.readEntry();
    });
  });
}

type Item = Record<string, unknown>;
const children = (item: Item, tag: string): Item[] =>
  (Array.isArray(item[tag]) ? (item[tag] as Item[]) : []) as Item[];
const attrOf = (item: Item, name: string): string | undefined => {
  const attrs = item[":@"] as Record<string, string> | undefined;
  return attrs?.["@_" + name];
};
function paragraphText(nodes: Item[]): string {
  let out = "";
  for (const node of nodes) {
    if ("#text" in node) out += String(node["#text"]);
    else if ("text:s" in node)
      out += " ".repeat(Math.min(repetition(node, "text:c"), 100));
    else if ("text:tab" in node) out += "\t";
    else if ("text:line-break" in node) out += "\n";
    else {
      const key = Object.keys(node).find((k) => k !== ":@");
      if (key) out += paragraphText(children(node, key));
    }
  }
  return out;
}
function cellText(cell: Item): string {
  const type = attrOf(cell, "office:value-type");
  if (type === "float" || type === "currency" || type === "percentage") {
    const value = attrOf(cell, "office:value");
    if (value !== undefined) return value;
  }
  if (type === "date") return attrOf(cell, "office:date-value") ?? "";
  if (type === "boolean") return attrOf(cell, "office:boolean-value") ?? "";
  const content = (cell["table:table-cell"] as Item[] | undefined) ?? [];
  return content
    .filter((n) => "text:p" in n)
    .map((p) => paragraphText(children(p, "text:p")))
    .join("\n");
}

export type OdsTable = { name: string; matrix: string[][] };
export async function readOdsTables(data: Buffer, options: { cancelled?: () => boolean } = {}): Promise<OdsTable[]> {
  const check = () => { if (options.cancelled?.()) throw new Error("Операция отменена"); };
  check();
  const xml = await readContent(data);
  check();
  assertSafeXml(xml);
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    preserveOrder: true,
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: false,
    processEntities: true,
  });
  const doc = parser.parse(xml) as Item[];
  const budget: Budget = { sheets: 0, rows: 0, cells: 0, text: 0 };
  let work = 0;
  const tick = async () => {
    check();
    if (++work % 1024 === 0) { await setImmediate(); check(); }
  };
  const tables: OdsTable[] = [];
  const findTables = async (items: Item[]): Promise<void> => {
    for (const item of items) {
      await tick();
      if ("table:table" in item) {
        reserve(budget, "sheets", 1);
        tables.push(await readTable(item, budget, tick));
        continue;
      }
      for (const key of Object.keys(item))
        if (key !== ":@" && Array.isArray(item[key]))
          await findTables(item[key] as Item[]);
    }
  };
  await findTables(doc);
  if (!tables.length) throw new Error("В ODS нет листов");
  return tables;
}
async function readTable(table: Item, budget: Budget, tick: () => Promise<void>): Promise<OdsTable> {
  const name = attrOf(table, "table:name") ?? "Лист";
  const matrix: string[][] = [];
  let width = 0;
  function* collectRows(items: Item[]): Generator<Item> {
    for (const item of items) {
      if ("table:table-row" in item) yield item;
      else if ("table:table-header-rows" in item)
        yield* collectRows(item["table:table-header-rows"] as Item[]);
      else if ("table:table-row-group" in item)
        yield* collectRows(item["table:table-row-group"] as Item[]);
    }
  }
  for (const row of collectRows(table["table:table"] as Item[])) {
    await tick();
    const line: string[] = [];
    for (const cell of row["table:table-row"] as Item[]) {
      const isCell = "table:table-cell" in cell;
      const isCovered = "table:covered-table-cell" in cell;
      if (!isCell && !isCovered) continue;
      const declaredRepeat = repetition(cell, "table:number-columns-repeated");
      const value = isCell ? cellText(cell) : "";
      if (value.length > LIMITS.maxCell) throw new Error(`Лимит: ${LIMITS.maxCell} символов в ячейке`);
      if (value && declaredRepeat > LIMITS.maxColumns - line.length)
        throw new Error(`Лимит: ${LIMITS.maxColumns} столбцов`);
      const repeat = Math.min(declaredRepeat, MAX_REPEAT_COLUMNS);
      for (let i = 0; i < repeat; i++) line.push(value);
      if (line.length > LIMITS.maxColumns + MAX_REPEAT_COLUMNS) break;
    }
    // убираем «хвост» пустых ячеек, который ODS растягивает до конца листа
    while (line.length && !line[line.length - 1]) line.pop();
    const repeatRows = repetition(row, "table:number-rows-repeated");
    const blank = !line.length;
    const times = blank ? 1 : repeatRows;
    if (times > LIMITS.maxRows + SHEET_ROW_ALLOWANCE - matrix.length)
      throw new Error(`Лимит: ${LIMITS.maxRows} строк данных`);
    // Only rows past the sheet's allowance are charged; cells below still count every row.
    const charged = (rows: number) => Math.max(0, rows - SHEET_ROW_ALLOWANCE);
    reserve(budget, "rows", charged(matrix.length + times) - charged(matrix.length));
    // buildSheet pads all rows to the widest one, including previously read rows.
    const nextWidth = Math.max(width, line.length);
    reserve(budget, "cells", times * nextWidth + matrix.length * (nextWidth - width));
    width = nextWidth;
    reserve(budget, "text", times * line.reduce((sum, value) => sum + value.length, 0));
    for (let i = 0; i < times; i++) { matrix.push(line); await tick(); }
  }
  while (matrix.length && !matrix[matrix.length - 1].length) matrix.pop();
  return { name, matrix };
}
