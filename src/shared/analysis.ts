import { z } from "zod";
import { id, text, dayString } from "./primitives.js";

// Аналитика: сравнение периодов, ABC/XYZ, оборачиваемость, неликвид, маржа, тепловая карта,
// финансовые срезы и конструктор отчётов. Все действия только читают данные.
const period = {
  store: id.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
};
const limit = z.number().int().min(1).max(5000).default(1000);

// ---------- конструктор отчётов ----------
export const reportDatasets = [
  "sales",
  "stock",
  "movements",
  "purchases",
] as const;
export type ReportDataset = (typeof reportDatasets)[number];
export const reportCharts = ["table", "bar", "line", "pie"] as const;
export const reportDefinition = z.object({
  dataset: z.enum(reportDatasets),
  /** Группировки (из белого списка набора данных), до трёх. */
  groupBy: z.array(z.string().max(40)).max(3).default([]),
  measures: z.array(z.string().max(40)).min(1).max(6),
  filters: z
    .object({
      store: id.optional(),
      supplier: id.optional(),
      category: z.string().max(150).optional(),
      from: dayString.optional(),
      to: dayString.optional(),
      search: z.string().trim().max(200).optional(),
      /** Вид документа (для движений) или статус заказа (для закупок). */
      kind: z.string().max(40).optional(),
    })
    .default({}),
  sort: z
    .object({
      by: z.string().max(40),
      dir: z.enum(["asc", "desc"]).default("desc"),
    })
    .optional(),
  limit: z.number().int().min(1).max(5000).default(500),
  chart: z.enum(reportCharts).default("table"),
});
export type ReportDefinition = z.output<typeof reportDefinition>;
export type ReportDefinitionInput = z.input<typeof reportDefinition>;

export const analysisActions = {
  kpiCompare: z.object({ ...period }),
  /** Сравнение торговых точек по остаткам и продажам; только чтение. */
  storeCompare: z.object({ from: period.from, to: period.to }),
  abcXyz: z.object({
    ...period,
    metric: z.enum(["revenue", "profit", "qty"]).default("revenue"),
    /** Доля накопленного итога для группы A и A+B, %. */
    aShare: z.number().int().min(1).max(99).default(80),
    bShare: z.number().int().min(2).max(100).default(95),
    bucket: z.enum(["month", "week"]).default("month"),
    /** Границы коэффициента вариации для X и Y, %. */
    xCv: z.number().int().min(1).max(500).default(10),
    yCv: z.number().int().min(1).max(1000).default(25),
    limit,
  }).refine(value => value.aShare < value.bShare, "Доля A должна быть меньше доли A+B")
    .refine(value => value.xCv <= value.yCv, "Порог X не может превышать порог Y"),
  turnover: z.object({ ...period, limit }),
  deadStock: z.object({
    store: id.optional(),
    days: z.number().int().min(1).max(3650).default(90),
    limit,
  }),
  lowMargin: z.object({
    ...period,
    /** Порог маржи в сотых долях процента: 15,00 % = 1500. */
    thresholdBp: z.number().int().min(0).max(10000).default(1500),
    basis: z.enum(["sales", "catalog"]).default("sales"),
    limit,
  }),
  heatmap: z.object({ ...period }),
  financial: z.object({ ...period }),
  reportCatalog: z.object({}),
  reportRun: z.object({ definition: reportDefinition }),
  reportViews: z.object({}),
  reportViewSave: z.object({
    id: id.optional(),
    name: text,
    definition: reportDefinition,
  }),
  reportViewDelete: z.object({ id }),
  reportExport: z.object({ definition: reportDefinition }),
};

// ---------- результаты ----------
export type KpiSet = {
  revenue: number;
  cost: number;
  profit: number;
  /** Маржа, сотые доли процента; null — выручки нет. */
  marginBp: number | null;
  sales: number;
  returns: number;
  /** Средний чек (по продажам, без учёта возвратов). */
  average: number;
  /** Продано единиц (за вычетом возвратов), тысячные доли. */
  units: number;
  discounts: number;
};
export type KpiDelta = { abs: number; percent: number | null };
export type KpiCompare = {
  current: KpiSet;
  previous: KpiSet | null;
  deltas: Record<keyof KpiSet, KpiDelta> | null;
  range: { from: string | null; to: string | null };
  previousRange: { from: string; to: string } | null;
  /** Текущая стоимость остатков (на «сейчас», сравнения нет). */
  inventoryValue: number;
};
export type AbcClass = "A" | "B" | "C";
export type XyzClass = "X" | "Y" | "Z";
export type AbcRow = {
  product: string;
  sku: string;
  name: string;
  category: string;
  qty: number;
  revenue: number;
  profit: number;
  value: number;
  /** Доля в итоге, сотые доли процента. */
  shareBp: number;
  cumulativeBp: number;
  abc: AbcClass;
  /** Коэффициент вариации спроса, сотые доли процента; null — мало данных. */
  cvBp: number | null;
  xyz: XyzClass | null;
};
export type AbcXyzResult = {
  metric: "revenue" | "profit" | "qty";
  rows: AbcRow[];
  total: number;
  products: number;
  buckets: number;
  /** Матрица: количество товаров в каждой ячейке ABC × XYZ («-» — XYZ не определён). */
  matrix: Record<AbcClass, Record<XyzClass | "-", number>>;
  range: { from: string | null; to: string | null };
};
export type TurnoverRow = {
  product: string;
  sku: string;
  name: string;
  category: string;
  openingValue: number;
  closingValue: number;
  averageValue: number;
  cogs: number;
  /** Оборачиваемость (раз за период); null — нет среднего запаса. */
  turns: number | null;
  /** Дней запаса при такой оборачиваемости; null — продаж не было. */
  daysOfStock: number | null;
};
export type TurnoverResult = {
  rows: TurnoverRow[];
  periodDays: number;
  totals: {
    openingValue: number;
    closingValue: number;
    cogs: number;
    turns: number | null;
    daysOfStock: number | null;
  };
};
export type DeadStockRow = {
  product: string;
  sku: string;
  name: string;
  category: string;
  qty: number;
  value: number;
  lastSale: string | null;
  lastMovement: string | null;
  /** Дней без продаж (null — не продавался никогда). */
  daysSinceSale: number | null;
  bucket: "30" | "60" | "90" | "180" | "more" | "never";
};
export type DeadStockResult = {
  rows: DeadStockRow[];
  totalValue: number;
  byBucket: Record<DeadStockRow["bucket"], { count: number; value: number }>;
};
export type LowMarginRow = {
  product: string;
  sku: string;
  name: string;
  category: string;
  revenue: number;
  cost: number;
  /** Маржа, сотые доли процента; null — выручки нет. */
  marginBp: number | null;
  /** Цена и закупка из каталога (для basis = catalog). */
  price: number;
  catalogCost: number;
};
export type HeatmapResult = {
  /** Продаж по дням недели (0 — воскресенье) и часам. */
  counts: number[][];
  revenue: number[][];
  max: number;
};
export type FinancialResult = {
  stockByCategory: { name: string; value: number; qty: number }[];
  stockByStore: { name: string; value: number }[];
  profitByCategory: {
    name: string;
    revenue: number;
    cost: number;
    profit: number;
    marginBp: number | null;
  }[];
  priceMoves: {
    product: string;
    sku: string;
    name: string;
    kind: string;
    from: number;
    to: number;
    percent: number | null;
    changes: number;
  }[];
  purchases: {
    month: string;
    supplier: string;
    ordered: number;
    received: number;
    orders: number;
  }[];
};

export type ReportColumn = {
  key: string;
  kind: "dim" | "qty" | "money" | "percent" | "count" | "days";
  /** Русская подпись (для экспорта; интерфейс подставляет свой перевод). */
  label: string;
};
export type ReportResult = {
  columns: ReportColumn[];
  rows: (string | number | null)[][];
  /** Итоги по измерениям-величинам (для долей пересчитываются, а не суммируются). */
  totals: (string | number | null)[];
  /** Число групп до ограничения; итоги относятся ко всему отбору. */
  totalRows: number;
  truncated: boolean;
  definition: ReportDefinition;
};
export type ReportView = {
  id: string;
  name: string;
  definition: ReportDefinition;
  updated: string;
};
export type ReportCatalog = Record<
  ReportDataset,
  {
    dimensions: { key: string; label: string }[];
    measures: { key: string; label: string; kind: ReportColumn["kind"] }[];
  }
>;

export type StoreCompareRow = {
  store: string;
  name: string;
  kind: "store" | "warehouse";
  active: boolean;
  /** Позиций с остатком. */
  positions: number;
  stockQty: number;
  stockValue: number;
  reserved: number;
  incoming: number;
  /** Товаров с остатком не выше минимального. */
  low: number;
  soldQty: number;
  revenue: number;
  profit: number;
  /** На сколько суток хватит остатка при продажах периода; null — продаж нет. */
  turnoverDays: number | null;
};
