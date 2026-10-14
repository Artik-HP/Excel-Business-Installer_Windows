import { XMLParser, XMLValidator } from "fast-xml-parser";
import { LIMITS } from "./sheet.js";

// XML → таблица. Безопасность: DTD и внешние сущности запрещены полностью (XXE и «миллиард
// смешков» невозможны), размер и глубина ограничены, значения читаются как текст.
export function assertSafeXml(text: string) {
  if (text.length > LIMITS.maxStructuredBytes)
    throw new Error("Максимальный размер XML — 100 МБ");
  if (/<!DOCTYPE|<!ENTITY|<!ELEMENT|<!ATTLIST/i.test(text))
    throw new Error(
      "XML с объявлением DOCTYPE/ENTITY не поддерживается из соображений безопасности",
    );
}
type Node = unknown;
const isObject = (v: Node): v is Record<string, Node> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** Ищет самый крупный повторяющийся элемент (список записей); при равенстве — ближе к корню. */
function findRecords(
  node: Node,
  depth = 0,
): { records: Node[]; depth: number } | undefined {
  if (!isObject(node)) return undefined;
  let best: { records: Node[]; depth: number } | undefined;
  for (const value of Object.values(node)) {
    let candidate: { records: Node[]; depth: number } | undefined;
    if (Array.isArray(value) && value.length > 1)
      candidate = { records: value, depth };
    else if (isObject(value)) candidate = findRecords(value, depth + 1);
    else if (Array.isArray(value)) candidate = undefined;
    if (
      candidate &&
      (!best ||
        candidate.records.length > best.records.length ||
        (candidate.records.length === best.records.length &&
          candidate.depth < best.depth))
    )
      best = candidate;
  }
  return best;
}
/** Разворачивает запись в плоскую карту «путь → текст»: атрибуты, вложенные элементы, повторы. */
function flattenXml(
  value: Node,
  prefix: string,
  out: Record<string, string>,
  depth = 0,
) {
  if (Array.isArray(value)) {
    if (value.every((v) => !isObject(v))) {
      out[prefix || "value"] = value.map((v) => String(v ?? "")).join(", ");
      return;
    }
    value.forEach((v, i) =>
      flattenXml(v, `${prefix}[${i + 1}]`, out, depth + 1),
    );
    return;
  }
  if (isObject(value)) {
    if (depth >= 6) {
      out[prefix || "value"] = JSON.stringify(value);
      return;
    }
    // Элемент вида <имя title="Исходный заголовок">значение</имя> (его пишет StoreFlow):
    // столбец получает исходный заголовок.
    const keys = Object.keys(value);
    if (
      "@_title" in value &&
      keys.every((k) => k === "@_title" || k === "#text")
    ) {
      const parent = prefix.includes(".")
        ? prefix.slice(0, prefix.lastIndexOf(".") + 1)
        : "";
      const text = value["#text"];
      out[parent + String(value["@_title"])] =
        text === undefined || text === null ? "" : String(text);
      return;
    }
    // атрибуты — первыми, затем вложенные элементы
    const entries = Object.entries(value).sort(
      ([a], [b]) => Number(b.startsWith("@_")) - Number(a.startsWith("@_")),
    );
    for (const [key, inner] of entries) {
      const name =
        key === "#text" ? "" : key.startsWith("@_") ? key.slice(2) : key;
      const path = !name ? prefix : prefix ? `${prefix}.${name}` : name;
      flattenXml(inner, path, out, depth + 1);
    }
    return;
  }
  out[prefix || "value"] =
    value === undefined || value === null ? "" : String(value);
}
function plain(value: Node): Record<string, string> {
  const out: Record<string, string> = {};
  flattenXml(value, "", out);
  return out;
}

const isLeafWrapper = (v: Node) =>
  isObject(v) &&
  Object.keys(v).every((k) => k === "#text" || k.startsWith("@_"));
/**
 * Единственная запись (нет повторяющихся элементов): снимаем одиночные обёртки
 * <корень><запись>…</запись></корень>, пока внутри не окажется сама запись.
 */
function unwrapSingle(node: Node): Node {
  let current = node;
  while (isObject(current)) {
    const keys = Object.keys(current);
    if (keys.length !== 1) break;
    const inner = current[keys[0]];
    if (!isObject(inner) || isLeafWrapper(inner)) break;
    current = inner;
  }
  return current;
}

export function readXmlMatrix(text: string): string[][] {
  assertSafeXml(text);
  const valid = XMLValidator.validate(text.replace(/^﻿/, ""));
  if (valid !== true)
    throw new Error(
      "Некорректный XML: " + valid.err.msg + " (строка " + valid.err.line + ")",
    );
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    parseTagValue: false, // «007» остаётся «007»
    parseAttributeValue: false,
    trimValues: true,
    processEntities: true,
    allowBooleanAttributes: true,
    ignoreDeclaration: true,
    ignorePiTags: true,
  });
  let root: Node;
  try {
    root = parser.parse(text.replace(/^﻿/, ""));
  } catch (e) {
    throw new Error(
      "Некорректный XML: " + (e instanceof Error ? e.message : String(e)),
    );
  }
  const found = findRecords(root);
  const records = found ? found.records : [unwrapSingle(root)];
  const headers: string[] = [];
  const index = new Map<string, number>();
  const flat = records.map((record) => {
    const f = plain(record);
    for (const key of Object.keys(f))
      if (!index.has(key)) {
        index.set(key, headers.length);
        headers.push(key);
      }
    return f;
  });
  if (!headers.length) throw new Error("В XML не найдено табличных данных");
  if (headers.length > LIMITS.maxColumns)
    throw new Error(`Лимит: ${LIMITS.maxColumns} столбцов`);
  return [headers, ...flat.map((f) => headers.map((h) => f[h] ?? ""))];
}

// ---------- запись ----------
const escapeXml = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
/** Имя элемента из заголовка: допустимые символы, не начинается с цифры. */
export function xmlName(header: string, index: number): string {
  let name = header
    .trim()
    .replace(/[^\p{L}\p{N}_.-]+/gu, "_")
    .replace(/^[^\p{L}_]+/u, "");
  if (!name || /^xml/i.test(name))
    name = `col${index + 1}${name ? "_" + name : ""}`;
  return name;
}
export function xmlHeader(): string {
  return '<?xml version="1.0" encoding="UTF-8"?>\n<rows>\n';
}
export function xmlRow(
  names: string[],
  headers: string[],
  row: (string | number | null)[],
): string {
  // title хранит исходный заголовок, если имя элемента пришлось изменить; читатель вернёт его обратно.
  const cells = names
    .map((n, i) => {
      const title = n === headers[i] ? "" : ` title="${escapeXml(headers[i])}"`;
      return `    <${n}${title}>${escapeXml(String(row[i] ?? ""))}</${n}>`;
    })
    .join("\n");
  return `  <row>\n${cells}\n  </row>\n`;
}
export const xmlFooter = "</rows>\n";
