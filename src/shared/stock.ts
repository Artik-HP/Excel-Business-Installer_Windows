import { z } from "zod";
import { id, qty, amount, dayString } from "./primitives.js";
import { RESERVATIONS_LIST_MAX, RESERVATIONS_PAGE } from "./limits.js";

export type StockCountPreview = {
  storeName: string;
  hash: string;
  rows: {
    product: string;
    sku: string;
    name: string;
    unit: "pcs" | "kg" | "l";
    onHand: number;
    counted: number;
    difference: number;
    reserved: number;
    valueChange: number;
  }[];
};

export const STOCK_IMPORT_REVIEW_PAGE = 100;
export const stocktakeStoreHeader = "StoreFlow Stocktake Store ID";
export const stocktakeProductHeader = "StoreFlow Stocktake Product ID";
export const countedStockHeaders = ["фактически насчитано", "фактично нараховано", "counted quantity"];
export const stocktakeUnitHeaders = ["единица", "одиниця", "unit"];
export type StockImportReviewRow = StockCountPreview["rows"][number] & { sourceRow: number };
export type StockImportReview = {
  hash: string;
  storeName: string;
  total: number;
  differences: number;
  reserveShortages: number;
  rows: StockImportReviewRow[];
};

// Остатки с резервами, движения, дополнительные поставщики товара и история цен.
const movementKinds = [
  "receipt",
  "sale",
  "writeoff",
  "supplierReturn",
  "adjustment",
  "transfer",
  "return",
] as const;

export const stockActions = {
  /** Остатки по точкам: физически, в резерве, доступно, в пути. */
  availability: z.object({ store: id.optional(), product: id.optional() }),
  reservations: z.object({
    store: id.optional(),
    product: id.optional(),
    customer: z.string().trim().max(200).optional(),
    status: z
      .enum(["active", "released", "fulfilled", "all"])
      .default("active"),
    /** Самые новые резервы; список растёт кнопкой «Показать ещё» до RESERVATIONS_LIST_MAX. */
    limit: z
      .number()
      .int()
      .min(1)
      .max(RESERVATIONS_LIST_MAX)
      .default(RESERVATIONS_PAGE),
  }),
  /** Идемпотентно: повтор с тем же id и теми же данными возвращает уже созданный резерв. */
  reservationCreate: z.object({
    id: id.optional(),
    store: id,
    product: id,
    qty: qty.refine((v) => v > 0, "Количество должно быть положительным"),
    customer: z.string().trim().max(200).default(""),
    note: z.string().trim().max(1000).default(""),
    until: dayString.optional(),
  }),
  reservationRelease: z.object({ id }),
  stockMovements: z.object({
    store: id.optional(),
    product: id.optional(),
    kind: z.enum(movementKinds).optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
    limit: z.number().int().min(1).max(1000).default(200),
    offset: z.number().int().min(0).max(1_000_000).default(0),
  }),
  productSuppliers: z.object({ product: id }),
  productSupplierSave: z.object({
    product: id,
    supplier: id,
    code: z.string().trim().max(100).default(""),
    price: amount.default(0),
    moq: qty.default(0),
    pack: qty.default(0),
    leadDays: z.number().int().min(0).max(3650).default(0),
    note: z.string().trim().max(500).default(""),
    /** Сделать основным поставщиком товара. */
    primary: z.boolean().default(false),
  }),
  productSupplierDelete: z.object({ product: id, supplier: id }),
  priceHistory: z.object({
    product: id.optional(),
    limit: z.number().int().min(1).max(1000).default(100),
  }),
};

export type AvailabilityRow = {
  store: string;
  storeName: string;
  product: string;
  sku: string;
  name: string;
  unit: string;
  minimum: number;
  /** Физический остаток. */
  qty: number;
  reserved: number;
  /** Остаток минус резервы (может быть отрицательным после инвентаризации). */
  available: number;
  /** Перемещения в пути в эту точку. */
  incoming: number;
  /** Ожидаемые поставки по открытым заказам поставщикам. */
  expected: number;
  /** Прогноз: остаток + в пути + ожидается − резервы. */
  forecast: number;
};
export type ReservationRow = {
  id: string;
  store: string;
  storeName: string;
  product: string;
  sku: string;
  name: string;
  unit: string;
  qty: number;
  status: "active" | "released" | "fulfilled";
  customer: string;
  note: string;
  until: string | null;
  created: string;
  closed: string | null;
  /** Срок резерва прошёл, а резерв ещё действует. */
  overdue: boolean;
};
export type MovementRow = {
  id: number;
  created: string;
  document: string;
  kind: string;
  status: string;
  store: string;
  storeName: string;
  product: string;
  sku: string;
  name: string;
  unit: string;
  qty: number;
  value: number;
  /** Остаток после движения — только когда выбраны и точка, и товар. */
  balance: number | null;
};
export type MovementPage = { total: number; rows: MovementRow[] };
export type ProductSupplierRow = {
  product: string;
  supplier: string;
  supplierName: string;
  code: string;
  price: number;
  moq: number;
  pack: number;
  leadDays: number;
  note: string;
  primary: boolean;
};
export type PriceHistoryRow = {
  id: number;
  product: string;
  sku: string;
  name: string;
  kind: "price" | "cost" | "wholesale" | "supplier";
  ref: string | null;
  refName: string | null;
  oldValue: number;
  newValue: number;
  created: string;
  source: string;
};
