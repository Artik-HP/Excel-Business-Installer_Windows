import { z } from "zod";
import { id, dayString } from "./primitives.js";
import type { Action } from "./contracts.js";
import { transferSelectionSchema } from "./bulk-transfer.js";
import { qty } from "./primitives.js";
import { smartMoveSpecSchema } from "./smart-move.js";

// Помощник: запрос на естественном языке → «намерение» (строго типизированный объект) → план из
// шагов, которые вызывают уже существующие действия программы. Из текста (или от внешней модели)
// получается только намерение: действие, путь, SQL или команду назвать нельзя, поэтому выполнить
// что-то постороннее невозможно по конструкции. Построение плана ничего не меняет.
const range = z.object({ from: dayString, to: dayString });
const days = z.number().int().min(1).max(3650);

export const intentSchema = z.discriminatedUnion("name", [
  /** Умное перемещение 5.0: полное задание движка (условия, магазины, стратегия, ограничения). */
  z.object({ name: z.literal("smartMove"), spec: smartMoveSpecSchema }),
  /** Объяснение последнего составленного плана: почему выбраны эти магазины. */
  z.object({ name: z.literal("explainSmartMove") }),
  /** Отмена последнего умного перемещения (компенсирующие перемещения после подтверждения). */
  z.object({ name: z.literal("undoSmartMove") }),
  /** Магазины и товары, где продажи за период снизились по сравнению с предыдущим. */
  z.object({ name: z.literal("salesDecline"), days, store: id.optional() }),
  z.object({name:z.literal("stockTransfer"),store:id,target:id,selection:transferSelectionSchema,qty:qty.refine(n=>n>0).optional()}),
  z.object({
    name: z.literal("findProduct"),
    query: z.string().trim().min(1).max(150),
    store: id.optional(),
  }),
  z.object({
    name: z.literal("lowStock"),
    /** Порог в единицах товара; null — «не больше минимального остатка» каждого товара. */
    threshold: z.number().int().min(0).max(1_000_000).nullable(),
    /** true — «не больше порога», false — «меньше порога». */
    inclusive: z.boolean().default(false),
    store: id.optional(),
  }),
  z.object({ name: z.literal("deadStock"), days, store: id.optional() }),
  z.object({ name: z.literal("salesReport"), range, store: id.optional() }),
  z.object({
    name: z.literal("topProducts"),
    range,
    metric: z.enum(["revenue", "profit", "qty"]),
    limit: z.number().int().min(1).max(100),
    store: id.optional(),
  }),
  z.object({
    name: z.literal("reorder"),
    /** На сколько дней продаж рассчитать заказ. */
    coverDays: z.number().int().min(1).max(365),
    store: id.optional(),
    supplier: id.optional(),
  }),
  z.object({ name: z.literal("costIncrease"), days, supplier: id.optional() }),
  z.object({ name: z.literal("stockValue"), store: id.optional() }),
  z.object({
    name: z.literal("summary"),
    range: range.optional(),
    store: id.optional(),
  }),
  z.object({
    name: z.literal("mergeFiles"),
    count: z.number().int().min(2).max(50).optional(),
  }),
  z.object({ name: z.literal("comparePricelists") }),
  z.object({
    name: z.literal("transferByCategory"),
    category: z.string().trim().max(150).optional(),
  }),
]);
export type Intent = z.output<typeof intentSchema>;
export type IntentName = Intent["name"];
export const intentNames = [
  "smartMove",
  "explainSmartMove",
  "undoSmartMove",
  "salesDecline",
  "stockTransfer",
  "findProduct",
  "lowStock",
  "deadStock",
  "salesReport",
  "topProducts",
  "reorder",
  "costIncrease",
  "stockValue",
  "summary",
  "mergeFiles",
  "comparePricelists",
  "transferByCategory",
] as const satisfies readonly IntentName[];

export const assistantActions = {
  /**
   * Запрос → план (ничего не меняет). `useModel` просит разобрать запрос внешней моделью: это
   * выполняет main (ключ есть только у него) и передаёт сюда готовые `intent` и `note`.
   */
  assistantPlan: z.object({
    query: z.string().trim().min(1).max(500),
    useModel: z.boolean().default(false),
    intent: intentSchema.optional(),
    note: z.string().max(300).optional(),
    /** Сырой ответ внешней модели: разбирается и проверяется здесь, как локальный разбор. */
    modelAnswer: z.string().max(4000).optional(),
    /** Почему внешняя модель не использована (показывается в плане, запрос разбирается локально). */
    modelError: z.string().max(300).optional(),
  }),
  /** Сохранение результата плана в файл Excel (место выбирает пользователь в системном диалоге). */
  assistantExport: z.object({ intent: intentSchema }),
  /** Шаг, меняющий данные (черновики заказов); только с явным подтверждением. */
  assistantApply: z.object({ intent: intentSchema, confirm: z.literal(true) }),
};

export type PlanColumn = {
  label: string;
  kind: "text" | "qty" | "money" | "percent" | "count" | "days" | "date";
};
export type PlanCell = string | number | null;
export type PlanTable = {
  columns: PlanColumn[];
  rows: PlanCell[][];
  /** Сколько строк всего (в предпросмотре — не больше 200). */
  total: number;
};
export type PlanFact = {
  label: string;
  value: number;
  kind: "money" | "qty" | "count" | "percent" | "days";
};
export type PlanStep = {
  /** read — уже выполнено, результат в предпросмотре; file — сохранение файла; write — меняет данные; navigate — открыть раздел. */
  kind: "read" | "file" | "write" | "navigate";
  label: string;
  /** file и write: вызов существующего действия кнопкой шага. */
  call?: { action: Action; input: unknown };
  /** navigate: раздел меню. */
  section?: "xfer" | "excel";
  /** write: что именно изменится (показывается в подтверждении). */
  detail?: string;
};
export type Plan = {
  recognized: boolean;
  intent: Intent | null;
  title: string;
  /** «Я понял так»: параметры запроса. */
  params: { label: string; value: string }[];
  steps: PlanStep[];
  preview: PlanTable | null;
  facts: PlanFact[];
  warnings: string[];
  /** Чем разобран запрос: локальными правилами или внешней моделью. */
  engine: "local" | "model";
};
export type AssistantApplyResult = { created: string[]; skipped: number };
