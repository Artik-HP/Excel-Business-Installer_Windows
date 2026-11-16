import type { CleanExample, CleanOp, CleanReport } from "../../shared/clean.js";
import { Decimal } from "./decimal.js";
import { dayNumber, formatDate, fromDayNumber, parseDate } from "./dates.js";
import { compile, ExprError } from "./expr.js";
import { compileRule, describeRule, type OtherTable } from "./rules.js";
import { compileSafeRegex, safeExec, safeReplace } from "./safe-regex.js";
import { fold } from "./similarity.js";
import { carryCellValues } from "./cell-values.js";

// Операции очистки таблиц. Чистые функции: исходная таблица не изменяется, результат — новая.
// rowNumbers хранит номера строк исходного файла — отчёты об ошибках ссылаются на них.
export type Table = {
  headers: string[];
  rows: string[][];
  rowNumbers?: number[];
};
type Work = { headers: string[]; rows: string[][]; numbers: number[] };
export type CleanOptions = {
  others?: Record<string, OtherTable>;
  maxExamples?: number;
};
export type CleanResult = { table: Table; reports: CleanReport[] };

const blank = (s: string | undefined) => !s || !s.trim();
const invisible = /[​-‍⁠﻿]/g;
const spaces = /[\s   ]+/g;

function resolve(headers: string[], names: string[] | undefined): number[] {
  if (!names) return headers.map((_, i) => i);
  return names.map((n) => {
    const exact = headers.indexOf(n);
    if (exact >= 0) return exact;
    const folded = fold(n);
    const hits = headers
      .map((h, i) => [h, i] as const)
      .filter(([h]) => fold(h) === folded);
    if (hits.length === 1) return hits[0][1];
    throw new Error(
      hits.length
        ? `Название столбца «${n}» неоднозначно`
        : `Нет столбца «${n}»`,
    );
  });
}
const one = (headers: string[], name: string) => resolve(headers, [name])[0];
function uniqueName(headers: string[], wanted: string): string {
  if (!headers.includes(wanted)) return wanted;
  for (let i = 2; ; i++)
    if (!headers.includes(`${wanted} (${i})`)) return `${wanted} (${i})`;
}
function emptyReport(op: CleanOp, label: string): CleanReport {
  return {
    op: op.op,
    label,
    changed: 0,
    removed: 0,
    added: 0,
    errors: 0,
    examples: [],
    warnings: [],
  };
}

class Collector {
  constructor(
    readonly report: CleanReport,
    private max: number,
  ) {}
  example(e: CleanExample) {
    if (this.report.examples.length < this.max) this.report.examples.push(e);
  }
}

/** Применяет функцию к ячейкам выбранных столбцов; undefined = «не менять». */
function mapCells(
  w: Work,
  cols: number[],
  c: Collector,
  fn: (value: string, row: string[], rowIndex: number) => string | undefined,
  errorValue?: (value: string) => boolean,
): Work {
  const rows = w.rows.map((row, r) => {
    let copy: string[] | null = null;
    for (const col of cols) {
      const before = row[col] ?? "";
      const after = fn(before, row, r);
      if (after === undefined) {
        if (errorValue?.(before)) c.report.errors++;
        continue;
      }
      if (after !== before) {
        copy ??= row.slice();
        copy[col] = after;
        c.report.changed++;
        c.example({ row: w.numbers[r], column: w.headers[col], before, after });
      }
    }
    return copy ?? row;
  });
  return { ...w, rows };
}
const expandExponent = (value: string): string | null => {
  const m = value.trim().match(/^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/);
  if (!m) return null;
  const exp = Number(m[4]);
  if (Math.abs(exp) > 40) return null;
  const digits = m[2] + (m[3] ?? "");
  const shift = exp - (m[3]?.length ?? 0);
  if (shift >= 0)
    return (
      (m[1] === "-" ? "-" : "") +
      (BigInt(digits) * 10n ** BigInt(shift)).toString()
    );
  const d = Decimal.parse(`${digits}`);
  return d
    ? `${m[1] === "-" ? "-" : ""}${d.div(Decimal.of(10n ** BigInt(-shift)), -shift)!.toString()}`
    : null;
};
const title = (s: string) =>
  s
    .toLowerCase()
    .replace(
      /(^|[\s\-(«"'/])(\p{L})/gu,
      (_m, p: string, ch: string) => p + ch.toUpperCase(),
    );
const collator = new Intl.Collator("ru", {
  numeric: true,
  sensitivity: "base",
});

export function applyOp(
  w: Work,
  op: CleanOp,
  options: CleanOptions,
  maxExamples: number,
): { work: Work; report: CleanReport } {
  const label = labelOf(op);
  const report = emptyReport(op, label);
  const c = new Collector(report, maxExamples);
  switch (op.op) {
    case "trim": {
      const cols = resolve(w.headers, op.columns);
      return {
        work: mapCells(w, cols, c, (v) =>
          v.replace(invisible, "").replace(spaces, " ").trim(),
        ),
        report,
      };
    }
    case "case": {
      const cols = resolve(w.headers, op.columns);
      const f =
        op.mode === "upper"
          ? (v: string) => v.toUpperCase()
          : op.mode === "lower"
            ? (v: string) => v.toLowerCase()
            : op.mode === "title"
              ? title
              : (v: string) => {
                  const low = v.toLowerCase();
                  return low.charAt(0).toUpperCase() + low.slice(1);
                };
      return { work: mapCells(w, cols, c, f), report };
    }
    case "stripChars": {
      const cols = resolve(w.headers, op.columns);
      let pattern: RegExp;
      if (op.keep === "alnum") pattern = /[^\p{L}\p{N}\s]/gu;
      else if (op.keep === "letters") pattern = /[^\p{L}\s]/gu;
      else if (op.keep === "digits") pattern = /[^\d]/gu;
      else {
        const extra = (op.custom ?? "").replace(/[\\\]^-]/g, "\\$&");
        pattern = new RegExp(`[^\\p{L}\\p{N}\\s${extra}]`, "gu");
      }
      return {
        work: mapCells(w, cols, c, (v) =>
          v.replace(pattern, op.replacement).replace(spaces, " ").trim(),
        ),
        report,
      };
    }
    case "removeEmptyRows": {
      const keep: boolean[] = w.rows.map((row) =>
        row.some((cell) => !blank(cell)),
      );
      return { work: filterRows(w, keep, c, "строка пуста"), report };
    }
    case "removeEmptyColumns": {
      const remove = w.headers.map(
        (h, i) =>
          w.rows.every((row) => blank(row[i])) &&
          (!op.unnamedOnly || blank(h) || /^Колонка \d+$/.test(h)),
      );
      const keepIdx = remove.map((r, i) => (r ? -1 : i)).filter((i) => i >= 0);
      report.removed = remove.filter(Boolean).length;
      if (report.removed)
        report.examples.push({
          row: 0,
          column: w.headers
            .filter((_, i) => remove[i])
            .slice(0, 5)
            .join(", "),
          before: "(столбцы удалены)",
          after: "",
        });
      return {
        work: {
          headers: keepIdx.map((i) => w.headers[i]),
          rows: w.rows.map((row) => keepIdx.map((i) => row[i] ?? "")),
          numbers: w.numbers,
        },
        report,
      };
    }
    case "dedupe": {
      const cols = resolve(w.headers, op.columns);
      const keyOf = (row: string[]) =>
        cols
          .map((i) => (op.normalize ? fold(row[i] ?? "") : (row[i] ?? "")))
          .join("\u0001");
      const keep = new Array<boolean>(w.rows.length).fill(true);
      const seen = new Map<string, number>();
      const order =
        op.keep === "first"
          ? w.rows.map((_, i) => i)
          : w.rows.map((_, i) => w.rows.length - 1 - i);
      for (const i of order) {
        const key = keyOf(w.rows[i]);
        const kept = seen.get(key);
        if (kept === undefined) seen.set(key, i);
        else {
          keep[i] = false;
          c.example({
            row: w.numbers[i],
            column: "",
            before: `(строка удалена как дубликат строки ${w.numbers[kept]})`,
            after: "",
          });
        }
      }
      report.removed = keep.filter((k) => !k).length;
      return { work: pick(w, keep), report };
    }
    case "toNumber": {
      const cols = resolve(w.headers, op.columns);
      const work = mapCells(
        w,
        cols,
        c,
        (v) => {
          if (blank(v)) return undefined;
          let text = v.replace(invisible, "").trim();
          let negative = false;
          const paren = text.match(/^\((.*)\)$/);
          if (paren) {
            negative = true;
            text = paren[1];
          }
          // Символы валюты и единицы отбрасываются, но число должно быть одно: «100-120» не становится 100120.
          const d = op.stripSymbols
            ? Decimal.parseLoose(text)
            : Decimal.parse(text);
          if (!d) return op.onError === "blank" ? "" : undefined;
          const value = negative ? d.neg() : d;
          return op.decimals === undefined
            ? value.toString()
            : value.toFixed(op.decimals);
        },
        (v) => !blank(v),
      );
      return { work, report };
    }
    case "toDate": {
      const cols = resolve(w.headers, op.columns);
      const work = mapCells(
        w,
        cols,
        c,
        (v) => {
          if (blank(v)) return undefined;
          let parsed = parseDate(v);
          if (!parsed && op.excelSerial && /^\d{4,6}$/.test(v.trim())) {
            const serial = Number(v.trim());
            if (serial > 20000 && serial < 80000)
              parsed = fromDayNumber(serial - 25569);
          }
          if (!parsed) return op.onError === "blank" ? "" : undefined;
          return formatDate(parsed, op.format);
        },
        (v) => !blank(v),
      );
      return { work, report };
    }
    case "toText": {
      const cols = resolve(w.headers, op.columns);
      let expanded = 0;
      const work = mapCells(w, cols, c, (v) => {
        const t = v.trim();
        if (/^-?\d+\.0+$/.test(t)) return t.replace(/\.0+$/, "");
        const e = expandExponent(t);
        if (e !== null) {
          expanded++;
          return e;
        }
        return undefined;
      });
      if (expanded)
        report.warnings.push(
          `Экспоненциальная запись развёрнута в ${expanded} ячейках: Excel хранит только 15 значащих цифр, проверьте длинные коды и штрихкоды`,
        );
      return { work, report };
    }
    case "padLeft": {
      const cols = resolve(w.headers, op.columns);
      return {
        work: mapCells(w, cols, c, (v) =>
          blank(v) || v.length >= op.width
            ? undefined
            : v.padStart(op.width, op.char),
        ),
        report,
      };
    }
    case "split": {
      const col = one(w.headers, op.column);
      const re =
        op.mode === "regex" ? compileSafeRegex(op.pattern ?? "", "iu") : null;
      if (op.mode === "delimiter" && !op.delimiter)
        throw new Error("Не задан разделитель");
      if (op.mode === "regex" && !op.pattern)
        throw new Error("Не задан шаблон");
      if (op.mode === "width" && !op.widths?.length)
        throw new Error("Не заданы ширины");
      const n = op.names.length;
      const parts = (value: string): string[] => {
        let out: string[];
        if (op.mode === "delimiter") {
          const all = value.split(op.delimiter!);
          out =
            n >= all.length
              ? all
              : [...all.slice(0, n - 1), all.slice(n - 1).join(op.delimiter!)];
        } else if (op.mode === "regex") {
          const m = safeExec(re!, value);
          out = m ? m.slice(1).map((g) => g ?? "") : [];
          if (m && m.length === 1) out = [m[0]];
        } else {
          out = [];
          let at = 0;
          for (const width of op.widths!) {
            out.push(value.slice(at, at + width));
            at += width;
          }
        }
        return Array.from({ length: n }, (_, i) => (out[i] ?? "").trim());
      };
      const names = op.names.map((nm, i) =>
        uniqueName([...w.headers, ...op.names.slice(0, i)], nm),
      );
      const headers = [
        ...w.headers.slice(0, col + 1),
        ...names,
        ...w.headers.slice(col + 1),
      ];
      const rows = w.rows.map((row, r) => {
        const p = parts(row[col] ?? "");
        const next = [...row.slice(0, col + 1), ...p, ...row.slice(col + 1)];
        if (p.some(Boolean))
          c.example({
            row: w.numbers[r],
            column: w.headers[col],
            before: row[col] ?? "",
            after: p.join(" | "),
          });
        return next;
      });
      report.changed = w.rows.length;
      report.added = n;
      let result: Work = { headers, rows, numbers: w.numbers };
      if (!op.keepOriginal) result = dropColumns(result, [col]);
      return { work: result, report };
    }
    case "merge": {
      const cols = resolve(w.headers, op.columns);
      const at = Math.min(...cols);
      const name = uniqueName(w.headers, op.name);
      const merged = (row: string[]) => {
        const items = cols.map((i) => row[i] ?? "");
        return (op.skipEmpty ? items.filter((s) => !blank(s)) : items)
          .map((s) => s.trim())
          .join(op.separator);
      };
      const rows = w.rows.map((row, r) => {
        const value = merged(row);
        c.example({
          row: w.numbers[r],
          column: name,
          before: cols.map((i) => row[i] ?? "").join(" | "),
          after: value,
        });
        return [...row.slice(0, at), value, ...row.slice(at)];
      });
      let result: Work = {
        headers: [...w.headers.slice(0, at), name, ...w.headers.slice(at)],
        rows,
        numbers: w.numbers,
      };
      report.changed = w.rows.length;
      report.added = 1;
      if (!op.keepOriginal)
        result = dropColumns(
          result,
          cols.map((i) => i + 1),
        );
      return { work: result, report };
    }
    case "compute": {
      const compiled = compile(op.expression, w.headers);
      const existing = w.headers.indexOf(op.name);
      if (existing >= 0 && !op.replace)
        throw new Error(
          `Столбец «${op.name}» уже существует: включите замену или выберите другое имя`,
        );
      const target = existing >= 0 ? existing : w.headers.length;
      const rows = w.rows.map((row, r) => {
        let value = "";
        try {
          value = compiled.evaluateText(row);
        } catch (e) {
          if (!(e instanceof ExprError)) throw e;
          report.errors++;
          if (op.onError === "fail")
            throw new Error(`Строка ${w.numbers[r]}: ${e.message}`);
          c.example({
            row: w.numbers[r],
            column: op.name,
            before: "",
            after: `#ОШИБКА: ${e.message}`,
          });
        }
        const next = row.slice();
        next[target] = value;
        if (report.examples.length < 5 && value !== "")
          c.example({
            row: w.numbers[r],
            column: op.name,
            before: "",
            after: value,
          });
        return next;
      });
      report.changed = w.rows.length - report.errors;
      report.added = existing >= 0 ? 0 : 1;
      return {
        work: {
          headers: existing >= 0 ? w.headers : [...w.headers, op.name],
          rows,
          numbers: w.numbers,
        },
        report,
      };
    }
    case "fill": {
      const cols = resolve(w.headers, op.columns);
      let work = w;
      for (const col of cols) {
        const values = w.rows.map((r) => r[col] ?? "").filter((v) => !blank(v));
        let constant = "";
        if (op.mode === "value") constant = op.value ?? "";
        else if (op.mode === "mean" || op.mode === "median") {
          const nums = values
            .map((v) => Decimal.parse(v))
            .filter((d): d is Decimal => d !== null);
          if (!nums.length) {
            report.warnings.push(
              `В столбце «${w.headers[col]}» нет чисел для расчёта`,
            );
            continue;
          }
          if (op.mode === "mean")
            constant = nums
              .reduce((a, b) => a.add(b), Decimal.zero)
              .div(Decimal.of(nums.length), 6)!
              .toString();
          else {
            const sorted = [...nums].sort((a, b) => a.cmp(b));
            const mid = Math.floor(sorted.length / 2);
            constant = (
              sorted.length % 2
                ? sorted[mid]
                : sorted[mid - 1].add(sorted[mid]).div(Decimal.of(2), 6)!
            ).toString();
          }
        } else if (op.mode === "mode") {
          const counts = new Map<string, number>();
          for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
          let best = "";
          let max = 0;
          for (const [v, n] of counts) if (n > max) [best, max] = [v, n];
          constant = best;
        }
        let last = "";
        work = mapCells(work, [col], c, (v) => {
          if (!blank(v)) {
            last = v;
            return undefined;
          }
          if (op.mode === "down") return last === "" ? undefined : last;
          return constant === "" ? undefined : constant;
        });
      }
      return { work, report };
    }
    case "renameColumn": {
      const col = one(w.headers, op.from);
      if (w.headers.some((h, i) => i !== col && h === op.to))
        throw new Error(`Столбец «${op.to}» уже существует`);
      const headers = w.headers.slice();
      headers[col] = op.to;
      report.changed = 1;
      return { work: { ...w, headers }, report };
    }
    case "deleteColumns": {
      const cols = resolve(w.headers, op.columns);
      report.removed = new Set(cols).size;
      return { work: dropColumns(w, cols), report };
    }
    case "moveColumn": {
      const col = one(w.headers, op.column);
      const to = Math.min(op.to, w.headers.length - 1);
      const order = w.headers.map((_, i) => i).filter((i) => i !== col);
      order.splice(to, 0, col);
      report.changed = 1;
      return {
        work: {
          headers: order.map((i) => w.headers[i]),
          rows: w.rows.map((r) => order.map((i) => r[i] ?? "")),
          numbers: w.numbers,
        },
        report,
      };
    }
    case "replace": {
      const cols = resolve(w.headers, op.columns);
      const re = op.regex
        ? compileSafeRegex(op.find, op.matchCase ? "gu" : "giu")
        : new RegExp(
            op.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
            op.matchCase ? "gu" : "giu",
          );
      const replacement = op.regex
        ? op.replaceWith
        : op.replaceWith.replaceAll("$", "$$$$");
      return {
        // Регулярное выражение применяется ко всей ячейке; длинная ячейка и сложный шаблон выполняются под таймером
        // (слишком долгий разбор — ошибка с пояснением, а не молчаливый пропуск ячейки).
        work: mapCells(w, cols, c, (v) =>
          op.regex ? safeReplace(re, v, replacement) : v.replace(re, replacement),
        ),
        report,
      };
    }
    case "filter": {
      const test = compileRule(op.rule, w.headers, { others: options.others });
      const keep = w.rows.map((row) => test(row) === (op.mode === "keep"));
      report.label = `${op.mode === "keep" ? "Оставить" : "Убрать"}: ${describeRule(op.rule)}`;
      return { work: filterRows(w, keep, c, "не подошла по правилу"), report };
    }
    case "sort": {
      const col = one(w.headers, op.column);
      const values = w.rows.map((r) => r[col] ?? "");
      const nonBlank = values.filter((v) => !blank(v));
      const share = (f: (v: string) => unknown) =>
        nonBlank.length
          ? nonBlank.filter((v) => f(v)).length / nonBlank.length
          : 0;
      const kind =
        op.kind !== "auto"
          ? op.kind
          : share((v) => Decimal.parse(v)) >= 0.9
            ? "number"
            : share((v) => parseDate(v)) >= 0.9
              ? "date"
              : "text";
      const key = (v: string): Decimal | number | string | null => {
        if (blank(v)) return null;
        if (kind === "number") return Decimal.parse(v);
        if (kind === "date") {
          const d = parseDate(v);
          return d ? dayNumber(d) : null;
        }
        return v;
      };
      const keys = values.map(key);
      const indexes = w.rows.map((_, i) => i);
      const dir = op.direction === "asc" ? 1 : -1;
      indexes.sort((a, b) => {
        const ka = keys[a];
        const kb = keys[b];
        if (ka === null || kb === null)
          return ka === kb ? a - b : ka === null ? 1 : -1; // пустые — всегда в конце
        let cmp: number;
        if (ka instanceof Decimal && kb instanceof Decimal) cmp = ka.cmp(kb);
        else if (typeof ka === "number" && typeof kb === "number")
          cmp = ka - kb;
        else cmp = collator.compare(String(ka), String(kb));
        return cmp * dir || a - b;
      });
      report.changed = w.rows.length;
      return {
        work: {
          headers: w.headers,
          rows: indexes.map((i) => w.rows[i]),
          numbers: indexes.map((i) => w.numbers[i]),
        },
        report,
      };
    }
  }
}

function filterRows(w: Work, keep: boolean[], c: Collector, why: string): Work {
  w.rows.forEach((_, i) => {
    if (!keep[i])
      c.example({
        row: w.numbers[i],
        column: "",
        before: `(строка удалена: ${why})`,
        after: "",
      });
  });
  c.report.removed = keep.filter((k) => !k).length;
  return pick(w, keep);
}
function pick(w: Work, keep: boolean[]): Work {
  return {
    headers: w.headers,
    rows: w.rows.filter((_, i) => keep[i]),
    numbers: w.numbers.filter((_, i) => keep[i]),
  };
}
function dropColumns(w: Work, cols: number[]): Work {
  const drop = new Set(cols);
  const keep = w.headers.map((_, i) => i).filter((i) => !drop.has(i));
  return {
    headers: keep.map((i) => w.headers[i]),
    rows: w.rows.map((row) => keep.map((i) => row[i] ?? "")),
    numbers: w.numbers,
  };
}
function labelOf(op: CleanOp): string {
  const cols =
    "columns" in op && op.columns
      ? ` (${op.columns.slice(0, 3).join(", ")}${op.columns.length > 3 ? "…" : ""})`
      : "";
  switch (op.op) {
    case "trim":
      return "Убрать лишние пробелы" + cols;
    case "case":
      return (
        {
          upper: "Заглавные буквы",
          lower: "Строчные буквы",
          title: "Каждое Слово С Заглавной",
          sentence: "Первая буква заглавная",
        }[op.mode] + cols
      );
    case "stripChars":
      return "Удалить спецсимволы" + cols;
    case "removeEmptyRows":
      return "Удалить пустые строки";
    case "removeEmptyColumns":
      return "Удалить пустые столбцы";
    case "dedupe":
      return "Удалить дубликаты" + cols;
    case "toNumber":
      return "Преобразовать в число" + cols;
    case "toDate":
      return "Преобразовать в дату" + cols;
    case "toText":
      return "Преобразовать в текст" + cols;
    case "padLeft":
      return `Дополнить нулями до ${op.width}` + cols;
    case "split":
      return `Разделить столбец «${op.column}»`;
    case "merge":
      return `Объединить столбцы в «${op.name}»`;
    case "compute":
      return `Вычисляемый столбец «${op.name}»`;
    case "fill":
      return "Заполнить пропуски" + cols;
    case "renameColumn":
      return `Переименовать «${op.from}» → «${op.to}»`;
    case "deleteColumns":
      return "Удалить столбцы" + cols;
    case "moveColumn":
      return `Переместить столбец «${op.column}»`;
    case "replace":
      return `Заменить «${op.find}»` + cols;
    case "filter":
      return "Фильтр строк";
    case "sort":
      return `Сортировка по «${op.column}»`;
  }
}

/** Применяет цепочку операций; исходная таблица не меняется. Ошибка конфигурации указывает номер шага. */
export function applyClean(
  table: Table,
  ops: CleanOp[],
  options: CleanOptions = {},
): CleanResult {
  let work: Work = {
    headers: table.headers.slice(),
    rows: table.rows,
    numbers: table.rowNumbers ?? table.rows.map((_, i) => i + 2),
  };
  const reports: CleanReport[] = [];
  const max = options.maxExamples ?? 5;
  ops.forEach((op, index) => {
    try {
      const result = applyOp(work, op, options, max);
      const columns = result.work.headers.map((name) => {
        if (op.op === "compute" && name === op.name) return -1;
        return work.headers.indexOf(
          op.op === "renameColumn" && name === op.to ? op.from : name);
      });
      result.work.rows = carryCellValues(work, result.work, columns,
        op.op === "toText" ? resolve(result.work.headers, op.columns) : [],
        op.op === "toNumber" ? resolve(result.work.headers, op.columns) : []);
      work = result.work;
      reports.push(result.report);
    } catch (e) {
      throw new Error(
        `Шаг ${index + 1} («${labelOf(op)}»): ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  });
  return {
    table: { headers: work.headers, rows: work.rows, rowNumbers: work.numbers },
    reports,
  };
}
