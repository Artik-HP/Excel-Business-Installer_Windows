import type { SmartMoveField } from "../../shared/smart-move.js";
import type { RuleNode } from "../../shared/rules.js";
import { fold } from "../table/similarity.js";

// Набор данных для движка умных перемещений. Не зависит от источника: адаптеры строят его из учёта
// (SQLite) или из Excel-таблиц, движок видит одинаковые строки «магазин × товар».

/** Значение для условий в единицах пользователя (штуки, рубли/гривны). null — пусто/нет данных. */
export type Cell = string | number | boolean | null;
export type ColumnDef = SmartMoveField;
export type StoreInfo = {
  key: string;
  name: string;
  /** Есть ли у магазина данные о продажах за период; без них продажи товара — «неизвестно», а не 0. */
  salesKnown: boolean;
};
export type SmartRow = {
  store: string;
  sku: string;
  name: string;
  unit: "pcs" | "kg" | "l";
  product: string | null;
  /** Физический остаток, тысячные доли. */
  stock: number;
  reserved: number;
  /** Идёт к этому магазину (перемещения «в пути»). */
  incoming: number;
  /** Продажи за период; null — данных нет. */
  sales: number | null;
  /** Минимальный остаток карточки/столбца. */
  minimum: number;
  maximum: number | null;
  pack: number | null;
  priority: number | null;
  weight: number | null;
  cells: Record<string, Cell>;
};
export type Dataset = {
  columns: ColumnDef[];
  stores: StoreInfo[];
  rows: SmartRow[];
  periodDays: number;
  /**
   * allStores — отсутствующая пара «магазин × товар» законный получатель с нулевым остатком (учёт);
   * existing — получателями могут быть только перечисленные строки (Excel: строку нельзя придумать).
   */
  candidates: "allStores" | "existing";
  synthesize?: (store: StoreInfo, like: SmartRow) => SmartRow;
  /** Блокирующие проблемы данных (например, повреждённый лист): план не строится. */
  problems?: string[];
  /** Предупреждения источника данных. */
  warnings?: string[];
};

/** Тысячные доли → десятичная запись без хвостовых нулей: 2500 → «2.5». Целочисленная арифметика. */
export function unitsText(thousandths: number): string {
  const sign = thousandths < 0 ? "-" : "";
  const abs = Math.abs(thousandths);
  const whole = Math.trunc(abs / 1000);
  const frac = String(abs % 1000)
    .padStart(3, "0")
    .replace(/0+$/, "");
  return sign + whole + (frac ? "." + frac : "");
}
/** Копейки → «12.34». */
export function moneyText(kopecks: number): string {
  const sign = kopecks < 0 ? "-" : "";
  const abs = Math.abs(kopecks);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}
export function cellText(value: Cell | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" && Number.isFinite(value))
    return String(Number(value.toPrecision(15)));
  return String(value);
}

/** Имя столбца → каноническое имя: точное совпадение, затем без регистра/пунктуации, затем синоним. */
export function columnResolver(columns: ColumnDef[]) {
  const exact = new Map<string, string>();
  const byFold = new Map<string, string | null>();
  const add = (key: string, canonical: string) => {
    const f = fold(key);
    if (!f) return;
    const prev = byFold.get(f);
    byFold.set(f, prev === undefined || prev === canonical ? canonical : null);
  };
  for (const c of columns) {
    exact.set(c.name, c.name);
    add(c.name, c.name);
  }
  // Синонимы вторичны: точное имя столбца пользователя никогда не перекрывается синонимом.
  const own = new Set(byFold.keys());
  for (const c of columns)
    for (const a of c.aliases) if (!own.has(fold(a))) add(a, c.name);
  return (name: string): string | undefined => {
    if (exact.has(name)) return name;
    const hit = byFold.get(fold(name));
    return hit ?? undefined;
  };
}

/** Неизвестный столбец в условии: движок формулирует сообщение на языке интерфейса. */
export class UnknownColumnError extends Error {
  constructor(
    readonly column: string,
    readonly known: string[],
  ) {
    super(
      `Нет столбца «${column}». Доступны: ${known.slice(0, 40).join(", ")}${known.length > 40 ? "…" : ""}`,
    );
  }
}

/** Копия правила с каноническими именами столбцов. Неизвестный столбец — понятная ошибка. */
export function resolveRule(
  rule: RuleNode,
  resolve: (name: string) => string | undefined,
  known: string[],
): RuleNode {
  const field = (name: string) => {
    const hit = resolve(name);
    if (!hit) throw new UnknownColumnError(name, known);
    return hit;
  };
  const walk = (node: RuleNode): RuleNode =>
    node.type === "group"
      ? { ...node, rules: node.rules.map(walk) }
      : {
          ...node,
          field: field(node.field),
          ...(node.valueField !== undefined
            ? { valueField: field(node.valueField) }
            : {}),
        };
  return walk(rule);
}
