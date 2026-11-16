import {
  assistantTableOpSchema,
  type AssistantTableOp,
} from "../../shared/assistant-table-ops.js";
import type { ExcelSheet } from "../../shared/contracts.js";
import type { CleanReport } from "../../shared/clean.js";
import { applyClean } from "../table/clean.js";
import {
  nativeRows,
  rememberCellValues,
  type NativeCell,
} from "../table/cell-values.js";
import { Decimal } from "../table/decimal.js";
import { compileRule } from "../table/rules.js";
import { LIMITS } from "../table/sheet.js";

// Bound rectangular allocation as well as individual dimensions.
const MAX_CELLS = Math.floor(LIMITS.maxStructuredBytes / 8);
function dimensions(rows: number, columns: number) {
  if (
    rows > LIMITS.maxRows ||
    columns > LIMITS.maxColumns ||
    rows * columns > MAX_CELLS
  )
    throw new Error(
      "Таблица превышает ограничения по числу строк, столбцов или ячеек",
    );
}
function validate(sheet: ExcelSheet) {
  dimensions(sheet.rows.length, sheet.headers.length);
  if (new Set(sheet.headers).size !== sheet.headers.length)
    throw new Error("Заголовки столбцов повторяются");
  for (const row of sheet.rows) {
    if (row.length !== sheet.headers.length)
      throw new Error(
        "Число ячеек в строке должно совпадать с числом заголовков",
      );
    if (row.some((v) => v.length > LIMITS.maxCell))
      throw new Error("Длина значения ячейки превышает ограничение");
  }
  if (
    sheet.rowNumbers &&
    (sheet.rowNumbers.length !== sheet.rows.length ||
      sheet.rowNumbers.some((n) => !Number.isSafeInteger(n) || n < 1) ||
      new Set(sheet.rowNumbers).size !== sheet.rowNumbers.length)
  )
    throw new Error("Некорректные номера строк");
}
function column(headers: string[], name: string): number {
  const index = headers.indexOf(name);
  if (index < 0) throw new Error(`Столбец не найден: ${name}`);
  return index;
}
function unique(names: string[]) {
  if (new Set(names).size !== names.length)
    throw new Error("Имена выходных столбцов повторяются");
}

/** Pure, bounded table operations. Lookup keys use exact text, including leading zeros.
 * count(column) counts nonblank cells; other metrics reject nonblank nonnumeric cells.
 * Empty numeric groups yield sum=0 and mean/min/max="". Means round to 30 places.
 */
export function applyAssistantTableOp(
  sheet: ExcelSheet,
  op: AssistantTableOp,
  sheets: ExcelSheet[],
): { sheet: ExcelSheet; reports: CleanReport[] } {
  op = assistantTableOpSchema.parse(op);
  validate(sheet);
  if (
    op.op !== "appendRows" &&
    op.op !== "appendSheet" &&
    op.op !== "updateRows" &&
    op.op !== "lookup" &&
    op.op !== "aggregate"
  ) {
    const result = applyClean(sheet, [op], {
      others: Object.fromEntries(sheets.map((s) => [s.name, s])),
    });
    const output = { ...sheet, ...result.table };
    validate(output);
    return { sheet: output, reports: result.reports };
  }
  const report: CleanReport = {
    op: "fill",
    label: {
      appendRows: "Добавление строк",
      appendSheet: "Объединение строк листов",
      updateRows: "Обновление строк по условию",
      lookup: "Подстановка значений по ключу",
      aggregate: "Группировка и расчёт показателей",
    }[op.op],
    changed: 0,
    removed: 0,
    added: 0,
    errors: 0,
    examples: [],
    warnings: [],
  };
  let headers = sheet.headers.slice();
  let rows = sheet.rows.map((r) => r.slice());
  let numbers = sheet.rowNumbers?.slice() ?? rows.map((_, i) => i + 2);
  let native = nativeRows(sheet);
  const set = (
    r: number,
    c: number,
    value: string,
    source: NativeCell = value,
  ) => {
    const before = rows[r][c] ?? "";
    if (before !== value) {
      report.changed++;
      if (report.examples.length < 5)
        report.examples.push({
          row: numbers[r],
          column: headers[c],
          before,
          after: value,
        });
    }
    rows[r][c] = value;
    native[r][c] = source;
  };
  if (op.op === "appendSheet") {
    const source = sheets.filter((s) => s.name === op.sourceSheet);
    if (source.length !== 1)
      throw new Error("Лист источника не найден или неоднозначен");
    validate(source[0]);
    if (source[0].headers.length !== headers.length)
      throw new Error("Для объединения листов нужны одинаковые заголовки");
    const mapping = headers.map((name) => column(source[0].headers, name));
    dimensions(rows.length + source[0].rows.length, headers.length);
    let next = sheet.headerRow ?? 1;
    for (const n of numbers) next = Math.max(next, n);
    if (!Number.isSafeInteger(next + source[0].rows.length))
      throw new Error("Превышен предел номера строки");
    const sourceNative = nativeRows(source[0]);
    source[0].rows.forEach((row, i) => {
      rows.push(mapping.map((c) => row[c]));
      native.push(mapping.map((c) => sourceNative[i][c]));
      numbers.push(++next);
    });
    report.added = source[0].rows.length;
  } else if (op.op === "appendRows") {
    dimensions(rows.length + op.rows.length, headers.length);
    if (op.rows.some((r) => r.length !== headers.length))
      throw new Error(
        "Число ячеек в добавляемой строке должно совпадать с числом заголовков",
      );
    let next = sheet.headerRow ?? 1;
    for (const n of numbers) next = Math.max(next, n);
    if (!Number.isSafeInteger(next + op.rows.length))
      throw new Error("Превышен предел номера строки");
    for (const row of op.rows) {
      rows.push(row.slice());
      native.push(row.slice());
      numbers.push(++next);
    }
    report.added = op.rows.length;
  } else if (op.op === "updateRows") {
    const values = Object.entries(op.values).map(
      ([key, value]) => [column(headers, key), value] as const,
    );
    const nativeByRow = new Map(
      sheet.rows.map((row, r) => [row, native[r].slice()]),
    );
    const test = compileRule(op.rule, headers, {
      rows: sheet.rows,
      others: Object.fromEntries(sheets.map((s) => [s.name, s])),
      native: (row, c) => nativeByRow.get(row)?.[c],
    });
    sheet.rows.forEach((row, r) => {
      if (test(row)) for (const [c, value] of values) set(r, c, value);
    });
  } else if (op.op === "lookup") {
    const sources = sheets.filter((s) => s.name === op.sourceSheet);
    if (sources.length !== 1)
      throw new Error("Исходный лист не найден или его имя неоднозначно");
    const source = sources[0];
    validate(source);
    const key = column(headers, op.key),
      sourceKey = column(source.headers, op.sourceKey);
    unique(op.columns.map((c) => c.to));
    if (op.columns.some((c) => c.to === op.key))
      throw new Error("Подстановка не может перезаписывать ключевой столбец");
    const mappings = op.columns.map((c) => {
      const from = column(source.headers, c.from);
      if (!headers.includes(c.to)) headers.push(c.to);
      return { from, to: column(headers, c.to) };
    });
    dimensions(rows.length, headers.length);
    const index = new Map<string, number>();
    source.rows.forEach((row, r) => {
      if (!row[sourceKey].trim()) return;
      if (index.has(row[sourceKey]))
        throw new Error(`Ключ исходного листа повторяется: ${row[sourceKey]}`);
      index.set(row[sourceKey], r);
    });
    const sourceNative = nativeRows(source);
    rows.forEach((row, r) => {
      while (row.length < headers.length) {
        row.push("");
        native[r].push("");
      }
      const found = row[key].trim() ? index.get(row[key]) : undefined;
      if (found === undefined && op.unmatched === "fail")
        throw new Error(`Для ключа не найдено соответствие: ${row[key]}`);
      for (const c of mappings) {
        if (found !== undefined)
          set(r, c.to, source.rows[found][c.from], sourceNative[found][c.from]);
        else if (op.unmatched === "blank") set(r, c.to, "");
      }
    });
  } else {
    const groups = op.groupBy.map((n) => column(headers, n));
    unique([...op.groupBy, ...op.metrics.map((m) => m.name)]);
    const metrics = op.metrics.map((m) => {
      if (!m.column && m.fn !== "count")
        throw new Error(`Для показателя требуется столбец: ${m.name}`);
      return { ...m, index: m.column ? column(headers, m.column) : -1 };
    });
    type State = { count: number; sum: Decimal; min?: Decimal; max?: Decimal };
    const buckets = new Map<
      string,
      { keys: string[]; values: NativeCell[]; states: State[] }
    >();
    const bucket = (keys: string[], values: NativeCell[]) => {
      const key = JSON.stringify(keys);
      let b = buckets.get(key);
      if (!b) {
        b = {
          keys,
          values,
          states: metrics.map(() => ({ count: 0, sum: Decimal.zero })),
        };
        buckets.set(key, b);
      }
      return b;
    };
    if (!groups.length) bucket([], []);
    rows.forEach((row, r) => {
      const b = bucket(
        groups.map((c) => row[c]),
        groups.map((c) => native[r][c]),
      );
      metrics.forEach((m, i) => {
        const text = m.index < 0 ? "" : row[m.index];
        if (m.index >= 0 && !text.trim()) return;
        const state = b.states[i];
        state.count++;
        if (m.fn === "count") return;
        const value = Decimal.parse(text);
        if (!value)
          throw new Error(
            `Нечисловое значение в столбце ${m.column}, строка ${numbers[r]}`,
          );
        state.sum = state.sum.add(value);
        if (!state.min || value.cmp(state.min) < 0) state.min = value;
        if (!state.max || value.cmp(state.max) > 0) state.max = value;
      });
    });
    headers = [...op.groupBy, ...metrics.map((m) => m.name)];
    dimensions(buckets.size, headers.length);
    rows = [];
    native = [];
    numbers = [];
    for (const b of buckets.values()) {
      const values = metrics.map((m, i) => {
        const s = b.states[i];
        if (m.fn === "count") return String(s.count);
        if (m.fn === "sum") return s.sum.toString();
        if (m.fn === "mean")
          return s.count ? s.sum.div(Decimal.of(s.count), 30)!.toString() : "";
        return (m.fn === "min" ? s.min : s.max)?.toString() ?? "";
      });
      rows.push([...b.keys, ...values]);
      native.push([...b.values, ...values]);
      numbers.push(rows.length + 1);
    }
    report.removed = sheet.rows.length;
    report.added = rows.length;
    if (metrics.some((m) => m.fn === "mean"))
      report.warnings.push(
        "Средние значения округляются до 30 знаков после запятой.",
      );
    report.warnings.push(
      "Числовые результаты сохранены как текст для сохранения десятичной точности.",
    );
  }
  const output: ExcelSheet = { ...sheet, headers, rows, rowNumbers: numbers };
  validate(output);
  rememberCellValues(output, new Map(numbers.map((n, i) => [n, native[i]])));
  return { sheet: output, reports: [report] };
}
