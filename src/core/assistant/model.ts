import { z } from "zod";
import type { Intent } from "../../shared/assistant.js";
import type { ParseContext, ParseNote } from "./parser.js";
import { dayOf, matchName, normalize, tokenize } from "./words.js";

// Ответ внешней модели — недоверенный текст. Из него берётся только JSON строго заданной формы;
// названия точек и поставщиков ищутся в справочниках программы, а все числа ограничены схемой.
// Модель не может назвать действие, путь или запрос: таких полей в схеме нет.
const int = (min: number, max: number) => z.number().int().min(min).max(max);
const name = z.string().trim().min(1).max(150).optional();
const days = int(1, 3650);
export const modelSchema = z.discriminatedUnion("name", [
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
