// Независимый вычислитель условий отбора для проверки движка правил (src/core/table/rules.ts).
// Написан по описанию в docs/TRADING.md и руководству, а не по коду движка: сравнение двух реализаций
// ловит ошибки в логике И/ИЛИ/НЕ, пустых ячейках, регистре, «ё», числах и артикулах с ведущими нулями.
export type Cell = string | number | null;
export type OracleNode =
  | { type: "cond"; field: string; op: string; value?: string; value2?: string; valueField?: string; not?: boolean }
  | { type: "group"; op: "and" | "or"; not?: boolean; rules: OracleNode[] };

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

const norm = (s: unknown) =>
  String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/\s+/g, " ")
    .trim();
const plainNumber = (s: string) => /^[+-]?(0|[1-9]\d*)([.,]\d+)?$/.test(s.replace(/\s/g, ""));
const asNumber = (s: string) => Number(s.replace(/\s/g, "").replace(",", "."));
/** Равенство: числа без ведущих нулей — по значению, всё остальное (в том числе «007») — как текст без регистра. */
function same(cell: unknown, constant: string): boolean {
  const a = String(cell ?? "").trim();
  const b = constant.trim();
  if (plainNumber(a) && plainNumber(b)) return asNumber(a) === asNumber(b);
  return norm(a) === norm(b);
}

export function evalNode(node: OracleNode, row: Cell[], headers: string[]): boolean {
  if (node.type === "group") {
    const parts = node.rules.map((n) => evalNode(n, row, headers));
    const v = node.rules.length === 0 ? true : node.op === "and" ? parts.every(Boolean) : parts.some(Boolean);
    return node.not ? !v : v;
  }
  const cell = row[headers.indexOf(node.field)];
  const text = String(cell ?? "");
  const other = node.valueField === undefined ? undefined : String(row[headers.indexOf(node.valueField)] ?? "");
  const constant = other ?? node.value ?? "";
  const words = (node.value ?? "")
    .split(/[|;\n]/)
    .map((w) => w.trim())
    .filter(Boolean);
  let v = false;
  switch (node.op) {
    case "eq": v = same(cell, constant); break;
    case "ne": v = !same(cell, constant); break;
    case "in": v = words.some((w) => same(cell, w)); break;
    case "notIn": v = !words.some((w) => same(cell, w)); break;
    case "contains": v = words.some((w) => norm(text).includes(norm(w))); break;
    case "startsWith": v = words.some((w) => norm(text).startsWith(norm(w))); break;
    case "empty": v = text.trim() === ""; break;
    case "notEmpty": v = text.trim() !== ""; break;
    case "gt": case "gte": case "lt": case "lte": {
      if (!plainNumber(text.trim()) || !plainNumber(constant)) break;
      const a = asNumber(text), b = asNumber(constant);
      v = node.op === "gt" ? a > b : node.op === "gte" ? a >= b : node.op === "lt" ? a < b : a <= b;
      break;
    }
    case "between": {
      if (!plainNumber(text.trim()) || !plainNumber(node.value ?? "") || !plainNumber(node.value2 ?? "")) break;
      const a = asNumber(text);
      v = a >= asNumber(node.value!) && a <= asNumber(node.value2!);
      break;
    }
    // операции торговых таблиц: различают пустую ячейку, пробелы, число 0 и текст "0"
    case "blank": v = cell === null || text === ""; break;
    case "whitespace": v = text.length > 0 && text.trim() === ""; break;
    case "numberZero": v = typeof cell === "number" && cell === 0; break;
    case "textZero": v = cell === "0"; break;
    case "notZero": v = plainNumber(text.trim()) && asNumber(text) !== 0; break;
    default: throw new Error("op " + node.op);
  }
  return node.not ? !v : v;
}

export const categories = ["Чай", "чай", "Кофе", "Сок", "Чай чёрный", "Чай зелёный", "", "  ", "Сладости"];
export const brands = ["Lipton", "lipton", "Jardin", "A-1", "007", "7", "07", "", "Ahmad"];
export const notes = ["", " ", "акция", "Акция!", "новинка", "ё", "е"];

/** Случайное условие над столбцами Category, Brand, Stock, Sales, Reserve, Note. */
export function randomCond(r: () => number, trade = false): OracleNode {
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)];
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const k = int(0, trade ? 7 : 6);
  const not = r() < 0.15;
  if (k === 0) return { type: "cond", field: "Category", op: pick(["eq", "ne", "contains", "startsWith"]), value: pick(["чай", "Кофе", "Чай чёрный", "чай|сок", "сладости"]), not };
  if (k === 1) return { type: "cond", field: "Category", op: pick(["empty", "notEmpty"]), not };
  if (k === 2) return { type: "cond", field: "Brand", op: pick(["eq", "ne", "in", "notIn"]), value: pick(["lipton", "007", "7", "007|jardin", "A-1", "07|7"]), not };
  if (k === 3) return { type: "cond", field: pick(["Stock", "Sales", "Reserve"]), op: pick(["gt", "gte", "lt", "lte", "eq", "ne"]), value: String(int(0, 40)), not };
  if (k === 4) return { type: "cond", field: pick(["Stock", "Sales"]), op: "between", value: String(int(0, 15)), value2: String(int(10, 45)), not };
  if (k === 5) return { type: "cond", field: "Note", op: pick(["empty", "notEmpty", "contains"]), value: pick(["акция", "ё"]), not };
  // сравнение с другим столбцом той же строки: «остаток больше резерва»
  if (k === 6) return { type: "cond", field: pick(["Stock", "Sales"]), op: pick(["gt", "gte", "lt", "lte", "eq", "ne"]), valueField: pick(["Stock", "Sales", "Reserve"]), not };
  return { type: "cond", field: pick(["Note", "Category", "Stock", "Reserve"]), op: pick(["blank", "whitespace", "numberZero", "textZero", "notZero"]), not };
}
export function randomTree(r: () => number, depth = 0, trade = false): OracleNode {
  if (depth >= 2 || r() < 0.35) return randomCond(r, trade);
  const count = Math.floor(r() * 4);
  return {
    type: "group",
    op: r() < 0.5 ? "and" : "or",
    not: r() < 0.2,
    rules: Array.from({ length: count }, () => randomTree(r, depth + 1, trade)),
  };
}
