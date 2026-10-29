import { z } from "zod";
import { ruleSchema } from "./rules.js";
import { dayString, id, qty } from "./primitives.js";

// Умные перемещения (5.0). Одна строгая схема описывает задание независимо от того, кто его составил:
// визуальный конструктор, локальный разбор текста или внешняя модель. Исполняет задание один движок.
// Количества — тысячные доли, как во всём учёте; денег в задании нет.

export const SMART_MOVE_VERSION = 1;
/** Предел маршрутов в одном плане; больше — явный отказ с просьбой сузить условия. */
export const SMART_MOVE_MAX_LINES = 50_000;
/** Предел документов-перемещений, которые создаёт один запуск. */
export const SMART_MOVE_MAX_DOCUMENTS = 500;

const storeKey = z.string().trim().min(1).max(300);
const small = z.string().trim().min(1).max(300);

export const storeScopeSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("all") }).strict(),
  z
    .object({
      mode: z.literal("only"),
      stores: z.array(storeKey).min(1).max(500),
    })
    .strict(),
  z
    .object({
      mode: z.literal("except"),
      stores: z.array(storeKey).min(1).max(500),
    })
    .strict(),
]);
export type StoreScope = z.output<typeof storeScopeSchema>;

export const periodSchema = z.union([
  z.object({ days: z.number().int().min(1).max(3650) }).strict(),
  z.object({ from: dayString, to: dayString }).strict(),
]);
export type Period = z.output<typeof periodSchema>;

export const quantitySchema = z.discriminatedUnion("mode", [
  /** Весь допустимый остаток источника (за вычетом резерва и минимального запаса). */
  z.object({ mode: z.literal("all") }).strict(),
  /** Заданное количество с каждой строки-источника. */
  z
    .object({
      mode: z.literal("fixed"),
      qty: qty.refine((n) => n > 0, "Количество должно быть положительным"),
    })
    .strict(),
  /** Процент свободного остатка каждой строки-источника. */
  z
    .object({
      mode: z.literal("percent"),
      percent: z.number().int().min(1).max(100),
    })
    .strict(),
]);
export type QuantitySpec = z.output<typeof quantitySchema>;

export const constraintsSchema = z
  .object({
    /** Сколько оставить в каждом магазине-источнике сверх резерва. */
    keepMin: qty.default(0),
    /** Дополнительно сохранять «минимальный остаток» карточки товара (для таблиц — сопоставленный столбец). */
    respectProductMinimum: z.boolean().default(false),
    /** Не превышать «максимальный запас» карточки товара у получателя. */
    respectProductMaximum: z.boolean().default(true),
    /** Двигать кратно упаковке из карточки товара. */
    respectProductPack: z.boolean().default(false),
    /** Пополнять получателя не выше этого уровня (свободный остаток + в пути + назначенное). */
    targetStock: qty.optional(),
    /** Жёсткий предел физического остатка получателя. */
    maxAtTarget: qty.optional(),
    /** Не создавать маршруты меньше этого количества. */
    minBatch: qty.default(0),
    /** Кратность количества (упаковка). */
    pack: qty.default(0),
    /** Не больше стольких получателей на один артикул. */
    maxRecipients: z.number().int().min(1).max(500).optional(),
    /** Дней покрытия для прогноза спроса. */
    coverDays: z.number().int().min(1).max(3650).default(30),
    /** Если запрошено больше доступного: уменьшить до доступного или пропустить строку. */
    shortage: z.enum(["clamp", "skip"]).default("clamp"),
  })
  .strict();
export type Constraints = z.output<typeof constraintsSchema>;

export const metricNames = [
  "sales",
  "stock",
  "deficit",
  "demand",
  "turnover",
  "priority",
  "percent",
] as const;
export type MetricName = (typeof metricNames)[number];
/** Показатель получателя: встроенный или числовой пользовательский столбец. */
export const metricSchema = z.union([
  z.enum(metricNames),
  z.object({ field: small }).strict(),
]);
export type Metric = z.output<typeof metricSchema>;
const direction = z.enum(["asc", "desc"]);
const fill = z.enum(["auto", "sequential", "spread"]).default("auto");

export const leafStrategySchema = z.discriminatedUnion("kind", [
  /** Получатели по порядку; ключи применяются «сначала… затем среди равных…». */
  z
    .object({
      kind: z.literal("ranked"),
      keys: z
        .array(z.object({ metric: metricSchema, dir: direction }).strict())
        .min(1)
        .max(4),
      fill,
    })
    .strict(),
  /** Количество делится пропорционально показателю. */
  z.object({ kind: z.literal("proportional"), metric: metricSchema }).strict(),
  z.object({ kind: z.literal("equal") }).strict(),
  /** Взвешенная оценка нескольких показателей (нормализация min–max по получателям артикула). */
  z
    .object({
      kind: z.literal("blend"),
      parts: z
        .array(
          z
            .object({
              metric: metricSchema,
              dir: direction,
              weight: z.number().int().min(1).max(100),
            })
            .strict(),
        )
        .min(2)
        .max(4),
      fill,
    })
    .strict(),
]);
export type LeafStrategy = z.output<typeof leafStrategySchema>;

export const presetNames = [
  "lowestSales",
  "highestSales",
  "lowestStock",
  "largestDeficit",
  "equal",
  "proportionalSales",
  "priority",
  "percent",
  "targetStock",
  "forecastDemand",
  "turnover",
] as const;
export type PresetName = (typeof presetNames)[number];

export const strategySchema = z.union([
  z.object({ preset: z.enum(presetNames) }).strict(),
  leafStrategySchema,
  /** Доли количества (в процентах, сумма 100) распределяются разными правилами. */
  z
    .object({
      kind: z.literal("split"),
      parts: z
        .array(
          z
            .object({
              share: z.number().int().min(1).max(99),
              strategy: z.union([
                z.object({ preset: z.enum(presetNames) }).strict(),
                leafStrategySchema,
              ]),
            })
            .strict(),
        )
        .min(2)
        .max(4),
    })
    .strict()
    .refine(
      (v) => v.parts.reduce((n, p) => n + p.share, 0) === 100,
      "Сумма долей должна быть 100%",
    ),
]);
export type StrategyInput = z.output<typeof strategySchema>;

export const missingDataPolicies = [
  "deprioritize",
  "exclude",
  "reject",
  "zero",
] as const;
export type MissingDataPolicy = (typeof missingDataPolicies)[number];

export const smartMoveSpecSchema = z
  .object({
    version: z.literal(SMART_MOVE_VERSION).default(SMART_MOVE_VERSION),
    name: z.string().trim().max(200).default(""),
    sources: storeScopeSchema.default({ mode: "all" }),
    targets: storeScopeSchema.default({ mode: "all" }),
    /** Условия отбора строк-источников; поля — названия показателей или столбцов. */
    filter: ruleSchema.optional(),
    /** Условия допуска получателей. */
    targetFilter: ruleSchema.optional(),
    period: periodSchema.default({ days: 30 }),
    quantity: quantitySchema.default({ mode: "all" }),
    constraints: constraintsSchema.default(constraintsSchema.parse({})),
    strategy: strategySchema.default({ preset: "lowestSales" }),
    missingData: z.enum(missingDataPolicies).default("deprioritize"),
    /** Пользовательские приоритеты и проценты магазинов (ключ — магазин). */
    storeParams: z
      .object({
        priority: z.record(storeKey, z.number().int().min(0).max(1000)).optional(),
        percent: z.record(storeKey, z.number().int().min(1).max(100)).optional(),
      })
      .strict()
      .default({}),
    execution: z
      .object({
        /** Сразу принять у получателей (иначе товар «в пути» до приёмки). */
        receive: z.boolean().default(false),
        lotPolicy: z.enum(["fifo", "fefo"]).default("fefo"),
        note: z.string().trim().max(500).default(""),
      })
      .strict()
      .default({ receive: false, lotPolicy: "fefo", note: "" }),
  })
  .strict()
  .superRefine((spec, ctx) => {
    const issue = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    if ("from" in spec.period && spec.period.from > spec.period.to)
      issue("Начало периода позже конца");
    const c = spec.constraints;
    if (
      c.targetStock !== undefined &&
      c.maxAtTarget !== undefined &&
      c.maxAtTarget < c.targetStock
    )
      issue("Максимум у получателя меньше целевого запаса");
    if (
      c.maxRecipients !== undefined &&
      "kind" in spec.strategy &&
      spec.strategy.kind === "split"
    )
      issue("Ограничение числа получателей не сочетается с составной стратегией");
    for (const scope of [spec.sources, spec.targets])
      if (
        scope.mode !== "all" &&
        new Set(scope.stores).size !== scope.stores.length
      )
        issue("Магазины в списке не должны повторяться");
    // Целевой запас проверяется заранее: ошибка видна до расчёта. Приоритеты и доли схема не требует:
    // в таблицах Excel они берутся из сопоставленных столбцов, а их отсутствие находит движок.
    if (
      c.targetStock === undefined &&
      metricsOf(spec.strategy).some((metric) => metric === "deficit")
    )
      issue("Для дефицита задайте целевой запас");
  });
export type SmartMoveSpec = z.output<typeof smartMoveSpecSchema>;
export type SmartMoveSpecInput = z.input<typeof smartMoveSpecSchema>;

/** Показатели, которые использует стратегия (с учётом пресетов). */
export function metricsOf(strategy: StrategyInput): Metric[] {
  const leaf = (s: LeafStrategy): Metric[] =>
    s.kind === "ranked"
      ? s.keys.map((k) => k.metric)
      : s.kind === "proportional"
        ? [s.metric]
        : s.kind === "blend"
          ? s.parts.map((p) => p.metric)
          : [];
  const one = (s: Exclude<StrategyInput, { kind: "split" }>): Metric[] =>
    "preset" in s ? leaf(presetStrategy(s.preset)) : leaf(s);
  if ("kind" in strategy && strategy.kind === "split")
    return strategy.parts.flatMap((p) => one(p.strategy));
  return one(strategy as Exclude<StrategyInput, { kind: "split" }>);
}

/** Готовые стратегии: каждая раскрывается в базовые правила движка. */
export function presetStrategy(name: PresetName): LeafStrategy {
  switch (name) {
    case "lowestSales":
      return {
        kind: "ranked",
        keys: [
          { metric: "sales", dir: "asc" },
          { metric: "stock", dir: "asc" },
        ],
        fill: "auto",
      };
    case "highestSales":
      return {
        kind: "ranked",
        keys: [
          { metric: "sales", dir: "desc" },
          { metric: "stock", dir: "asc" },
        ],
        fill: "auto",
      };
    case "lowestStock":
      return {
        kind: "ranked",
        keys: [
          { metric: "stock", dir: "asc" },
          { metric: "sales", dir: "desc" },
        ],
        fill: "auto",
      };
    case "largestDeficit":
      return {
        kind: "ranked",
        keys: [
          { metric: "deficit", dir: "desc" },
          { metric: "sales", dir: "desc" },
        ],
        fill: "auto",
      };
    case "equal":
      return { kind: "equal" };
    case "proportionalSales":
      return { kind: "proportional", metric: "sales" };
    case "priority":
      return {
        kind: "ranked",
        keys: [{ metric: "priority", dir: "desc" }],
        fill: "auto",
      };
    case "percent":
      return { kind: "proportional", metric: "percent" };
    case "targetStock":
      return { kind: "proportional", metric: "deficit" };
    case "forecastDemand":
      return { kind: "proportional", metric: "demand" };
    case "turnover":
      return {
        kind: "ranked",
        keys: [
          { metric: "turnover", dir: "desc" },
          { metric: "stock", dir: "asc" },
        ],
        fill: "auto",
      };
  }
}

// ---------- результат ----------

export type SmartMoveFactor = { key: string; value: number | string | null };
export type SmartMoveLine = {
  /** Артикул — единственный идентификатор товара в плане. */
  sku: string;
  name: string;
  unit: string;
  product: string | null;
  from: string;
  fromName: string;
  to: string;
  toName: string;
  qty: number;
  sourceBefore: number;
  sourceAfter: number;
  targetBefore: number;
  targetAfter: number;
  /** Место получателя в порядке стратегии (1 — первый); 0 — делёжка без порядка. */
  rank: number;
  of: number;
  /** Номер доли составной стратегии, 0 — единственная. */
  part: number;
  factors: SmartMoveFactor[];
  reason: string;
  flags: string[];
};
export type SkipCode =
  | "outsideSources"
  | "filter"
  | "noStock"
  | "reserved"
  | "keepMin"
  | "pack"
  | "shortage"
  | "noRecipients"
  | "missingData"
  | "belowBatch"
  | "capacity"
  | "targetFilter"
  | "targetFull"
  | "noData";
export type SmartMoveSkip = {
  code: SkipCode;
  count: number;
  /** Не более 25 примеров: «артикул — магазин: подробность». */
  examples: { sku: string; store: string; detail: string }[];
};
export type SmartMoveLeftover = {
  sku: string;
  name: string;
  qty: number;
  reason: string;
};
export type SmartMovePlan = {
  version: number;
  hash: string;
  ok: boolean;
  /** Блокирующие проблемы: пока они есть, исполнять план нельзя. */
  problems: string[];
  warnings: string[];
  lines: SmartMoveLine[];
  skipped: SmartMoveSkip[];
  leftovers: SmartMoveLeftover[];
  summary: {
    sourceRows: number;
    selectedRows: number;
    products: number;
    movedProducts: number;
    lines: number;
    quantity: number;
    leftover: number;
    stores: { store: string; name: string; before: number; after: number; sent: number; received: number }[];
  };
  /** Описание применённых правил простыми словами. */
  rules: string[];
};

// ---------- действия (регистрируются в contracts.ts) ----------

export const smartMovePreviewInput = z
  .object({ spec: smartMoveSpecSchema })
  .strict();
// ---------- Excel-таблицы торговой сессии ----------
const sessionId = z.string().uuid();
const column = z.string().min(1).max(300);
export const smartTableMappingSchema = z
  .object({
    /** Откуда брать магазин: столбец таблицы, название листа или имя файла. */
    storeFrom: z.enum(["column", "sheet", "file"]).default("column"),
    store: column.optional(),
    sku: column,
    stock: column,
    name: column.optional(),
    category: column.optional(),
    reserve: column.optional(),
    incoming: column.optional(),
    sales: column.optional(),
    receipts: column.optional(),
    minimum: column.optional(),
    maximum: column.optional(),
    pack: column.optional(),
    priority: column.optional(),
    weight: column.optional(),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (m.storeFrom === "column" && !m.store)
      ctx.addIssue({ code: "custom", message: "Укажите столбец с магазином" });
  });
export type SmartTableMapping = z.output<typeof smartTableMappingSchema>;
export const smartMoveTableInput = z
  .object({
    session: sessionId,
    tables: z.array(sessionId).min(1).max(30),
    mapping: smartTableMappingSchema,
    spec: smartMoveSpecSchema,
    blankNumbers: z.enum(["reject", "zero"]).default("reject"),
  })
  .strict();

export const smartMoveActions = {
  smartMoveTablePlan: smartMoveTableInput,
  smartMoveTableCatalog: smartMoveTableInput.omit({ spec: true }),
  smartMoveTableSuggest: z.object({ session: sessionId, table: sessionId }).strict(),
  smartMoveSchemas: z.object({}).strict(),
  smartMoveSchemaSave: z
    .object({
      name: z.string().trim().min(1).max(200),
      headers: z.array(z.string().max(300)).min(1).max(16384),
      mapping: smartTableMappingSchema,
    })
    .strict(),
  smartMoveSchemaDelete: z.object({ name: z.string().trim().min(1).max(200) }).strict(),
  smartMoveCatalog: z.object({}).strict(),
  smartMovePreview: smartMovePreviewInput,
  smartMovePost: z
    .object({
      id,
      spec: smartMoveSpecSchema,
      hash: z.string().regex(/^[a-f0-9]{64}$/),
      origin: z.enum(["manual", "text", "ai", "scenario"]).default("manual"),
      confirm: z.literal(true),
    })
    .strict(),
  smartMoveRuns: z
    .object({ limit: z.number().int().min(1).max(200).default(50) })
    .strict(),
  smartMoveRevertPreview: z.object({ run: id }).strict(),
  smartMoveRevert: z
    .object({ run: id, confirm: z.literal(true) })
    .strict(),
  smartMoveTemplates: z.object({}).strict(),
  smartMoveTemplateSave: z
    .object({
      name: z.string().trim().min(1).max(200),
      spec: smartMoveSpecSchema,
    })
    .strict(),
  smartMoveTemplateDelete: z
    .object({ name: z.string().trim().min(1).max(200) })
    .strict(),
  /** Локальный разбор фразы без модели: возвращает задание для проверки в конструкторе. */
  smartMoveParseText: z
    .object({ text: z.string().trim().min(1).max(1000) })
    .strict(),
};

export type SmartMoveCatalog = {
  stores: { id: string; name: string; active: boolean; kind?: "store" | "warehouse" }[];
  categories: string[];
  suppliers: { id: string; name: string }[];
  brands: string[];
  fields: SmartMoveField[];
  presets: readonly PresetName[];
};
export type SmartMoveField = {
  name: string;
  label: string;
  type: "text" | "qty" | "money" | "percent" | "date" | "days" | "count";
  aliases: string[];
};
export type SmartMoveRun = {
  id: string;
  created: string;
  origin: "manual" | "text" | "ai" | "scenario";
  name: string;
  status: "posted" | "reverted";
  reverted: string | null;
  summary: { lines: number; quantity: number; products: number; documents: number };
  documents: string[];
  revertDocuments: string[];
  receive: boolean;
  spec: SmartMoveSpec;
};
export type SmartMoveTemplate = {
  name: string;
  spec: SmartMoveSpec;
  created: string;
  updated: string;
};
export type SmartMoveParseResult = {
  recognized: boolean;
  spec: SmartMoveSpec | null;
  notes: string[];
};
export type SmartMoveRevertPreview = {
  run: string;
  feasible: boolean;
  problems: string[];
  warnings: string[];
  documents: { id: string; status: string; from: string; to: string }[];
  items: {
    sku: string;
    name: string;
    from: string;
    to: string;
    qty: number;
    available: number;
    ok: boolean;
    mixed: boolean;
  }[];
};
export type SmartMoveTablePlan = SmartMovePlan & {
  /** Номер плана в торговой сессии: его применяют и выгружают прежние действия tradeApply/tradeExport. */
  tradePlan: string | null;
  /** Строки, не попавшие в расчёт, с причинами (формулы, пустые и некорректные остатки). */
  excluded: { reason: string; count: number; examples: string[] }[];
};
export type SmartMoveSchema = {
  name: string;
  signature: string;
  mapping: SmartTableMapping;
  created: string;
  updated: string;
};
export type SmartMoveTableSuggestion = {
  headers: string[];
  mapping: Partial<SmartTableMapping>;
  /** Откуда взято сопоставление: сохранённая схема или синонимы столбцов. */
  source: "schema" | "synonyms";
  schema: string | null;
};
export type SmartMoveTableCatalog = SmartMoveCatalog & {
  quality: {
    rows: number;
    problems: string[];
    warnings: string[];
    excluded: { reason: string; count: number; examples: string[] }[];
  };
};
