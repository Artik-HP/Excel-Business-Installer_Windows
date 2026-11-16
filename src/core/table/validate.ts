import type { CheckResult, CheckSpec, Issue } from "../../shared/clean.js";
import { Decimal } from "./decimal.js";
import { parseDate, today } from "./dates.js";
import { fold } from "./similarity.js";
import type { Table } from "./clean.js";

// Проверки качества данных. Только читают таблицу и сообщают о проблемах с номерами строк
// исходного файла; ничего не исправляют (исправление — операции очистки).
const MAX_ISSUES = 200;
const blank = (s: string | undefined) => !s || !s.trim();

/** Контрольная цифра GTIN (EAN-8/UPC-A/EAN-13/GTIN-14) по телу кода без неё. */
export function gtinCheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const digit = body.charCodeAt(body.length - 1 - i) - 48;
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}
export function gtinValid(code: string): boolean {
  return (
    /^\d+$/.test(code) &&
    [8, 12, 13, 14].includes(code.length) &&
    gtinCheckDigit(code.slice(0, -1)) === Number(code[code.length - 1])
  );
}

function resolve(headers: string[], names: string[]): number[] {
  return names.map((n) => {
    const index = headers.indexOf(n);
    if (index >= 0) return index;
    const hit = headers.findIndex((h) => fold(h) === fold(n));
    if (hit < 0) throw new Error(`Нет столбца «${n}»`);
    return hit;
  });
}
class Sink {
  issues: Issue[] = [];
  total = 0;
  add(issue: Issue) {
    this.total++;
    if (this.issues.length < MAX_ISSUES) this.issues.push(issue);
  }
}
const rowNo = (t: Table, i: number) => t.rowNumbers?.[i] ?? i + 2;

function uniqueCheck(t: Table, names: string[]): CheckResult {
  const cols = resolve(t.headers, names);
  const groups = new Map<string, number[]>();
  t.rows.forEach((row, i) => {
    const values = cols.map((c) => fold(row[c] ?? ""));
    if (values.every((v) => !v)) return;
    const key = values.join("\u0001");
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(i);
  });
  const sink = new Sink();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const first = rowNo(t, members[0]);
    for (const i of members.slice(1))
      sink.add({
        row: rowNo(t, i),
        column: names.join(" + "),
        value: cols.map((c) => t.rows[i][c] ?? "").join(" | "),
        code: "duplicate",
        message: `Повторяет строку ${first}`,
      });
  }
  return {
    check: "unique",
    title: `Уникальность: ${names.join(" + ")}`,
    total: sink.total,
    issues: sink.issues,
  };
}
function requiredCheck(t: Table, names: string[]): CheckResult {
  const cols = resolve(t.headers, names);
  const sink = new Sink();
  t.rows.forEach((row, i) =>
    cols.forEach((c, k) => {
      if (blank(row[c]))
        sink.add({
          row: rowNo(t, i),
          column: names[k],
          value: "",
          code: "required",
          message: "Обязательное поле не заполнено",
        });
    }),
  );
  return {
    check: "required",
    title: `Обязательные поля: ${names.join(", ")}`,
    total: sink.total,
    issues: sink.issues,
  };
}
const SCI = /^[+-]?\d+(\.\d+)?[eE][+-]?\d+$/;

function identifierCheck(t: Table, name: string, kind: string): CheckResult {
  const [col] = resolve(t.headers, [name]);
  const sink = new Sink();
  const expected: Record<string, number[]> = {
    ean13: [13],
    ean8: [8],
    upca: [12],
    gtin14: [14],
    barcode: [8, 12, 13, 14],
  };
  const digitsOnly = t.rows
    .map((r) => r[col] ?? "")
    .filter((v) => /^\d+$/.test(v.trim()));
  // «Типичная» длина цифровых кодов столбца: по ней находим потерянные ведущие нули артикулов.
  const lengthCount = new Map<number, number>();
  for (const v of digitsOnly)
    lengthCount.set(
      v.trim().length,
      (lengthCount.get(v.trim().length) ?? 0) + 1,
    );
  let typical = 0;
  let typicalCount = 0;
  for (const [len, n] of lengthCount)
    if (n > typicalCount) [typical, typicalCount] = [len, n];
  const typicalHasZero = digitsOnly.some(
    (v) => v.trim().length === typical && v.startsWith("0"),
  );
  t.rows.forEach((row, i) => {
    const raw = row[col] ?? "";
    if (blank(raw)) return;
    const value = raw.trim();
    const at = { row: rowNo(t, i), column: name, value: raw };
    if (raw !== value)
      sink.add({
        ...at,
        code: "spaces",
        message: "Пробелы в начале или конце значения",
      });
    if (SCI.test(value)) {
      sink.add({
        ...at,
        code: "scientific",
        message:
          "Экспоненциальная запись: Excel исказил код. Задайте столбцу текстовый формат и введите код заново",
      });
      return;
    }
    if (kind === "sku") {
      if (value.length > 64)
        sink.add({
          ...at,
          code: "bad_length",
          message: `Артикул длиннее 64 символов (${value.length})`,
        });
      else if (!/^[\p{L}\p{N}][\p{L}\p{N} ._\-/#+]*$/u.test(value))
        sink.add({
          ...at,
          code: "bad_chars",
          message: "Артикул содержит недопустимые символы",
        });
      else if (
        typicalHasZero &&
        /^\d+$/.test(value) &&
        value.length < typical &&
        typicalCount >= 3
      )
        sink.add({
          ...at,
          code: "lost_zero",
          message: `Возможно, потеряны ведущие нули (в столбце обычно ${typical} цифр)`,
        });
      return;
    }
    if (!/^\d+$/.test(value)) {
      sink.add({
        ...at,
        code: "non_digit",
        message: "Штрихкод должен состоять только из цифр",
      });
      return;
    }
    const lengths = expected[kind];
    if (!lengths.includes(value.length)) {
      // 12 цифр в столбце EAN-13: вероятно, Excel «съел» первый ноль
      if (kind === "ean13" && value.length === 12 && gtinValid("0" + value))
        sink.add({
          ...at,
          code: "lost_zero",
          message: "Потерян ведущий ноль: с нулём код корректен",
        });
      else
        sink.add({
          ...at,
          code: "bad_length",
          message: `Длина ${value.length}; ожидается ${lengths.join(" или ")}`,
        });
      return;
    }
    if (!gtinValid(value))
      sink.add({
        ...at,
        code: "bad_checksum",
        message: `Неверная контрольная цифра (ожидалась ${gtinCheckDigit(value.slice(0, -1))})`,
      });
  });
  const titles: Record<string, string> = {
    ean13: "EAN-13",
    ean8: "EAN-8",
    upca: "UPC-A",
    gtin14: "GTIN-14",
    barcode: "штрихкод",
    sku: "артикул",
  };
  return {
    check: "identifier",
    title: `Проверка столбца «${name}» (${titles[kind]})`,
    total: sink.total,
    issues: sink.issues,
  };
}

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
function anomalyCheck(t: Table, names: string[] | undefined): CheckResult {
  const cols = names ? resolve(t.headers, names) : t.headers.map((_, i) => i);
  const sink = new Sink();
  const now = today().year + 10;
  for (const col of cols) {
    const header = t.headers[col];
    const values = t.rows.map((r) => r[col] ?? "");
    const filled = values.filter((v) => !blank(v));
    if (filled.length < 3) continue;
    const numbers = filled.map((v) => Decimal.parse(v));
    const numericShare = numbers.filter(Boolean).length / filled.length;
    const dateShare = filled.filter((v) => parseDate(v)).length / filled.length;
    if (numericShare >= 0.8 && numbers.filter(Boolean).length >= 5) {
      const nums = values.map((v) => (blank(v) ? null : Decimal.parse(v)));
      const floats = nums
        .filter((n): n is Decimal => n !== null)
        .map((n) => n.toNumber())
        .sort((a, b) => a - b);
      const q1 = quantile(floats, 0.25);
      const q3 = quantile(floats, 0.75);
      const iqr = q3 - q1;
      t.rows.forEach((_, i) => {
        const v = values[i];
        if (blank(v)) return;
        const at = { row: rowNo(t, i), column: header, value: v };
        const n = nums[i];
        if (!n)
          sink.add({
            ...at,
            code: "not_number",
            message: "Не число в числовом столбце",
          });
        else if (n.isNegative())
          sink.add({
            ...at,
            code: "negative",
            message: "Отрицательное значение",
          });
        else if (
          floats.length >= 8 &&
          iqr > 0 &&
          (n.toNumber() > q3 + 3 * iqr || n.toNumber() < q1 - 3 * iqr)
        )
          sink.add({
            ...at,
            code: "outlier",
            message: `Значение резко выбивается из диапазона столбца (${q1} … ${q3})`,
          });
      });
    } else if (dateShare >= 0.8) {
      t.rows.forEach((_, i) => {
        const v = values[i];
        if (blank(v)) return;
        const d = parseDate(v);
        const at = { row: rowNo(t, i), column: header, value: v };
        if (!d)
          sink.add({
            ...at,
            code: "not_date",
            message: "Не дата в столбце дат",
          });
        else if (d.year < 1990 || d.year > now)
          sink.add({
            ...at,
            code: "date_range",
            message: "Подозрительная дата (до 1990 или далеко в будущем)",
          });
      });
    } else {
      const seen = new Map<string, string>();
      t.rows.forEach((_, i) => {
        const v = values[i];
        if (blank(v)) return;
        const at = { row: rowNo(t, i), column: header, value: v };
        if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v))
          sink.add({
            ...at,
            code: "control_chars",
            message: "Управляющие символы в тексте",
          });
        else if (v !== v.trim() || /\s{2,}/.test(v))
          sink.add({ ...at, code: "spaces", message: "Лишние пробелы" });
        const key = fold(v);
        const first = seen.get(key);
        if (first === undefined) seen.set(key, v);
        else if (first !== v && v.trim() !== first.trim())
          sink.add({
            ...at,
            code: "case_variant",
            message: `Тот же текст в другом написании: «${first}»`,
          });
      });
    }
  }
  return {
    check: "anomalies",
    title: "Поиск аномалий",
    total: sink.total,
    issues: sink.issues,
  };
}

export function runChecks(table: Table, checks: CheckSpec[]): CheckResult[] {
  return checks.map((spec) => {
    switch (spec.check) {
      case "unique":
        return uniqueCheck(table, spec.columns);
      case "required":
        return requiredCheck(table, spec.columns);
      case "identifier":
        return identifierCheck(table, spec.column, spec.kind);
      case "anomalies":
        return anomalyCheck(table, spec.columns);
    }
  });
}
