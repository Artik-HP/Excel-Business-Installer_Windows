import { z } from "zod";
import { id, text, qty, amount, dayString } from "./primitives.js";
import { LIST_LIMIT_MAX } from "./limits.js";

// Закупки: расчёт заказа, заказы поставщикам, приёмка, сверка с накладной, сравнение цен.
export const purchaseStatuses = [
  "draft",
  "approved",
  "sent",
  "partial",
  "received",
  "closed",
  "cancelled",
] as const;
export type PurchaseStatus = (typeof purchaseStatuses)[number];
/** Заказы, по которым ещё что-то происходит. */
export const openPurchaseStatuses: PurchaseStatus[] = [
  "draft",
  "approved",
  "sent",
  "partial",
];

const positive = qty.refine(
  (v) => v > 0,
  "Количество должно быть положительным",
);
const orderLine = z.object({
  product: id,
  qty: positive,
  /** Цена за единицу, копейки. Не указана — цена поставщика, иначе закупочная цена товара. */
  price: amount.optional(),
});

export const purchasePlanInput = z.object({
    store: id,
    /** Период, по которому считается скорость продаж. */
    windowDays: z
      .union([z.literal(7), z.literal(30), z.literal(60), z.literal(90)])
      .default(30),
    /** Сколько дней продаж покрыть сверх точки заказа. */
    coverDays: z.number().int().min(0).max(365).default(14),
    /** Срок поставки, если он не задан у товара и поставщика. */
    defaultLeadDays: z.number().int().min(0).max(365).default(7),
    supplierChoice: z.enum(["primary", "cheapest"]).default("primary"),
    /** Бюджет на закупку, копейки (общий для всех поставщиков). */
    budget: amount.optional(),
  });
export const purchasingActions = {
  purchasePlan: purchasePlanInput,
  purchasePlanCompare: z.object({ baseline: id, params: purchasePlanInput }),
  purchasePlanCreate: z.object({ token: id, request: id, supplier: id, lines: z.array(orderLine).min(1).max(500) }),
  purchases: z.object({
    status: z.enum([...purchaseStatuses, "open", "all"]).default("all"),
    supplier: id.optional(),
    store: id.optional(),
    number: z.string().trim().max(200).optional(),
    limit: z.number().int().min(1).max(LIST_LIMIT_MAX).default(200),
  }),
  purchase: z.object({ id }),
  /** Создание и правка черновика. Повтор с тем же id — правка того же черновика. */
  purchaseSave: z.object({
    id: id.optional(),
    supplier: id,
    store: id,
    note: z.string().trim().max(2000).default(""),
    expected: dayString.optional(),
    lines: z.array(orderLine).min(1).max(500),
  }),
  purchaseApprove: z.object({ id }),
  /** Вернуть утверждённый (ещё не отправленный) заказ в черновик. */
  purchaseReopen: z.object({ id }),
  /** Отметка «отправлен» ставится только после явного подтверждения. Программа ничего не отправляет сама. */
  purchaseSend: z.object({ id, confirm: z.literal(true) }),
  /** Приёмка (полная или частичная): создаёт проведённое поступление. Идемпотентна по `receipt`. */
  purchaseReceive: z.object({
    id,
    receipt: id,
    invoice: z.string().trim().max(100).default(""),
    created: z.string().datetime().optional(),
    lines: z
      .array(z.object({ product: id, qty: positive, price: amount.optional() }))
      .min(1)
      .max(500),
  }),
  purchaseCancel: z.object({
    id,
    reason: z.string().trim().max(500).default(""),
  }),
  /** Закрыть частично принятый заказ: недопоставленное больше не ожидается. */
  purchaseClose: z.object({ id, note: z.string().trim().max(500).default("") }),
  /** Удаление черновика (утверждённые заказы не удаляются). */
  purchaseDelete: z.object({ id }),
  purchaseExport: z.object({ id }),
  /** Сверка заказа с накладной поставщика из открытого файла (excelOpen). */
  purchaseReconcile: z.object({
    id,
    token: id,
    sheet: text,
    mapping: z.object({
      sku: z.string().max(300),
      quantity: z.string().max(300),
      price: z.string().max(300).default(""),
    }),
    /** Сохранить отчёт о расхождениях в файл. */
    export: z.boolean().default(false),
  }),
  priceCompare: z.object({
    search: z.string().trim().max(300).default(""),
    limit: z.number().int().min(1).max(500).default(200),
  }),
};

// ---------- расчёт заказа ----------
export type ReorderWarning =
  | "noSupplier"
  | "noHistory"
  | "moqRaised"
  | "packRounded"
  | "budgetCut"
  | "budgetSkipped"
  | "negativeAvailable"
  | "noPrice";
export type ReorderLine = {
  product: string;
  sku: string;
  name: string;
  unit: string;
  onHand: number;
  reserved: number;
  incoming: number;
  expected: number;
  /** Позиция запаса: остаток − резервы + в пути + ожидается. */
  position: number;
  /** Продано за период расчёта (минус возвраты). */
  sold: number;
  /** Средние продажи в день (тысячные доли). */
  avgDaily: number;
  /** На сколько дней хватит позиции при текущих продажах; null — продаж нет. */
  daysCover: number | null;
  leadDays: number;
  safety: number;
  /** Точка заказа. */
  rop: number;
  /** Целевой уровень запаса. */
  target: number;
  supplier: string | null;
  supplierName: string | null;
  code: string;
  price: number;
  moq: number;
  pack: number;
  /** Потребность до округлений. */
  need: number;
  rounded: number;
  beforeBudget: number;
  maximum: number;
  priceSource: "offer" | "catalog";
  /** Количество к заказу после кратности упаковке и минимальной партии. */
  qty: number;
  amount: number;
  reason: "outOfStock" | "belowRop";
  warnings: ReorderWarning[];
};
export type ReorderGroup = {
  supplier: string;
  supplierName: string;
  currency: string;
  minOrder: number;
  leadDays: number;
  lines: ReorderLine[];
  total: number;
  /** Сумма ниже минимальной суммы заказа поставщика. */
  belowMinOrder: boolean;
};
export type ReorderPlan = {
  /** Process-local capability bound to a read snapshot; expires and is checked on create. */
  token: string;
  revision: string;
  since: string;
  defaultLeadDays: number;
  store: string;
  storeName: string;
  generated: string;
  windowDays: number;
  coverDays: number;
  supplierChoice: "primary" | "cheapest";
  budget: number | null;
  groups: ReorderGroup[];
  /** Позиции, которые нужно заказать, но поставщик не назначен. */
  unassigned: ReorderLine[];
  total: number;
  lineCount: number;
};

// ---------- заказы ----------
export type PurchaseOrderRow = {
  id: string;
  number: string;
  supplier: string;
  supplierName: string;
  store: string;
  storeName: string;
  status: PurchaseStatus;
  note: string;
  expected: string | null;
  created: string;
  updated: string;
  approved: string | null;
  sent: string | null;
  closed: string | null;
  lines: number;
  /** Сумма заказа, копейки. */
  total: number;
  /** Принято на сумму (по ценам заказа), копейки. */
  receivedValue: number;
};
export type PurchaseLineRow = {
  id: string;
  product: string;
  sku: string;
  name: string;
  unit: string;
  /** Код товара у поставщика, если задан. */
  code: string;
  qty: number;
  price: number;
  received: number;
  amount: number;
};
export type PurchaseReceiptRow = {
  id: string;
  invoice: string;
  created: string;
  total: number;
};
export type PurchaseDetail = {
  order: PurchaseOrderRow;
  lines: PurchaseLineRow[];
  receipts: PurchaseReceiptRow[];
  /** Предупреждения: сумма ниже минимального заказа поставщика и т. п. */
  warnings: ("belowMinOrder" | "overdue")[];
  minOrder: number;
};

// ---------- сверка с накладной ----------
export type ReconcileStatus =
  | "ok"
  | "qtyLess"
  | "qtyMore"
  | "priceDiff"
  | "notInInvoice"
  | "notInOrder"
  | "unknownSku";
export type ReconcileRow = {
  sku: string;
  name: string;
  status: ReconcileStatus[];
  ordered: number;
  received: number;
  invoiceQty: number;
  orderPrice: number;
  invoicePrice: number | null;
  /** Строки накладной (номера строк исходного файла). */
  invoiceRows: number[];
};
export type Reconciliation = {
  order: string;
  supplierName: string;
  rows: ReconcileRow[];
  errors: { row: number; message: string }[];
  summary: {
    orderTotal: number;
    invoiceTotal: number;
    difference: number;
    ok: number;
    problems: number;
  };
};

// ---------- сравнение цен ----------
export type PriceOffer = {
  supplier: string;
  supplierName: string;
  price: number;
  code: string;
  moq: number;
  leadDays: number;
  currency: string;
  primary: boolean;
};
export type PriceCompareRow = {
  product: string;
  sku: string;
  name: string;
  unit: string;
  cost: number;
  offers: PriceOffer[];
  bestSupplier: string | null;
  bestPrice: number | null;
  /** Разница между самой высокой и самой низкой ценой, % от низкой. */
  spreadPercent: number;
};
