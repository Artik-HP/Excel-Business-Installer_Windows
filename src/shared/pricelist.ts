import { z } from "zod";
import { id, text, dayString } from "./primitives.js";

// Прайс-листы поставщиков: курсы валют, наценки, анализ файла, применение, журнал и откат.
export const priceCurrencies = ["UAH", "RUB", "EUR", "USD"] as const;
export type PriceCurrency = (typeof priceCurrencies)[number];
export const markupScopes = ["all", "supplier", "category", "product"] as const;
export type MarkupScope = (typeof markupScopes)[number];
export const roundings = [
  "none",
  "0.10",
  "1",
  "5",
  "10",
  "end99",
  "end90",
] as const;
export type Rounding = (typeof roundings)[number];

export const pricelistTabs = [
  "changes",
  "review",
  "new",
  "unchanged",
  "errors",
  "missing",
] as const;
export type PricelistTab = (typeof pricelistTabs)[number];

const pricelistMapping = z.object({
  /** Код товара у поставщика. */
  code: z.string().max(300).default(""),
  barcode: z.string().max(300).default(""),
  name: z.string().max(300).default(""),
  price: z.string().min(1).max(300),
  /** Столбец с валютой строки (если в файле разные валюты). */
  currency: z.string().max(300).default(""),
  moq: z.string().max(300).default(""),
  pack: z.string().max(300).default(""),
});
export type PricelistMapping = z.output<typeof pricelistMapping>;

const pricelistOptions = z.object({
  /** Валюта прайса, если нет столбца валюты: пусто — валюта поставщика, иначе базовая. */
  currency: z.enum(["", ...priceCurrencies]).default(""),
  /** Дата, на которую берётся курс (по умолчанию сегодня). */
  rateDate: dayString.optional(),
  /** Курс вручную, ×1 000 000 (единиц базовой валюты за единицу валюты прайса). */
  rate: z.number().int().min(1).max(1_000_000_000_000).optional(),
  /** Изменение цены не меньше этого процента считается подозрительным и по умолчанию не применяется. */
  suspiciousPercent: z.number().int().min(1).max(1000).default(30),
  /** Обновлять закупочную цену товара: нет / только у основного поставщика / у всех сопоставленных. */
  costMode: z.enum(["none", "primary", "all"]).default("primary"),
  /** Пересчитать розничную цену по правилам наценки (для товаров, у которых обновлена закупка). */
  recalcRetail: z.boolean().default(false),
  /** Создавать товары из строк, которых нет в каталоге. */
  createNew: z.boolean().default(false),
  newCategory: z.string().trim().max(150).default(""),
});
export type PricelistOptions = z.output<typeof pricelistOptions>;
export const defaultPricelistOptions: PricelistOptions = {
  currency: "",
  suspiciousPercent: 30,
  costMode: "primary",
  recalcRetail: false,
  createNew: false,
  newCategory: "",
};
const tab = z.enum(pricelistTabs);

export const pricelistActions = {
  rates: z.object({}),
  rateSave: z.object({
    currency: z.enum(priceCurrencies),
    day: dayString,
    /** Единиц базовой валюты за единицу иностранной, ×1 000 000. */
    rate: z.number().int().min(1).max(1_000_000_000_000),
    note: z.string().trim().max(200).default(""),
  }),
  rateDelete: z.object({ currency: z.enum(priceCurrencies), day: dayString }),
  markups: z.object({}),
  markupSave: z.object({
    id: id.optional(),
    scope: z.enum(markupScopes),
    /** Поставщик (id), категория или товар (id); для scope «all» пусто. */
    target: z.string().max(300).default(""),
    /** Наценка в сотых долях процента: 25,00 % = 2500. */
    percent: z.number().int().min(-9000).max(1_000_000),
    rounding: z.enum(roundings),
    note: z.string().trim().max(200).default(""),
  }),
  markupDelete: z.object({ id }),
  pricelistProfile: z.object({ supplier: id }),
  pricelistAnalyze: z.object({
    supplier: id,
    token: id,
    sheet: text,
    mapping: pricelistMapping,
    options: pricelistOptions.default(() => ({ ...defaultPricelistOptions })),
  }),
  pricelistRows: z.object({
    id,
    tab,
    search: z.string().trim().max(300).default(""),
    offset: z.number().int().min(0).max(1_000_000).default(0),
    limit: z.number().int().min(1).max(500).default(100),
  }),
  /** Ручные решения: выбрать товар для строки (null — не сопоставлять) или применить / пропустить / создать. */
  pricelistDecide: z.object({
    id,
    rows: z
      .array(
        z.object({
          row: z.number().int().min(0),
          decision: z.enum(["apply", "skip", "create"]).optional(),
          product: id.nullable().optional(),
        }),
      )
      .min(1)
      .max(1000),
  }),
  pricelistApply: z.object({
    id,
    confirm: z.literal(true),
    saveProfile: z.boolean().default(true),
  }),
  pricelistClose: z.object({ id }),
  pricelistExport: z.object({ id, tab }),
  pricelistRuns: z.object({
    limit: z.number().int().min(1).max(500).default(100),
  }),
  pricelistRollback: z.object({ id, confirm: z.literal(true) }),
};

export type ExchangeRateRow = {
  currency: PriceCurrency;
  day: string;
  rate: number;
  note: string;
};
export type MarkupRuleRow = {
  id: string;
  scope: MarkupScope;
  target: string;
  /** Читаемое имя цели (название поставщика / товара). */
  targetName: string;
  percent: number;
  rounding: Rounding;
  note: string;
};
export type PricelistProfile = {
  mapping: PricelistMapping;
  options: PricelistOptions;
  updated: string;
} | null;

export type PricelistRowStatus =
  | "exact"
  | "suggested"
  | "review"
  | "ambiguous"
  | "new"
  | "error"
  | "duplicate"
  | "missing";
export type PricelistFlag =
  "suspicious" | "unchanged" | "increase" | "decrease" | "first" | "archived";
export type PricelistCandidate = {
  id: string;
  sku: string;
  name: string;
  score: number;
  method: string;
  reasons: string[];
  conflicts: string[];
};
export type PricelistRow = {
  /** Номер строки исходного файла (0 — товар поставщика, которого нет в файле). */
  row: number;
  code: string;
  barcode: string;
  name: string;
  rawPrice: string;
  currency: string;
  /** Цена в базовой валюте, копейки; null — не разобрана. */
  price: number | null;
  status: PricelistRowStatus;
  method: string | null;
  product: { id: string; sku: string; name: string } | null;
  candidates: PricelistCandidate[];
  oldPrice: number | null;
  /** Изменение цены поставщика, %. */
  changePercent: number | null;
  flags: PricelistFlag[];
  /** Новая розничная цена по правилу наценки (если включён пересчёт). */
  retail: { old: number; next: number; percent: number } | null;
  decision: "apply" | "skip" | "create";
  message: string;
};
export type PricelistSummary = {
  id: string;
  supplier: string;
  supplierName: string;
  file: string;
  currency: string;
  /** Курс ×1 000 000, использованный для пересчёта (1 000 000 для базовой валюты). */
  rate: number;
  rateDate: string;
  rateSource: "base" | "table" | "manual" | "mixed";
  totals: {
    rows: number;
    changed: number;
    unchanged: number;
    review: number;
    /** Строки, которых нет в каталоге. */
    new: number;
    created: number;
    errors: number;
    missing: number;
    increase: number;
    decrease: number;
    suspicious: number;
    selected: number;
  };
  /** Параметры анализа (для повтора и профиля). */
  options: PricelistOptions;
  mapping: PricelistMapping;
};
export type PricelistPage = {
  total: number;
  rows: PricelistRow[];
  summary: PricelistSummary;
};
export type PricelistRunSummary = {
  supplierPrices: number;
  costs: number;
  retail: number;
  created: number;
  aliases: number;
  skipped: number;
};
export type PricelistRun = {
  id: string;
  supplier: string;
  supplierName: string;
  created: string;
  file: string;
  status: "applied" | "rolledBack";
  currency: string;
  rate: number;
  summary: PricelistRunSummary;
  rolledBack: string | null;
};
export type PricelistRollbackResult = {
  run: PricelistRun;
  restored: number;
  conflicts: number;
  archived: number;
};
