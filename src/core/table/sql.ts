import { LIMITS } from "./sheet.js";

// SQL как формат обмена данными. Скрипт НЕ выполняется: читаются только литералы из
// CREATE TABLE и INSERT … VALUES; прочие операторы пропускаются с предупреждением.
export type SqlTable = { name: string; matrix: string[][] };

/** Делит по запятым вне кавычек/скобок: «"Цена, ₴" TEXT, id INTEGER» → два элемента. */
function splitTopLevel(list: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote = "";
  let depth = 0;
  for (const ch of list) {
    if (quote) {
      current += ch;
      if (ch === quote || (quote === "[" && ch === "]")) quote = "";
    } else if (ch === '"' || ch === "`" || ch === "[") {
      quote = ch;
      current += ch;
    } else {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      if (ch === "," && depth === 0) {
        out.push(current);
        current = "";
      } else current += ch;
    }
  }
  out.push(current);
  return out;
}
const splitColumnList = (list: string) => splitTopLevel(list).map(unquoteName);

function splitStatements(text: string): string[] {
  const out: string[] = [];
  let current = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "-" && next === "-") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i += 2;
    } else if (c === "'" || c === '"' || c === "`") {
      const quote = c;
      current += c;
      i++;
      while (i < text.length) {
        current += text[i];
        if (text[i] === "\\" && quote === "'" && i + 1 < text.length) {
          current += text[i + 1];
          i += 2;
          continue;
        }
        if (text[i] === quote) {
          if (text[i + 1] === quote) {
            current += text[i + 1];
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
    } else if (c === ";") {
      if (current.trim()) out.push(current.trim());
      current = "";
      i++;
    } else {
      current += c;
      i++;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}
const unquoteName = (s: string) =>
  s
    .trim()
    .replace(/^["`[]/, "")
    .replace(/["`\]]$/, "")
    .replaceAll('""', '"');

/** Список значений одного кортежа: ('a', 1, NULL). Возвращает значения и позицию после «)». */
function readTuple(
  text: string,
  start: number,
): { values: string[]; end: number } {
  const values: string[] = [];
  let i = start + 1;
  const skip = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
  };
  skip();
  while (i < text.length) {
    skip();
    if (text[i] === ")") return { values, end: i + 1 };
    if (text[i] === "'" || (text[i] === "N" && text[i + 1] === "'")) {
      if (text[i] === "N") i++;
      i++;
      let value = "";
      while (i < text.length) {
        if (text[i] === "\\" && i + 1 < text.length) {
          const e = text[i + 1];
          value += e === "n" ? "\n" : e === "t" ? "\t" : e === "r" ? "\r" : e;
          i += 2;
        } else if (text[i] === "'" && text[i + 1] === "'") {
          value += "'";
          i += 2;
        } else if (text[i] === "'") {
          i++;
          break;
        } else value += text[i++];
      }
      values.push(value);
    } else {
      let raw = "";
      while (i < text.length && text[i] !== "," && text[i] !== ")")
        raw += text[i++];
      raw = raw.trim();
      if (/\(/.test(raw))
        throw new Error("Функции в значениях SQL не поддерживаются");
      values.push(
        /^null$/i.test(raw)
          ? ""
          : /^true$/i.test(raw)
            ? "true"
            : /^false$/i.test(raw)
              ? "false"
              : raw,
      );
    }
    skip();
    if (text[i] === ",") i++;
  }
  throw new Error("Некорректный оператор INSERT");
}

export function readSqlTables(text: string): {
  tables: SqlTable[];
  skipped: number;
} {
  if (text.length > LIMITS.maxStructuredBytes)
    throw new Error("Максимальный размер SQL — 100 МБ");
  const columnsOf = new Map<string, string[]>();
  const rowsOf = new Map<string, string[][]>();
  const order: string[] = [];
  let skipped = 0;
  for (const statement of splitStatements(text.replace(/^﻿/, ""))) {
    const create = statement.match(
      /^CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[\w.]+))\s*\(([\s\S]*)\)\s*[^)]*$/i,
    );
    if (create) {
      const name = unquoteName(create[1]);
      const columns: string[] = [];
      const parts = splitTopLevel(create[2]);
      for (const p of parts) {
        const m = p.trim().match(/^("[^"]+"|`[^`]+`|\[[^\]]+\]|\w+)/);
        if (
          m &&
          !/^(PRIMARY|KEY|CONSTRAINT|UNIQUE|FOREIGN|CHECK|INDEX)$/i.test(m[1])
        )
          columns.push(unquoteName(m[1]));
      }
      columnsOf.set(name, columns);
      continue;
    }
    const insert = statement.match(
      /^INSERT\s+(?:OR\s+\w+\s+)?INTO\s+((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[\w.]+))\s*(\(([^)]*)\))?\s*VALUES\s*/i,
    );
    if (!insert) {
      skipped++;
      continue;
    }
    const name = unquoteName(insert[1]);
    if (!rowsOf.has(name)) {
      rowsOf.set(name, []);
      order.push(name);
    }
    if (insert[3]) columnsOf.set(name, splitColumnList(insert[3]));
    let position = insert[0].length;
    const rows = rowsOf.get(name)!;
    for (;;) {
      while (/\s/.test(statement[position] ?? "")) position++;
      if (statement[position] !== "(") break;
      const { values, end } = readTuple(statement, position);
      rows.push(values);
      if (rows.length > LIMITS.maxRows + 1)
        throw new Error(`Лимит: ${LIMITS.maxRows} строк данных`);
      position = end;
      while (/\s/.test(statement[position] ?? "")) position++;
      if (statement[position] === ",") position++;
      else break;
    }
  }
  const tables: SqlTable[] = order.map((name) => {
    const rows = rowsOf.get(name)!;
    const width = Math.max(...rows.map((r) => r.length), 0);
    const known = columnsOf.get(name) ?? [];
    const headers = Array.from(
      { length: Math.max(width, known.length) },
      (_, i) => known[i] ?? `Колонка ${i + 1}`,
    );
    return { name, matrix: [headers, ...rows] };
  });
  if (!tables.length) throw new Error("В SQL не найдено операторов INSERT");
  return { tables, skipped };
}

// ---------- запись ----------
const ident = (s: string) => '"' + s.replaceAll('"', '""') + '"';
const literal = (v: string | number | boolean | null | undefined) =>
  v === null || v === undefined || v === ""
    ? "NULL"
    : typeof v === "number" && Number.isFinite(v)
      ? String(v)
      : "'" + String(v).replaceAll("'", "''") + "'";
export function sqlHeader(table: string, headers: string[]): string {
  return `CREATE TABLE IF NOT EXISTS ${ident(table)} (${headers.map((h) => ident(h) + " TEXT").join(", ")});\n`;
}
export function sqlRows(
  table: string,
  headers: string[],
  rows: (string | number | boolean | null)[][],
): string {
  let out = "";
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500);
    out += `INSERT INTO ${ident(table)} (${headers.map(ident).join(", ")}) VALUES\n${batch
      .map((r) => "  (" + headers.map((_, c) => literal(r[c])).join(", ") + ")")
      .join(",\n")};\n`;
  }
  return out;
}
