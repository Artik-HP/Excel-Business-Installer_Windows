import { Decimal } from "./decimal.js";
import { dayNumber, parseDate } from "./dates.js";
import { compileSafeRegex, safeTest } from "./safe-regex.js";
import { fold, normalizeKey } from "./similarity.js";

// Правила отбора строк: условия, объединённые И/ИЛИ/НЕ, с вложенными группами.
// Описание правила — обычные данные (JSON): его можно сохранить как шаблон и проверить схемой.
export {
  condOps,
  ruleSchema,
  countRuleNodes,
  type CondOp,
  type CondNode,
  type GroupNode,
  type RuleNode,
} from "../../shared/rules.js";
import {
  countRuleNodes,
  type CondOp,
  type RuleNode,
} from "../../shared/rules.js";

const MAX_NODES = 100;

export type OtherTable = { headers: string[]; rows: string[][] };
export type RuleOptions = { others?: Record<string, OtherTable>; rows?: string[][]; native?: (row: string[], column: number) => unknown };
export type RowPredicate = (row: string[]) => boolean;

const numeric = (s: string) => Decimal.parse(s);
/**
 * Запись с ведущим нулём («007», «0123», «00») — это код, а не число: артикулу «007» не равен «7».
 * Касается только записей из одних цифр с необязательной дробной частью; даты («05.03.2026»),
 * суммы с разделителями групп и «0,5» разбираются как раньше.
 */
const codeLike = (s: string) => /^[+-]?0\d+(?:[.,]\d+)?$/.test(s.replace(/\s/g, ""));
/**
 * Сравнение: числа → даты → текст (без регистра). `exact` — проверка равенства (=, ≠, «из списка»,
 * «изменилось»): коды с ведущим нулём сравниваются как текст, чтобы условие по артикулу 007
 * не захватывало артикулы 7, 07 и 7.0 и не переносило чужие товары. Для «больше/меньше/между» остаётся числовой порядок.
 */
function compareValues(
  left: string,
  right: string,
  matchCase: boolean,
  exact = false,
): number {
  if (exact && (codeLike(left) || codeLike(right))) {
    const x = matchCase ? left.trim() : fold(left);
    const y = matchCase ? right.trim() : fold(right);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  const a = numeric(left);
  const b = numeric(right);
  if (a && b) return a.cmp(b);
  const da = parseDate(left);
  const db = parseDate(right);
  if (da && db) return dayNumber(da) - dayNumber(db);
  const x = matchCase ? left.trim() : fold(left);
  const y = matchCase ? right.trim() : fold(right);
  return x < y ? -1 : x > y ? 1 : 0;
}
const words = (value: string | undefined) =>
  (value ?? "")
    .split(/[|;\n]/)
    .map((w) => w.trim())
    .filter(Boolean);

/**
 * Компилирует правило для набора заголовков: проверяет существование столбцов, разбирает
 * константы и регулярные выражения один раз. Неизвестный столбец — понятная ошибка до начала работы.
 */
export function compileRule(
  rule: RuleNode,
  headers: string[],
  options: RuleOptions = {},
): RowPredicate {
  countRuleNodes(rule);
  if (countRuleNodes(rule) > MAX_NODES)
    throw new Error(`Правило длиннее ${MAX_NODES} условий`);
  const indexOf = (
    name: string,
    where = headers,
    label = "Нет столбца",
  ): number => {
    const exact = where.indexOf(name);
    if (exact >= 0) return exact;
    const folded = fold(name);
    const matches = where
      .map((h, i) => [h, i] as const)
      .filter(([h]) => fold(h) === folded);
    if (matches.length === 1) return matches[0][1];
    throw new Error(`${label} «${name}»`);
  };
  const keyIndexes = new Map<string, Map<string, string[]>>();
  const otherIndex = (other: OtherTable, column: number, id: string) => {
    let map = keyIndexes.get(id);
    if (!map) {
      map = new Map();
      for (const row of other.rows) {
        const key = normalizeKey(row[column] ?? "");
        if (key && !map.has(key)) map.set(key, row);
      }
      keyIndexes.set(id, map);
    }
    return map;
  };
  const build = (node: RuleNode): RowPredicate => {
    if (node.type === "group") {
      const parts = node.rules.map(build);
      const test: RowPredicate = parts.length
        ? node.op === "and"
          ? (row) => parts.every((p) => p(row))
          : (row) => parts.some((p) => p(row))
        : () => true;
      return node.not ? (row) => !test(row) : test;
    }
    const field = indexOf(node.field);
    const right = node.valueField !== undefined ? indexOf(node.valueField) : -1;
    const constant = node.value ?? "";
    const matchCase = node.matchCase ?? false;
    const rhs = (row: string[]) => (right >= 0 ? (row[right] ?? "") : constant);
    const cmp = (row: string[], exact = false) =>
      compareValues(row[field] ?? "", rhs(row), matchCase, exact);
    const requireValue = () => {
      if (right < 0 && node.value === undefined)
        throw new Error(
          `Для условия «${node.op}» по столбцу «${node.field}» не задано значение`,
        );
    };
    let test: RowPredicate;
    switch (node.op) {
      case "missing":
        test = row => field >= row.length || row[field] === undefined;
        break;
      case "blank":
        test = row => row[field] === "" || options.native?.(row, field) === null;
        break;
      case "whitespace":
        test = row => typeof row[field] === "string" && row[field].length > 0 && row[field].trim() === "";
        break;
      case "numberZero":
        test = row => options.native ? options.native(row, field) === 0 : false;
        break;
      case "textZero":
        test = row => options.native ? options.native(row, field) === "0" : row[field] === "0";
        break;
      case "notZero":
        test = row => { const n = numeric(row[field] ?? ""); return n !== null && !n.isZero(); };
        break;
      case "duplicate":
      case "unique": {
        if (!options.rows) throw new Error("Для поиска дубликатов нужен полный набор строк; используйте торговые таблицы или инструмент поиска дубликатов");
        const key = (row: string[]) => JSON.stringify([typeof (options.native?.(row, field) ?? row[field]), options.native ? options.native(row, field) : row[field]]);
        const counts = new Map<string, number>();
        for (const row of options.rows) { const k = key(row); counts.set(k, (counts.get(k) ?? 0) + 1); }
        test = row => node.op === "duplicate" ? (counts.get(key(row)) ?? 0) > 1 : counts.get(key(row)) === 1;
        break;
      }
      case "eq":
        requireValue();
        test = (row) => cmp(row, true) === 0;
        break;
      case "ne":
        requireValue();
        test = (row) => cmp(row, true) !== 0;
        break;
      case "gt":
      case "gte":
      case "lt":
      case "lte": {
        requireValue();
        // Если одна из сторон не число/дата, сравнивать «больше/меньше» бессмысленно: строка не подходит.
        const comparable = (row: string[]) => {
          const l = row[field] ?? "";
          const r = rhs(row);
          return (numeric(l) && numeric(r)) || (parseDate(l) && parseDate(r));
        };
        test = (row) => {
          if (!comparable(row)) return false;
          const c = cmp(row);
          return node.op === "gt"
            ? c > 0
            : node.op === "gte"
              ? c >= 0
              : node.op === "lt"
                ? c < 0
                : c <= 0;
        };
        break;
      }
      case "between": {
        if (node.value === undefined || node.value2 === undefined)
          throw new Error(
            `Для условия «между» по столбцу «${node.field}» нужны два значения`,
          );
        test = (row) => {
          const v = row[field] ?? "";
          if (
            !(numeric(v) && numeric(node.value!) && numeric(node.value2!)) &&
            !(parseDate(v) && parseDate(node.value!) && parseDate(node.value2!))
          )
            return false;
          return (
            compareValues(v, node.value!, matchCase) >= 0 &&
            compareValues(v, node.value2!, matchCase) <= 0
          );
        };
        break;
      }
      case "empty":
        test = (row) => !(row[field] ?? "").trim();
        break;
      case "notEmpty":
        test = (row) => !!(row[field] ?? "").trim();
        break;
      case "contains":
      case "notContains":
      case "startsWith":
      case "endsWith": {
        const list = words(node.value).map((w) => (matchCase ? w : fold(w)));
        if (!list.length)
          throw new Error(
            `Для условия по столбцу «${node.field}» не заданы слова`,
          );
        test = (row) => {
          const text = matchCase
            ? (row[field] ?? "").trim()
            : fold(row[field] ?? "");
          const hit = list.some((w) =>
            node.op === "startsWith"
              ? text.startsWith(w)
              : node.op === "endsWith"
                ? text.endsWith(w)
                : text.includes(w),
          );
          return node.op === "notContains" ? !hit : hit;
        };
        break;
      }
      case "regex": {
        const re = compileSafeRegex(constant, matchCase ? "u" : "iu");
        test = (row) => safeTest(re, row[field] ?? "");
        break;
      }
      case "notIn":
      case "in": {
        const list = words(node.value);
        if (!list.length) throw new Error("Укажите хотя бы одно значение списка");
        test = (row) =>
          list.some(
            (item) =>
              compareValues(row[field] ?? "", item, matchCase, true) === 0,
          ) !== (node.op === "notIn");
        break;
      }
      case "dateBetween":
      case "dateBefore":
      case "dateAfter": {
        const from = parseDate(
          node.op === "dateBefore" ? "" : (node.value ?? ""),
        );
        const to = parseDate(
          node.op === "dateBetween"
            ? (node.value2 ?? "")
            : node.op === "dateBefore"
              ? (node.value ?? "")
              : "",
        );
        if (node.op !== "dateBefore" && !from)
          throw new Error(`Некорректная дата «${node.value ?? ""}»`);
        if (node.op !== "dateAfter" && !to)
          throw new Error(
            `Некорректная дата «${node.op === "dateBefore" ? node.value : node.value2}»`,
          );
        const lo = from ? dayNumber(from) : -Infinity;
        const hi = to ? dayNumber(to) : Infinity;
        test = (row) => {
          const d = parseDate(row[field] ?? "");
          if (!d) return false;
          const n = dayNumber(d);
          return node.op === "dateBefore"
            ? n <= hi
            : node.op === "dateAfter"
              ? n >= lo
              : n >= lo && n <= hi;
        };
        break;
      }
      case "inOther":
      case "notInOther": {
        const other = options.others?.[node.other ?? ""];
        if (!other)
          throw new Error(
            `Не выбрана вторая таблица для условия по столбцу «${node.field}»`,
          );
        const column = indexOf(
          node.otherField ?? "",
          other.headers,
          "Во второй таблице нет столбца",
        );
        const map = otherIndex(other, column, `${node.other}:${column}`);
        test = (row) => {
          const key = normalizeKey(row[field] ?? "");
          const found = key !== "" && map.has(key);
          return node.op === "inOther" ? found : !found;
        };
        break;
      }
      case "changed": {
        const other = options.others?.[node.other ?? ""];
        if (!other)
          throw new Error(
            `Не выбрана вторая таблица для сравнения «${node.field}»`,
          );
        const compared = indexOf(
          node.otherField ?? "",
          other.headers,
          "Во второй таблице нет столбца",
        );
        const keyHere = indexOf(node.keyField ?? "");
        const keyThere = indexOf(
          node.otherKey ?? "",
          other.headers,
          "Во второй таблице нет ключевого столбца",
        );
        const map = otherIndex(other, keyThere, `${node.other}:${keyThere}`);
        test = (row) => {
          const match = map.get(normalizeKey(row[keyHere] ?? ""));
          if (!match) return false; // нет пары — это не «изменилось», а «отсутствует» (см. notInOther)
          return (
            compareValues(
              row[field] ?? "",
              match[compared] ?? "",
              matchCase,
              true,
            ) !== 0
          );
        };
        break;
      }
    }
    const inner = test;
    return node.not ? (row) => !inner(row) : inner;
  };
  return build(rule);
}

/** Краткое описание правила для интерфейса и журнала. */
export function describeRule(rule: RuleNode): string {
  if (rule.type === "group") {
    const parts = rule.rules.map(describeRule);
    const joined = parts.length
      ? parts.join(rule.op === "and" ? " И " : " ИЛИ ")
      : "все строки";
    return rule.not
      ? `НЕ (${joined})`
      : parts.length > 1
        ? `(${joined})`
        : joined;
  }
  const names: Record<CondOp, string> = {
    eq: "=",
    ne: "≠",
    gt: ">",
    gte: "≥",
    lt: "<",
    lte: "≤",
    between: "между",
    empty: "пусто",
    notEmpty: "заполнено",
    contains: "содержит",
    notContains: "не содержит",
    startsWith: "начинается с",
    endsWith: "заканчивается на",
    regex: "соответствует",
    in: "из списка",
    dateBetween: "дата между",
    // Границы включаются (как в интерфейсе: «дата не позже» / «дата не раньше»), поэтому так и пишем в журнале.
    dateBefore: "дата не позже",
    dateAfter: "дата не раньше",
    inOther: "есть во второй таблице",
    notInOther: "нет во второй таблице",
    changed: "изменилось",
    notIn: "не из списка", missing: "поле отсутствует", blank: "пустая ячейка", whitespace: "только пробелы", numberZero: "число 0", textZero: 'текст "0"', notZero: "ненулевое число", duplicate: "дубликат", unique: "уникально",
  };
  const value =
    rule.valueField !== undefined
      ? `[${rule.valueField}]`
      : rule.value !== undefined
        ? `«${rule.value}»${rule.value2 !== undefined ? ` и «${rule.value2}»` : ""}`
        : "";
  const text = `[${rule.field}] ${names[rule.op]}${value ? " " + value : ""}`;
  return rule.not ? `НЕ ${text}` : text;
}
