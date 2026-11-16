import { z } from "zod";
import type { Intent } from "../../shared/assistant.js";
import type { ParseContext, ParseNote } from "./parser.js";
import { resolveTransferStore } from "./parser.js";
import { dayOf, matchName, normalize, tokenize } from "./words.js";
import { transferSelectionSchema } from "../../shared/bulk-transfer.js";
import { scaled } from "../numbers.js";
import { ruleSchema } from "../../shared/rules.js";
import { dayString } from "../../shared/primitives.js";
import { missingDataPolicies, strategySchema, type SmartMoveSpecInput } from "../../shared/smart-move.js";

// Ответ внешней модели — недоверенный текст. Из него берётся только JSON строго заданной формы;
// названия точек и поставщиков ищутся в справочниках программы, а все числа ограничены схемой.
// Модель не может назвать действие, путь или запрос: таких полей в схеме нет.
const int = (min: number, max: number) => z.number().int().min(min).max(max);
const name = z.string().trim().min(1).max(150).optional();
const days = int(1, 3650);
const decimal = z.string().regex(/^\d{1,7}(?:[.,]\d{1,3})?$/);
const storeScopeModel = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("all") }).strict(),
  z
    .object({
      mode: z.enum(["only", "except"]),
      stores: z.array(z.string().trim().min(1).max(150)).min(1).max(50),
    })
    .strict(),
]);
/** Умное перемещение: модель называет магазины словами, программа сопоставляет их со справочником. */
const smartMoveModel = z
  .object({
    name: z.literal("smartMove"),
    sources: storeScopeModel.optional(),
    targets: storeScopeModel.optional(),
    filter: ruleSchema.optional(),
    targetFilter: ruleSchema.optional(),
    days: days.optional(),
    from: dayString.optional(),
    to: dayString.optional(),
    quantity: z
      .discriminatedUnion("mode", [
        z.object({ mode: z.literal("all") }).strict(),
        z.object({ mode: z.literal("fixed"), qty: decimal }).strict(),
        z.object({ mode: z.literal("percent"), percent: int(1, 100) }).strict(),
      ])
      .optional(),
    keepMin: decimal.optional(),
    targetStock: decimal.optional(),
    maxAtTarget: decimal.optional(),
    minBatch: decimal.optional(),
    pack: decimal.optional(),
    maxRecipients: int(1, 500).optional(),
    coverDays: int(1, 3650).optional(),
    strategy: strategySchema.optional(),
    storePriority: z.record(z.string().max(150), int(0, 1000)).optional(),
    storePercent: z.record(z.string().max(150), int(1, 100)).optional(),
    missingData: z.enum(missingDataPolicies).optional(),
    receive: z.boolean().optional(),
  })
  .strict();
export const modelSchema = z.discriminatedUnion("name", [
  smartMoveModel,
  z.object({ name: z.literal("explainSmartMove") }),
  z.object({ name: z.literal("undoSmartMove") }),
  z.object({ name: z.literal("salesDecline"), days: days.default(30), store: name }),
  z.object({ name:z.literal("stockTransfer"),from:z.string().trim().min(1).max(150),to:z.string().trim().min(1).max(150),selection:transferSelectionSchema,quantity:z.string().regex(/^\d{1,7}(?:[.,]\d{1,3})?$/).optional() }),
  z.object({
    name: z.literal("findProduct"),
    query: z.string().trim().min(1).max(150),
    store: name,
  }),
  z.object({
    name: z.literal("lowStock"),
    threshold: int(0, 1_000_000).nullable().default(null),
    inclusive: z.boolean().default(false),
    store: name,
  }),
  z.object({ name: z.literal("deadStock"), days: days.default(90), store: name }),
  z.object({ name: z.literal("salesReport"), days: days.default(30), store: name }),
  z.object({
    name: z.literal("topProducts"),
    days: days.default(30),
    metric: z.enum(["revenue", "profit", "qty"]).default("revenue"),
    limit: int(1, 100).default(10),
    store: name,
  }),
  z.object({
    name: z.literal("reorder"),
    coverDays: int(1, 365).default(14),
    store: name,
    supplier: name,
  }),
  z.object({ name: z.literal("costIncrease"), days: days.default(30), supplier: name }),
  z.object({ name: z.literal("stockValue"), store: name }),
  z.object({ name: z.literal("summary"), days: days.default(30), store: name }),
  z.object({ name: z.literal("mergeFiles"), count: int(2, 50).optional() }),
  z.object({ name: z.literal("comparePricelists") }),
  z.object({ name: z.literal("transferByCategory"), category: name }),
  z.object({ name: z.literal("unknown") }),
]);

/** Первый JSON-объект из ответа: модель может обернуть его в ``` или добавить пояснение. */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

export type ModelResult = { intent: Intent | null; notes: ParseNote[] };

export function intentFromModel(answer: string, ctx: ParseContext): ModelResult {
  const notes: ParseNote[] = [];
  const parsed = modelSchema.safeParse(extractJson(answer));
  if (!parsed.success) return { intent: null, notes: [{ kind: "modelBad" }] };
  const m = parsed.data;
  if (m.name === "unknown") return { intent: null, notes };

  /** Название из ответа модели → запись справочника (точно или с учётом склонения). */
  const find = <T extends { name: string }>(
    items: T[],
    wanted: string | undefined,
    kind: "storeUnknown" | "supplierUnknown",
  ) => {
    if (!wanted) return undefined;
    const key = normalize(wanted);
    const hit =
      items.find((i) => normalize(i.name) === key) ??
      matchName(tokenize(wanted), items).item;
    if (!hit) notes.push({ kind, name: wanted });
    return hit ?? undefined;
  };
  const store = (n: string | undefined) => find(ctx.stores, n, "storeUnknown")?.id;
  const supplier = (n: string | undefined) =>
    find(ctx.suppliers, n, "supplierUnknown")?.id;
  const today = new Date(
    ctx.now.getFullYear(),
    ctx.now.getMonth(),
    ctx.now.getDate(),
  );
  const range = (n: number) => {
    const from = new Date(today);
    from.setDate(from.getDate() - (n - 1));
    return { from: dayOf(from), to: dayOf(today) };
  };

  switch (m.name) {
    case "smartMove": {
      const spec = smartMoveFromModel(m, ctx, notes);
      return { intent: spec ? { name: "smartMove", spec: spec as never } : null, notes };
    }
    case "explainSmartMove":
      return { intent: { name: "explainSmartMove" }, notes };
    case "undoSmartMove":
      return { intent: { name: "undoSmartMove" }, notes };
    case "salesDecline":
      return { intent: { name: "salesDecline", days: m.days, store: store(m.store) }, notes };
    case "stockTransfer": {
      const from=resolveTransferStore(m.from,ctx,notes),to=resolveTransferStore(m.to,ctx,notes);
      return { intent:from && to ? {name:"stockTransfer",store:from,target:to,selection:m.selection,...(m.quantity ? {qty:scaled(m.quantity,3)}:{})}:null,notes };
    }
    case "findProduct":
      return {
        intent: { name: "findProduct", query: m.query, store: store(m.store) },
        notes,
      };
    case "lowStock":
      return {
        intent: {
          name: "lowStock",
          threshold: m.threshold,
          inclusive: m.threshold === null ? true : m.inclusive,
          store: store(m.store),
        },
        notes,
      };
    case "deadStock":
      return { intent: { name: "deadStock", days: m.days, store: store(m.store) }, notes };
    case "salesReport":
      return {
        intent: { name: "salesReport", range: range(m.days), store: store(m.store) },
        notes,
      };
    case "topProducts":
      return {
        intent: {
          name: "topProducts",
          range: range(m.days),
          metric: m.metric,
          limit: m.limit,
          store: store(m.store),
        },
        notes,
      };
    case "reorder":
      return {
        intent: {
          name: "reorder",
          coverDays: m.coverDays,
          store: store(m.store),
          supplier: supplier(m.supplier),
        },
        notes,
      };
    case "costIncrease":
      return {
        intent: { name: "costIncrease", days: m.days, supplier: supplier(m.supplier) },
        notes,
      };
    case "stockValue":
      return { intent: { name: "stockValue", store: store(m.store) }, notes };
    case "summary":
      return {
        intent: { name: "summary", range: range(m.days), store: store(m.store) },
        notes,
      };
    case "mergeFiles":
      return { intent: { name: "mergeFiles", count: m.count }, notes };
    case "comparePricelists":
      return { intent: { name: "comparePricelists" }, notes };
    case "transferByCategory": {
      // категория — только из справочника: произвольный текст в план не попадает
      const wanted = m.category ? normalize(m.category) : "";
      const known = ctx.categories.find((c) => normalize(c) === wanted);
      return {
        intent: { name: "transferByCategory", category: known },
        notes,
      };
    }
  }
}

/** Задание движка из ответа модели. Неизвестное или неоднозначное название магазина — отказ без плана. */
function smartMoveFromModel(
  m: Extract<z.output<typeof modelSchema>, { name: "smartMove" }>,
  ctx: ParseContext,
  notes: ParseNote[],
): SmartMoveSpecInput | null {
  const resolve = (name: string) => resolveTransferStore(name, ctx, notes);
  const scope = (s: typeof m.sources) => {
    if (!s || s.mode === "all") return { mode: "all" as const };
    const ids = s.stores.map(resolve);
    return ids.every(Boolean) ? { mode: s.mode, stores: [...new Set(ids as string[])] } : null;
  };
  const sources = scope(m.sources),
    targets = scope(m.targets);
  if (!sources || !targets) return null;
  const params = (record: Record<string, number> | undefined) => {
    if (!record) return undefined;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(record)) {
      const id = resolve(k);
      if (!id) return null;
      out[id] = v;
    }
    return out;
  };
  const priority = params(m.storePriority),
    percent = params(m.storePercent);
  if (priority === null || percent === null) return null;
  // одна граница периода без второй — не «30 дней по умолчанию», а неоднозначное задание: отказ с пояснением
  if (Boolean(m.from) !== Boolean(m.to)) {
    notes.push({ kind: "smartUnclear", detail: String(m.from ?? m.to) });
    return null;
  }
  const q = m.quantity;
  return {
    sources,
    targets,
    ...(m.filter ? { filter: m.filter } : {}),
    ...(m.targetFilter ? { targetFilter: m.targetFilter } : {}),
    period: m.from && m.to ? { from: m.from, to: m.to } : { days: m.days ?? 30 },
    quantity:
      !q || q.mode === "all"
        ? { mode: "all" }
        : q.mode === "fixed"
          ? { mode: "fixed", qty: scaled(q.qty, 3) }
          : { mode: "percent", percent: q.percent },
    constraints: {
      ...(m.keepMin ? { keepMin: scaled(m.keepMin, 3) } : {}),
      ...(m.targetStock ? { targetStock: scaled(m.targetStock, 3) } : {}),
      ...(m.maxAtTarget ? { maxAtTarget: scaled(m.maxAtTarget, 3) } : {}),
      ...(m.minBatch ? { minBatch: scaled(m.minBatch, 3) } : {}),
      ...(m.pack ? { pack: scaled(m.pack, 3) } : {}),
      ...(m.maxRecipients ? { maxRecipients: m.maxRecipients } : {}),
      ...(m.coverDays ? { coverDays: m.coverDays } : {}),
    },
    strategy: m.strategy ?? { preset: "lowestSales" },
    ...(m.missingData ? { missingData: m.missingData } : {}),
    storeParams: { ...(priority ? { priority } : {}), ...(percent ? { percent } : {}) },
    execution: { receive: m.receive ?? false, lotPolicy: "fefo", note: "" },
  };
}
