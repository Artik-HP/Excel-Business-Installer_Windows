import yauzl from "yauzl";
import { XMLParser } from "fast-xml-parser";
import { LIMITS } from "./sheet.js";
import { assertSafeXml } from "./xml.js";

// ODS (OpenDocument): zip с content.xml. Читаются значения и текст; формат ячеек не переносится.
const MAX_CONTENT = 200 * 1024 * 1024;
const MAX_REPEAT_COLUMNS = 200;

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
      out += " ".repeat(Math.min(Number(attrOf(node, "text:c") ?? 1), 100));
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
export async function readOdsTables(data: Buffer): Promise<OdsTable[]> {
  const xml = await readContent(data);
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
  const tables: OdsTable[] = [];
  const findTables = (items: Item[]) => {
    for (const item of items) {
      if ("table:table" in item) {
        tables.push(readTable(item));
        continue;
      }
      for (const key of Object.keys(item))
        if (key !== ":@" && Array.isArray(item[key]))
          findTables(item[key] as Item[]);
    }
  };
  findTables(doc);
  if (!tables.length) throw new Error("В ODS нет листов");
  return tables;
}
function readTable(table: Item): OdsTable {
  const name = attrOf(table, "table:name") ?? "Лист";
  const matrix: string[][] = [];
  const rows: Item[] = [];
  const collectRows = (items: Item[]) => {
    for (const item of items) {
      if ("table:table-row" in item) rows.push(item);
      else if ("table:table-header-rows" in item)
        collectRows(item["table:table-header-rows"] as Item[]);
      else if ("table:table-row-group" in item)
        collectRows(item["table:table-row-group"] as Item[]);
    }
  };
  collectRows(table["table:table"] as Item[]);
  for (const row of rows) {
    const line: string[] = [];
    for (const cell of row["table:table-row"] as Item[]) {
      const isCell = "table:table-cell" in cell;
      const isCovered = "table:covered-table-cell" in cell;
      if (!isCell && !isCovered) continue;
      const repeat = Math.min(
        Number(attrOf(cell, "table:number-columns-repeated") ?? 1),
        MAX_REPEAT_COLUMNS,
      );
      const value = isCell ? cellText(cell) : "";
      for (let i = 0; i < repeat; i++) line.push(value);
      if (line.length > LIMITS.maxColumns + MAX_REPEAT_COLUMNS) break;
    }
    // убираем «хвост» пустых ячеек, который ODS растягивает до конца листа
    while (line.length && !line[line.length - 1]) line.pop();
    const repeatRows = Number(attrOf(row, "table:number-rows-repeated") ?? 1);
    const blank = !line.length;
    const times = blank ? 1 : Math.min(repeatRows, LIMITS.maxRows);
    for (let i = 0; i < times; i++) matrix.push(line);
    if (matrix.length > LIMITS.maxRows + 100)
      throw new Error(`Лимит: ${LIMITS.maxRows} строк данных`);
  }
  while (matrix.length && !matrix[matrix.length - 1].length) matrix.pop();
  return { name, matrix };
}
