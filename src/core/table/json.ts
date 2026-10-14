import { LIMITS } from "./sheet.js";

// JSON → таблицы. Числа сохраняют исходную запись (без потери точности и ведущих нулей
// в строках), вложенные объекты разворачиваются в столбцы «a.b».
class NumText {
  constructor(public text: string) {}
}
type Json = unknown;
const MAX_DEPTH = 4;

function parseExact(text: string): Json {
  // Reviver с context.source (Node 24 / V8 ≥ 11.4) возвращает исходный текст числа.
  return JSON.parse(text, function (
    this: unknown,
    _key: string,
    value: unknown,
    context?: { source?: string },
  ) {
    if (typeof value === "number" && context?.source !== undefined)
      return new NumText(context.source);
    return value;
  } as never);
}
function scalar(value: Json): string {
  if (value === null || value === undefined) return "";
  if (value instanceof NumText) return value.text;
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  return JSON.stringify(value, (_k, v) =>
    v instanceof NumText ? Number(v.text) : v,
  );
}
/** Разворачивает вложенный объект в плоскую запись «путь → текст». */
export function flatten(
  value: Json,
  prefix = "",
  depth = 0,
  out: Record<string, string> = {},
): Record<string, string> {
  if (
    value !== null &&
    typeof value === "object" &&
    !(value instanceof NumText) &&
    !Array.isArray(value) &&
    depth < MAX_DEPTH
  ) {
    for (const [key, inner] of Object.entries(value as Record<string, Json>))
      flatten(inner, prefix ? `${prefix}.${key}` : key, depth + 1, out);
    return out;
  }
  if (Array.isArray(value)) {
    const simple = value.every(
      (v) => v === null || typeof v !== "object" || v instanceof NumText,
    );
    out[prefix] = simple ? value.map(scalar).join(", ") : scalar(value);
    return out;
  }
  out[prefix] = scalar(value);
  return out;
}
const isRecord = (v: Json): v is Record<string, Json> =>
  v !== null &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  !(v instanceof NumText);

function recordsToMatrix(records: Json[]): string[][] {
  const headers: string[] = [];
  const index = new Map<string, number>();
  const flat = records.map((record) => {
    const f = isRecord(record) ? flatten(record) : { value: scalar(record) };
    for (const key of Object.keys(f))
      if (!index.has(key)) {
        index.set(key, headers.length);
        headers.push(key);
      }
    return f;
  });
  if (headers.length > LIMITS.maxColumns)
    throw new Error(`Лимит: ${LIMITS.maxColumns} столбцов`);
  return [headers, ...flat.map((f) => headers.map((h) => f[h] ?? ""))];
}
function arrayToMatrix(array: Json[]): string[][] {
  if (array.length && array.every((row) => Array.isArray(row)))
    return (array as Json[][]).map((row) => row.map(scalar));
  return recordsToMatrix(array);
}

export type JsonTable = { name: string; matrix: string[][] };

/** Поддерживаются: массив объектов, массив массивов, объект с массивами, объект-словарь объектов. */
export function readJsonTables(text: string): JsonTable[] {
  if (text.length > LIMITS.maxStructuredBytes)
    throw new Error("Максимальный размер JSON — 100 МБ");
  let data: Json;
  try {
    data = parseExact(text.replace(/^﻿/, ""));
  } catch (e) {
    throw new Error(
      "Некорректный JSON: " + (e instanceof Error ? e.message : String(e)),
    );
  }
  if (Array.isArray(data))
    return [{ name: "JSON", matrix: arrayToMatrix(data) }];
  if (isRecord(data)) {
    const arrays = Object.entries(data).filter(
      ([, v]) => Array.isArray(v) && v.length,
    ) as [string, Json[]][];
    if (arrays.length)
      return arrays.map(([name, array]) => ({
        name,
        matrix: arrayToMatrix(array),
      }));
    const values = Object.values(data);
    if (values.length && values.every(isRecord)) {
      const keyed = Object.entries(data).map(([key, record]) => ({
        _key: new NumText(JSON.stringify(key).slice(1, -1)),
        ...(record as Record<string, Json>),
      }));
      return [{ name: "JSON", matrix: recordsToMatrix(keyed) }];
    }
    return [{ name: "JSON", matrix: recordsToMatrix([data]) }];
  }
  throw new Error("JSON должен содержать массив записей или объект");
}

// ---------- запись ----------
export function toJsonText(
  headers: string[],
  rows: (string | number | null)[][],
): string {
  const objects = rows.map((row) =>
    Object.fromEntries(headers.map((h, i) => [h, row[i] ?? ""])),
  );
  return JSON.stringify(objects, null, 2);
}
