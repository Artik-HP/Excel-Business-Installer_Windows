import path from "node:path";
import JSZip from "jszip";
import { SaxesParser } from "saxes";
import type { ExcelSheet } from "../../shared/contracts.js";
import {
  excelSerial,
  nativeRows,
  type NativeCell,
} from "../table/cell-values.js";

const MAX_BYTES = 100 * 1024 * 1024;
const MAIN = new Set([
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  "http://purl.oclc.org/ooxml/spreadsheetml/main",
]);
const REL = "http://schemas.openxmlformats.org/package/2006/relationships";
type Element = {
  name: string;
  local: string;
  uri: string;
  attrs: Record<string, string>;
  relationship?: string;
  start: number;
  openEnd: number;
  closeStart: number;
  end: number;
  selfClosing: boolean;
  children: Element[];
};
type Patch = { start: number; end: number; text: string };
type Address = { row: number; col: number };
type Range = { first: Address; last: Address };
type Edit = Address & { value: NativeCell };

// Keep source offsets: serializing a parsed XML tree would rewrite untouched cells.
function parse(xml: string): Element {
  const parser = new SaxesParser({ xmlns: true });
  const stack: Element[] = [];
  let root: Element | undefined;
  let start = 0;
  let count = 0;
  parser.on("xmldecl", (decl) => {
    if (decl.encoding && !/^utf-?8$/i.test(decl.encoding))
      throw new Error("Поддерживается только XML XLSX в кодировке UTF-8");
  });
  parser.on("doctype", () => {
    throw new Error("DOCTYPE в XLSX не поддерживается");
  });
  parser.on("error", () => {
    throw new Error("Повреждённый XML XLSX");
  });
  parser.on("opentagstart", () => {
    start = xml.lastIndexOf("<", parser.position - 1);
  });
  parser.on("opentag", (tag) => {
    if (stack.length >= 128 || ++count > 1_000_000)
      throw new Error("Слишком сложный XML XLSX");
    const node: Element = {
      name: tag.name,
      local: tag.local,
      uri: tag.uri,
      attrs: Object.fromEntries(
        Object.values(tag.attributes).map((a) => [a.name, a.value]),
      ),
      relationship: Object.values(tag.attributes).find(
        (a) =>
          a.local === "id" &&
          /^(http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006|http:\/\/purl\.oclc\.org\/ooxml)\/relationships$/.test(
            a.uri,
          ),
      )?.value,
      start,
      openEnd: parser.position,
      closeStart: parser.position,
      end: parser.position,
      selfClosing: tag.isSelfClosing,
      children: [],
    };
    if (stack.length) stack.at(-1)!.children.push(node);
    else root = node;
    stack.push(node);
  });
  parser.on("closetag", () => {
    const node = stack.pop()!;
    node.end = parser.position;
    node.closeStart = node.selfClosing
      ? node.openEnd
      : xml.lastIndexOf("</", node.end - 1);
  });
  parser.write(xml).close();
  if (!root) throw new Error("Отсутствует XML XLSX");
  return root;
}
const children = (node: Element, name: string) =>
  node.children.filter((c) => c.local === name && c.uri === node.uri);
function one(node: Element, name: string): Element | undefined {
  const found = children(node, name);
  if (found.length > 1) throw new Error("Повторяющийся элемент XLSX: " + name);
  return found[0];
}
function rootIs(node: Element, name: string) {
  if (node.local !== name || !MAIN.has(node.uri))
    throw new Error("Неподдерживаемая структура XML XLSX");
}
function patch(xml: string, edits: Patch[]): string {
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  const result: string[] = [];
  let cursor = 0;
  for (const edit of edits) {
    if (edit.start < cursor) throw new Error("Пересекающиеся правки XML XLSX");
    result.push(xml.slice(cursor, edit.start), edit.text);
    cursor = edit.end;
  }
  result.push(xml.slice(cursor));
  return result.join("");
}
function attribute(tag: string, name: string, value?: string): string {
  let found = false;
  const result = tag.replace(
    /\s+([\w:.-]+)\s*=\s*("[^"]*"|'[^']*')/g,
    (part, key: string) => {
      if (key !== name) return part;
      found = true;
      return value === undefined ? "" : ` ${name}="${value}"`;
    },
  );
  return found || value === undefined
    ? result
    : result.replace(/\/?>(\s*)$/, (end) => ` ${name}="${value}"` + end);
}
function address(ref: string): Address {
  const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(ref);
  if (!match) throw new Error("Некорректный адрес ячейки XLSX");
  let col = 0;
  for (const c of match[1]) col = col * 26 + c.charCodeAt(0) - 64;
  const row = Number(match[2]);
  if (col > 16384 || row > 1048576)
    throw new Error("Адрес вне границ листа XLSX");
  return { row, col };
}
function column(col: number): string {
  let result = "";
  for (; col; col = Math.floor((col - 1) / 26))
    result = String.fromCharCode(65 + ((col - 1) % 26)) + result;
  return result;
}
const refOf = (a: Address) => column(a.col) + a.row;
function range(ref: string): Range {
  const parts = ref.split(":");
  if (parts.length > 2) throw new Error("Некорректный диапазон XLSX");
  const first = address(parts[0]),
    last = address(parts.at(-1)!);
  if (first.row > last.row || first.col > last.col)
    throw new Error("Некорректный диапазон XLSX");
  return { first, last };
}
const inside = (a: Address, r: Range) =>
  a.row >= r.first.row &&
  a.row <= r.last.row &&
  a.col >= r.first.col &&
  a.col <= r.last.col;
const sameValue = (a: NativeCell | undefined, b: NativeCell | undefined) =>
  a instanceof Date && b instanceof Date
    ? a.getTime() === b.getTime()
    : a === b;

function changes(before: ExcelSheet, after: ExcelSheet): Edit[] {
  const header = before.headerRow ?? 1;
  if (
    !Number.isSafeInteger(header) ||
    header < 1 ||
    header > 1048576 ||
    header !== (after.headerRow ?? 1) ||
    before.rows.length !== after.rows.length
  )
    throw new Error(
      "Изменение структуры строк или строки заголовков XLSX запрещено",
    );
  if (
    after.headers.length < before.headers.length ||
    after.headers.length > 16384 ||
    before.headers.some((h, i) => h !== after.headers[i])
  )
    throw new Error(
      "Удаление, перестановка и переименование существующих столбцов XLSX запрещены",
    );
  if (
    after.headers
      .slice(before.headers.length)
      .some(
        (h, i) => !h || after.headers.indexOf(h) !== before.headers.length + i,
      )
  )
    throw new Error(
      "Новые столбцы XLSX должны иметь уникальные непустые заголовки",
    );
  const numbers = (sheet: ExcelSheet) => {
    const result = sheet.rowNumbers ?? sheet.rows.map((_, i) => header + i + 1);
    if (
      result.length !== sheet.rows.length ||
      result.some(
        (n, i) =>
          !Number.isSafeInteger(n) ||
          n <= (i ? result[i - 1] : header) ||
          n > 1048576,
      )
    )
      throw new Error(
        "Некорректные физические номера строк XLSX или перестановка строк",
      );
    if (sheet.rows.some((row) => row.length > sheet.headers.length))
      throw new Error("Ячейки за пределами столбцов XLSX не поддерживаются");
    return result;
  };
  const oldNumbers = numbers(before),
    newNumbers = numbers(after);
  if (oldNumbers.some((n, i) => n !== newNumbers[i]))
    throw new Error(
      "Удаление, добавление и перестановка физических строк XLSX запрещены",
    );
  const oldValues = nativeRows(before),
    newValues = nativeRows(after);
  const edits: Edit[] = after.headers
    .slice(before.headers.length)
    .map((value, i) => ({
      row: header,
      col: before.headers.length + i + 1,
      value,
    }));
  newValues.forEach((row, i) => {
    for (let c = 0; c < after.headers.length; c++) {
      const old = oldValues[i][c] ?? "",
        value = row[c] ?? "";
      if (!sameValue(old, value))
        edits.push({ row: oldNumbers[i], col: c + 1, value });
    }
  });
  return edits;
}

// JSZip checks metadata before inflation. Streaming adds an actual-output bound,
// including malicious ZIPs whose declared uncompressed size is understated.
async function archive(source: Buffer) {
  if (source.length > MAX_BYTES)
    throw new Error("Максимальный размер XLSX — 100 МБ");
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(source, { createFolders: false });
  } catch {
    throw new Error("Повреждённый или зашифрованный архив XLSX");
  }
  let total = 0;
  const sizes = new Map<string, number>();
  for (const entry of Object.values(zip.files)) {
    const internal = entry as JSZip.JSZipObject & {
      _data?: { uncompressedSize?: number; compression?: { magic?: string } };
      unsafeOriginalName?: string;
    };
    let size = internal._data?.uncompressedSize;
    // JSZip normalizes zero-length entries (including signature origins) to
    // Promise<""> instead of retaining their CompressedObject metadata.
    if (size === undefined && internal._data instanceof Promise) {
      const empty: unknown = await internal._data;
      if (empty === "") size = 0;
    }
    if (entry.dir && size === undefined) continue;
    if (
      !Number.isSafeInteger(size) ||
      size! < 0 ||
      (total += size!) > MAX_BYTES ||
      (internal.unsafeOriginalName !== undefined &&
        internal.unsafeOriginalName !== entry.name)
    )
      throw new Error(
        "Небезопасный архив XLSX или распакованный размер больше 100 МБ",
      );
    sizes.set(entry.name, size!);
    // Reuse untouched compressed payloads even when their original methods differ.
    entry.options.compression =
      internal._data?.compression?.magic === "\x08\x00" ? "DEFLATE" : "STORE";
  }
  if (Object.keys(zip.files).length > 10000)
    throw new Error("Слишком много частей в архиве XLSX");
  const read = async (name: string): Promise<string> => {
    const entry = zip.file(name),
      size = sizes.get(name);
    if (!entry || size === undefined)
      throw new Error("Отсутствует часть XLSX: " + name);
    const data = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let length = 0;
      // The public runtime API is present in JSZip 3.10; its object typings omit it.
      const stream = (
        entry as JSZip.JSZipObject & {
          internalStream(type: "nodebuffer"): JSZip.JSZipStreamHelper<Buffer>;
        }
      ).internalStream("nodebuffer");
      stream.on("data", (chunk: Buffer) => {
        length += chunk.length;
        if (length > size) {
          stream.pause();
          reject(new Error("Распакованный размер XLSX превышает заявленный"));
        } else chunks.push(chunk);
      });
      stream.on("error", () =>
        reject(new Error("Не удалось распаковать часть XLSX")),
      );
      stream.on("end", () =>
        length === size
          ? resolve(Buffer.concat(chunks))
          : reject(new Error("Некорректный размер части XLSX")),
      );
      stream.resume();
    });
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        data,
      );
    } catch {
      throw new Error("Поддерживается только XML XLSX в кодировке UTF-8");
    }
  };
  return { zip, read, sizes, total };
}
function target(base: string, rel: Element): string {
  const raw = rel.attrs.Target;
  if (!raw || rel.attrs.TargetMode === "External" || /[\\?#%]/.test(raw))
    throw new Error("Неподдерживаемая ссылка части XLSX");
  const name = path.posix.normalize(
    raw.startsWith("/")
      ? raw.slice(1)
      : path.posix.join(path.posix.dirname(base), raw),
  );
  if (!name.startsWith("xl/")) throw new Error("Недопустимый путь части XLSX");
  return name;
}
function relationships(xml: string): Map<string, Element> {
  const root = parse(xml);
  if (root.local !== "Relationships" || root.uri !== REL)
    throw new Error("Некорректные связи XLSX");
  const result = new Map<string, Element>();
  for (const node of children(root, "Relationship")) {
    if (!node.attrs.Id || result.has(node.attrs.Id))
      throw new Error("Повторяющаяся связь XLSX");
    result.set(node.attrs.Id, node);
  }
  return result;
}
const relsPath = (file: string) =>
  path.posix.join(
    path.posix.dirname(file),
    "_rels",
    path.posix.basename(file) + ".rels",
  );

async function rejectSignatures(
  zip: JSZip,
  read: (name: string) => Promise<string>,
) {
  const reject = () => {
    throw new Error(
      "Книга XLSX содержит цифровую подпись: сохранение изменений запрещено",
    );
  };
  if (
    Object.keys(zip.files).some((name) => /^_xmlsignatures(?:\/|$)/i.test(name))
  )
    reject();
  // OPC permits a custom origin/signature path; filenames alone are insufficient.
  const types = parse(await read("[Content_Types].xml"));
  if (
    types.local !== "Types" ||
    types.uri !== "http://schemas.openxmlformats.org/package/2006/content-types"
  )
    throw new Error("Некорректные типы частей XLSX");
  if (
    types.children.some(
      (n) =>
        n.uri === types.uri &&
        n.attrs.ContentType?.toLowerCase().startsWith(
          "application/vnd.openxmlformats-package.digital-signature-",
        ),
    )
  )
    reject();
  if (zip.file("_rels/.rels")) {
    const rels = relationships(await read("_rels/.rels"));
    if (
      [...rels.values()].some((r) =>
        r.attrs.Type?.includes("/digital-signature/"),
      )
    )
      reject();
  }
}

function encodedText(value: string): string {
  if (
    /[\uD800-\uDFFF]/u.test(value) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(value)
  )
    throw new Error("Недопустимый символ XML в ячейке XLSX");
  return value
    .replace(/_x[0-9a-f]{4}_/gi, (s) => "_x005F_" + s.slice(1))
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
    .replaceAll("\r", "&#13;");
}
function cellXml(
  xml: string,
  cell: Element | undefined,
  edit: Edit,
  prefix: string,
  date1904: boolean,
): string {
  let open = cell
    ? xml.slice(cell.start, cell.openEnd).replace(/\/\s*>$/, ">")
    : `<${prefix}c r="${refOf(edit)}">`;
  const value = edit.value;
  const type =
    typeof value === "string"
      ? "inlineStr"
      : typeof value === "boolean"
        ? "b"
        : undefined;
  open = attribute(open, "t", type);
  let content: string;
  if (typeof value === "string")
    content = `<${prefix}is><${prefix}t xml:space="preserve">${encodedText(value)}</${prefix}t></${prefix}is>`;
  else {
    const numeric =
      value instanceof Date
        ? date1904
          ? value.getTime() / 86_400_000 + 24107
          : excelSerial(value)
        : typeof value === "boolean"
          ? Number(value)
          : value;
    if (!Number.isFinite(numeric))
      throw new Error("Некорректное число или дата в XLSX");
    content = `<${prefix}v>${numeric}</${prefix}v>`;
  }
  const kept =
    cell && !cell.selfClosing
      ? patch(
          xml.slice(cell.openEnd, cell.closeStart),
          cell.children
            .filter((n) => n.uri === cell.uri && ["v", "is"].includes(n.local))
            .map((n) => ({
              start: n.start - cell.openEnd,
              end: n.end - cell.openEnd,
              text: "",
            })),
        )
      : "";
  return open + content + kept + `</${cell?.name ?? prefix + "c"}>`;
}

async function patchSheet(
  xml: string,
  file: string,
  edits: Edit[],
  before: ExcelSheet,
  read: (name: string) => Promise<string>,
  date1904: boolean,
): Promise<string> {
  const root = parse(xml);
  rootIs(root, "worksheet");
  const protection = one(root, "sheetProtection");
  // No password/unlock workflow is supplied to this writer. Even an unlocked
  // cell on a protected sheet is rejected rather than bypassing range policies.
  if (protection && !["0", "false", ""].includes(protection.attrs.sheet ?? ""))
    throw new Error("Изменение защищённого листа XLSX запрещено");
  const data = one(root, "sheetData");
  if (!data) throw new Error("Отсутствуют строки исходного листа XLSX");
  const rows = new Map<number, Element>(),
    cells = new Map<string, Element>();
  const formulaRanges: Range[] = [];
  for (const row of children(data, "row")) {
    const number = Number(row.attrs.r);
    if (
      !Number.isSafeInteger(number) ||
      number < 1 ||
      number > 1048576 ||
      rows.has(number)
    )
      throw new Error("Некорректные физические строки исходного XLSX");
    rows.set(number, row);
    let previous = 0;
    for (const cell of children(row, "c")) {
      const a = address(cell.attrs.r ?? "");
      if (a.row !== number || a.col <= previous || cells.has(cell.attrs.r))
        throw new Error("Некорректный порядок ячеек XLSX");
      previous = a.col;
      cells.set(cell.attrs.r, cell);
      for (const f of children(cell, "f"))
        if (f.attrs.ref) formulaRanges.push(range(f.attrs.ref));
    }
  }
  const merges = (one(root, "mergeCells")?.children ?? [])
    .filter((n) => n.local === "mergeCell" && n.uri === root.uri)
    .map((n) => range(n.attrs.ref ?? ""));
  const tables = one(root, "tableParts");
  if (tables?.children.length) {
    const rels = relationships(await read(relsPath(file)));
    for (const part of children(tables, "tablePart")) {
      const rel = rels.get(part.relationship ?? "");
      if (!rel?.attrs.Type?.endsWith("/table"))
        throw new Error("Не найдена связь таблицы XLSX");
      const table = parse(await read(target(file, rel)));
      rootIs(table, "table");
      const bounds = range(table.attrs.ref ?? "");
      const columns = one(table, "tableColumns");
      if (!columns) throw new Error("Некорректные столбцы таблицы XLSX");
      children(columns, "tableColumn").forEach((col, i) => {
        if (
          one(col, "calculatedColumnFormula") ||
          one(col, "totalsRowFormula") ||
          (col.attrs.totalsRowFunction &&
            col.attrs.totalsRowFunction !== "none")
        )
          formulaRanges.push({
            first: { row: bounds.first.row, col: bounds.first.col + i },
            last: { row: bounds.last.row, col: bounds.first.col + i },
          });
      });
    }
  }
  const patches: Patch[] = [],
    byRow = new Map<number, Edit[]>();
  for (const edit of edits) {
    const cell = cells.get(refOf(edit));
    if (
      formulaRanges.some((r) => inside(edit, r)) ||
      (cell && children(cell, "f").length)
    )
      throw new Error(
        "Изменение ячейки с формулой XLSX запрещено: " + refOf(edit),
      );
    if (
      merges.some(
        (r) =>
          inside(edit, r) &&
          (edit.row !== r.first.row || edit.col !== r.first.col),
      )
    )
      throw new Error(
        "Изменение неосновной объединённой ячейки XLSX запрещено: " +
          refOf(edit),
      );
    const group = byRow.get(edit.row) ?? [];
    group.push(edit);
    byRow.set(edit.row, group);
  }
  for (const [number, group] of byRow) {
    const row = rows.get(number);
    if (!row || row.selfClosing)
      throw new Error("Не найдена исходная физическая строка XLSX: " + number);
    const rowCells = children(row, "c");
    for (const edit of group.sort((a, b) => a.col - b.col)) {
      const cell = cells.get(refOf(edit));
      if (
        cell &&
        edit.col > before.headers.length &&
        cell.children.some(
          (n) => n.uri === cell.uri && ["v", "is"].includes(n.local),
        )
      )
        throw new Error("Новый столбец пересекается с исходными ячейками XLSX");
      const prefix = (cell?.name ?? row.name).includes(":")
        ? (cell?.name ?? row.name).split(":")[0] + ":"
        : "";
      const text = cellXml(xml, cell, edit, prefix, date1904);
      if (cell) patches.push({ start: cell.start, end: cell.end, text });
      else {
        const following = rowCells.find(
          (c) => address(c.attrs.r).col > edit.col,
        );
        const at = following?.start ?? rowCells.at(-1)?.end ?? row.openEnd;
        patches.push({ start: at, end: at, text });
      }
    }
  }
  const dimension = one(root, "dimension");
  if (dimension) {
    const bounds = range(dimension.attrs.ref ?? "");
    for (const edit of edits) {
      bounds.first.row = Math.min(bounds.first.row, edit.row);
      bounds.first.col = Math.min(bounds.first.col, edit.col);
      bounds.last.row = Math.max(bounds.last.row, edit.row);
      bounds.last.col = Math.max(bounds.last.col, edit.col);
    }
    const ref =
      refOf(bounds.first) === refOf(bounds.last)
        ? refOf(bounds.first)
        : refOf(bounds.first) + ":" + refOf(bounds.last);
    if (ref !== dimension.attrs.ref)
      patches.push({
        start: dimension.start,
        end: dimension.openEnd,
        text: attribute(
          xml.slice(dimension.start, dimension.openEnd),
          "ref",
          ref,
        ),
      });
  }
  return patch(xml, patches);
}

/** Preserve every untouched OOXML part and cell, including formula caches. */
export async function preserveXlsx(
  source: Buffer,
  before: ExcelSheet[],
  after: ExcelSheet[],
): Promise<Buffer> {
  if (
    before.length !== after.length ||
    new Set(before.map((s) => s.name)).size !== before.length ||
    before.some((s, i) => s.name !== after[i].name)
  )
    throw new Error(
      "Создание, удаление, переименование и перестановка листов XLSX запрещены",
    );
  const edits = before.map((s, i) => changes(s, after[i]));
  const { zip, read, sizes, total } = await archive(source);
  let outputSize = total;
  const write = (name: string, xml: string) => {
    outputSize += Buffer.byteLength(xml, "utf8") - sizes.get(name)!;
    if (outputSize > MAX_BYTES)
      throw new Error("Распакованный размер результата XLSX больше 100 МБ");
    zip.file(name, xml, { createFolders: false });
  };
  const bookXml = await read("xl/workbook.xml"),
    book = parse(bookXml);
  rootIs(book, "workbook");
  const rels = relationships(await read("xl/_rels/workbook.xml.rels"));
  const sheets = one(book, "sheets");
  const originals = sheets ? children(sheets, "sheet") : [];
  if (
    originals.length !== before.length ||
    originals.some((s, i) => s.attrs.name !== before[i].name)
  )
    throw new Error("Список листов не совпадает с исходной книгой XLSX");
  const files = originals.map((s) => {
    const rel = rels.get(s.relationship ?? "");
    if (!rel?.attrs.Type?.endsWith("/worksheet"))
      throw new Error("Неподдерживаемый тип листа XLSX");
    const file = target("xl/workbook.xml", rel);
    if (!zip.file(file)) throw new Error("Отсутствует исходный лист XLSX");
    return file;
  });
  if (new Set(files).size !== files.length)
    throw new Error("Листы ссылаются на одну часть XLSX");
  if (!edits.some((e) => e.length)) return source;
  await rejectSignatures(zip, read);
  const protection = one(book, "workbookProtection");
  // Structure/window protection and its password hashes stay byte-for-byte;
  // revision protection needs a revision-aware workflow, which we do not provide.
  if (
    protection &&
    !["0", "false", ""].includes(protection.attrs.lockRevision ?? "")
  )
    throw new Error("Изменение книги XLSX с защитой исправлений запрещено");
  const date1904 = ["true", "1"].includes(
    one(book, "workbookPr")?.attrs.date1904 ?? "",
  );
  for (let i = 0; i < files.length; i++) {
    if (edits[i].length)
      write(
        files[i],
        await patchSheet(
          await read(files[i]),
          files[i],
          edits[i],
          before[i],
          read,
          date1904,
        ),
      );
  }
  const calc = one(book, "calcPr");
  let calcXml = calc
    ? bookXml.slice(calc.start, calc.openEnd)
    : `<${book.name.includes(":") ? book.name.split(":")[0] + ":" : ""}calcPr/>`;
  for (const [name, value] of [
    ["calcMode", "auto"],
    ["fullCalcOnLoad", "1"],
    ["forceFullCalc", "1"],
  ])
    calcXml = attribute(calcXml, name, value);
  const following = book.children.find(
    (n) =>
      n.uri === book.uri &&
      [
        "oleSize",
        "customWorkbookViews",
        "pivotCaches",
        "smartTagPr",
        "smartTagTypes",
        "webPublishing",
        "fileRecoveryPr",
        "webPublishObjects",
        "extLst",
      ].includes(n.local),
  );
  const at = calc?.start ?? following?.start ?? book.closeStart;
  write(
    "xl/workbook.xml",
    patch(bookXml, [{ start: at, end: calc?.openEnd ?? at, text: calcXml }]),
  );
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
