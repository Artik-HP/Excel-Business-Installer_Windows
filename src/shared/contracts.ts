import { z } from "zod";
import { WORKING_TABLE_COLUMNS } from "./table-limits.js";
import { id, text, amount, qty, exportReports } from "./primitives.js";
import { systemActions } from "./system.js";
import { licenseActions } from "./licensing.js";
import { updateActions } from "./updates.js";
import { backupCenterActions } from "./backups.js";
import { connectorActions } from "./connectors.js";
import { fileCheckActions } from "./file-check.js";
import { tableActions, encodingChoice, delimiterChoice } from "./table.js";
import { tradingActions } from "./trading.js";
import { formulaActions } from "./excel-compatibility.js";
import { transferActions } from "./transfer.js";
import { bulkTransferActions } from "./bulk-transfer.js";
import { smartMoveActions } from "./smart-move.js";
import { stockActions, type StockImportReview } from "./stock.js";
import { purchasingActions } from "./purchasing.js";
import { pricelistActions } from "./pricelist.js";
import { analysisActions } from "./analysis.js";
import { documentActions } from "./documents.js";
import { workflowActions, type AutomationEvent } from "./workflow.js";
import { integrationActions } from "./integrations.js";
import { assistantActions } from "./assistant.js";
import { assistantChatActions } from "./assistant-chat.js";
import { authActions } from "./auth.js";
import { lotActions, batchSchema } from "./lots.js";
import { connectionActions } from "./connections.js";
import { insightsActions } from "./insights.js";
export const productSchema = z.object({
  id: id.optional(),
  sku: text,
  name: text,
  barcode: z.string().trim().max(100).default(""),
  category: z.string().max(150).default(""),
  brand: z.string().max(150).default(""),
  description: z.string().max(3000).default(""),
  unit: z.enum(["pcs", "kg", "l"]).default("pcs"),
  cost: amount.default(0),
  price: amount.default(0),
  minimum: amount.default(0),
  supplier: id.nullable().default(null),
  active: z.boolean().default(true),
  tax: z.number().int().min(0).max(10000).default(0),
  // Расширенная карточка (миграция v4). Не переданное значение при обновлении не затирается,
  // поэтому прежние клиенты и импорт не теряют эти данные.
  wholesale: amount.optional(),
  manufacturer: z.string().trim().max(150).optional(),
  maximum: qty.optional(),
  safety: qty.optional(),
  pack: qty.optional(),
  shelfDays: z.number().int().min(0).max(36500).optional(),
  location: z.string().trim().max(150).optional(),
  image: z.string().trim().max(500).optional(),
});
export type ProductInput = z.input<typeof productSchema>;
/** Поля расширенной карточки: в БД всегда заполнены (по умолчанию 0 / пустая строка). */
export type ProductExtra = {
  wholesale: number;
  manufacturer: string;
  maximum: number;
  safety: number;
  pack: number;
  shelfDays: number;
  location: string;
  image: string;
};
export type Product = Omit<z.output<typeof productSchema>, keyof ProductExtra> &
  ProductExtra & {
    id: string;
    created: string;
    updated: string;
  };
export type StoreKind = "store" | "warehouse";
export type Store = {
  id: string;
  name: string;
  address: string;
  contact: string;
  active: number;
  kind: StoreKind;
};
export const supplierCurrencies = ["", "UAH", "RUB", "EUR", "USD"] as const;
export type Supplier = {
  id: string;
  name: string;
  contact: string;
  phone: string;
  email: string;
  address: string;
  currency: (typeof supplierCurrencies)[number];
  paymentTerms: string;
  /** Срок поставки, дней. */
  leadDays: number;
  /** Минимальная сумма заказа, копейки. */
  minOrder: number;
  note: string;
  active: number;
};
export type Balance = {
  store: string;
  product: string;
  qty: number;
  value: number;
  name: string;
  sku: string;
  unit: string;
  minimum: number;
  storeName: string;
  /** Активные резервы. */
  reserved: number;
  /** Остаток минус резервы: столько можно продать или списать. */
  available: number;
  /** Перемещения в пути, направленные в эту точку. */
  incoming: number;
};
export type Document = {
  id: string;
  kind: string;
  store: string;
  target: string | null;
  status: string;
  created: string;
  total: number;
  cost: number;
  discount: number;
  note: string;
  reference: string | null;
};
export type Line = {
  id: string;
  document: string;
  product: string;
  qty: number;
  amount: number;
  cost: number;
  discount: number;
  source: string | null;
  name: string;
  sku: string;
  unit: string;
  returned: number;
};
export type Audit = {
  id: number;
  created: string;
  action: string;
  entity: string;
  details: string;
};
export type Period = { store?: string; from?: string; to?: string };
export type Metrics = {
  inventoryByUnit: { unit: string; qty: number }[];
  revenue: number;
  cost: number;
  grossProfit: number;
  sales: number;
  returns: number;
  discounts: number;
  refunds: number;
  average: number;
  inventory: number;
  inventoryValue: number;
  low: number;
  products: number;
  stores: number;
  today: number;
  daily: { day: string; revenue: number; profit: number }[];
  byStore: { name: string; revenue: number; profit: number }[];
  top: { name: string; qty: number; revenue: number }[];
  categories: { name: string; revenue: number }[];
};
export type Snapshot = {
  /** Непрозрачная версия БД для актуальности чтений; фильтр или повторное чтение её не меняют. */
  revision?: string;
  brand: {
    name: string;
    fullName: string;
    developer: string;
    logo: string;
    version: string;
  };
  demo: boolean;
  products: Product[];
  categories: string[];
  productCount: number;
  stores: Store[];
  suppliers: Supplier[];
  balances: Balance[];
  lowStock?: true;
  lowStockStore?: string | null;
  /** Последние документы периода (не больше `documentLimit`) и перемещения «в пути» (не больше `TRANSIT_LIST_LIMIT`). */
  documents: Document[];
  /** Всего документов за период и точку: если больше `documentLimit`, окно показывает, что часть не показана. */
  documentTotal: number;
  /** Из них продаж и возвратов: список раздела «Продажи» — это они, а не все виды документов. */
  salesTotal: number;
  /** Всего перемещений «в пути» по точке (независимо от периода): список получения ограничен `TRANSIT_LIST_LIMIT`. */
  transitTotal: number;
  audit: Audit[];
  /** Всего записей журнала изменений (показаны последние `auditLimit`). */
  auditTotal: number;
  metrics: Metrics;
  settings: Record<string, string>;
  imports: { id: string; created: string; count: number }[];
  templates: { name: string; mapping: string }[];
};
export type Mapping = Record<string, string>;
export type ExcelSheet = {
  name: string;
  headers: string[];
  rows: string[][];
  headerRow?: number;
  rowNumbers?: number[];
};
export type Preview = {
  token: string;
  fileName: string;
  /** Unsaved changes in the in-memory editor, including sheet operations. */
  modified?: boolean;
  /** Формат источника: xlsx, csv, json … (для подсказок в интерфейсе). */
  format?: string;
  encoding?: string;
  delimiter?: string;
  /** Предупреждения чтения: переименованные заголовки, макросы XLSM, пропущенные операторы SQL. */
  warnings?: string[];
  sheets: {
    name: string;
    headers: string[];
    count: number;
    rows: string[][];
  }[];
};
export type Validation = {
  creates: number;
  updates: number;
  errors: { row: number; message: string }[];
  count: number;
  duplicate: boolean;
  stockReview?: StockImportReview;
};
const postSchema = z.object({
  id,
  kind: z.enum([
    "receipt",
    "sale",
    "writeoff",
    "supplierReturn",
    "adjustment",
    "transfer",
  ]),
  store: id,
  target: id.optional(),
  lotPolicy: z.enum(["fifo", "fefo"]).optional(),
  note: z.string().max(2000).default(""),
  discount: amount.default(0),
  lines: z
    .array(
      z.object({
        product: id,
        qty,
        price: amount.optional(),
        discount: amount.default(0),
        batch: batchSchema.optional(),
      }),
    )
    .min(1)
    .max(500),
  created: z.string().datetime().optional(),
});
const stockCountSchema = postSchema.omit({ target: true, created: true, discount: true })
  .extend({ kind: z.literal("adjustment") }).strict();
export type StockCountInput = z.input<typeof stockCountSchema>;

const coreActions = {
  snapshot: z.object({
    search: z.string().max(300).default(""),
    page: z.number().int().min(0).max(10000).default(0),
    category: z.string().max(150).default(""),
    sort: z.enum(["name", "price", "sku"]).default("name"),
    store: id.optional(),
    lowStock: z.boolean().optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
    // Сколько последних документов периода и записей журнала вернуть (окно просит больше кнопкой «Показать ещё»).
    documentLimit: z.number().int().min(50).max(2000).default(200),
    auditLimit: z.number().int().min(50).max(2000).default(200),
  }),
  productSave: productSchema,
  productSearch: z.object({ search: z.string().max(300).default("") }),
  bulkPrice: z.object({ ids: z.array(id).min(1).max(1000), price: amount }),
  storeSave: z.object({
    id: id.optional(),
    name: text,
    address: z.string().max(500).default(""),
    contact: z.string().max(300).default(""),
    active: z.boolean().default(true),
    kind: z.enum(["store", "warehouse"]).optional(),
  }),
  supplierSave: z.object({
    id: id.optional(),
    name: text,
    contact: z.string().max(300).default(""),
    // Карточка поставщика (миграция v4); не переданное при обновлении не затирается.
    phone: z.string().trim().max(60).optional(),
    email: z
      .string()
      .trim()
      .max(200)
      .refine((v) => !v || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), {
        message: "Некорректный адрес электронной почты",
      })
      .optional(),
    address: z.string().trim().max(500).optional(),
    currency: z.enum(supplierCurrencies).optional(),
    paymentTerms: z.string().trim().max(300).optional(),
    leadDays: z.number().int().min(0).max(3650).optional(),
    minOrder: amount.optional(),
    note: z.string().trim().max(1000).optional(),
    active: z.boolean().optional(),
  }),
  post: postSchema,
  stockCountPreview: stockCountSchema,
  stockCountPost: z.object({ count: stockCountSchema, hash: z.string().regex(/^[a-f0-9]{64}$/) }),
  stockCountExport: z.object({ count: stockCountSchema, hash: z.string().regex(/^[a-f0-9]{64}$/) }),
  stockCountSheet: z.object({ store: id, products: z.array(id).min(1).max(500) }).strict(),
  returnSale: z.object({
    id,
    sale: id,
    lines: z
      .array(z.object({ line: id, qty: qty.refine((v) => v > 0) }))
      .min(1)
      .max(500),
  }),
  receiveTransfer: z.object({ id }),
  lines: z.object({ id }),
  settings: z.object({
    language: z.enum(["ru", "uk", "en"]),
    theme: z.enum(["light", "dark"]),
    currency: z.enum(["UAH", "RUB", "EUR", "USD"]),
    autoBackup: z.enum(["off", "daily"]),
    // Параметры экспорта CSV (необязательные: прежние клиенты их не передают).
    csvDelimiter: z.enum([";", ",", "	", "|"]).optional(),
    csvEncoding: z.enum(["utf-8-bom", "utf-8", "windows-1251"]).optional(),
    // Десятичный разделитель чисел в CSV/TSV/TXT: «auto» — запятая при разделителе «;», иначе точка.
    csvDecimal: z.enum(["auto", "comma", "dot"]).optional(),
  }),
  excelOpen: z.object({
    encoding: encodingChoice.optional(),
    delimiter: delimiterChoice.optional(),
  }),
  cancel: z.object({}),
  excelEdit: z.object({
    token: id,
    sheet: text,
    row: z.number().int().min(0).max(50000),
    column: z.number().int().min(0).max(WORKING_TABLE_COLUMNS - 1),
    value: z.string().max(10000),
  }),
  excelRows: z.object({
    token: id,
    sheet: text,
    offset: z.number().int().min(0).max(50000).default(0),
  }),
  excelAppend: z.object({
    token: id,
    sheet: text,
    kind: z.enum(["row", "column"]),
    name: z.string().max(300).default(""),
  }),
  excelExport: z.object({
    token: id,
    sheet: text,
    filter: z.string().max(300).default(""),
    deduplicate: z.boolean().default(false),
    priceColumn: z.string().max(300).default(""),
    pricePercent: z.number().int().min(-100).max(1000).default(0),
  }),
  excelCombine: z.object({
    token: id,
    sheet: text,
    mode: z.enum(["merge", "compare"]),
    key: text,
    keys: z.array(text).min(1).max(10).optional(),
    preview: z.boolean().optional(),
    secondToken: id.optional(),
    secondSheet: text.optional(),
    describe: z.boolean().optional(),
    columnMapping: z.record(z.string().max(300), z.string().max(300)).optional(),
  }),
  excelValidate: z.object({
    token: id,
    sheet: text,
    mapping: z.record(z.string(), z.string()),
    store: id.optional(),
    mode: z.enum(["catalog", "stock", "sales"]).default("catalog"),
    policy: z.enum(["create", "update"]).default("create"),
  }),
  excelCommit: z.object({
    token: id,
    sheet: text,
    mapping: z.record(z.string(), z.string()),
    store: id.optional(),
    mode: z.enum(["catalog", "stock", "sales"]).default("catalog"),
    policy: z.enum(["create", "update"]).default("create"),
    id,
    stockReviewHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  }),
  excelStockReviewRows: z.object({
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    offset: z.number().int().min(0).max(250_000).default(0),
  }),
  templateSave: z.object({
    name: text,
    mapping: z.record(z.string(), z.string()),
  }),
  export: z.object({
    report: z.enum(exportReports),
    store: id.optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
  }),
  excelSave: z.object({
    headers: z.array(z.string().max(300)).min(1).max(100),
    rows: z.array(z.array(z.union([z.string().max(10000), z.number().finite(), z.boolean()]))).max(50000),
  }),
  backup: z.object({}),
  restore: z.object({}),
  backups: z.object({}),
  demo: z.object({ enabled: z.boolean() }),
  assistant: z.object({
    query: text,
    store: id.optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
  }),
  demoReset: z.object({}),
};
// Новые возможности подключаются отдельными модулями (src/shared/<модуль>.ts) и
// обработчиками в src/core/modules; существующие действия не меняются.
export const actions = {
  ...coreActions,
  ...systemActions,
  ...licenseActions,
  ...updateActions,
  ...backupCenterActions,
  ...connectorActions,
  ...fileCheckActions,
  ...tableActions,
  ...tradingActions,
  ...formulaActions,
  ...transferActions,
  ...bulkTransferActions,
  ...smartMoveActions,
  ...stockActions,
  ...insightsActions,
  ...purchasingActions,
  ...pricelistActions,
  ...analysisActions,
  ...documentActions,
  ...workflowActions,
  ...integrationActions,
  ...assistantActions,
  ...assistantChatActions,
  ...authActions,
  ...lotActions,
  ...connectionActions,
};
export type Action = keyof typeof actions;
export type ApiResult =
  | Snapshot
  | Product
  | Store
  | Supplier
  | Document
  | Line[]
  | Preview
  | Validation
  | string
  | string[]
  | null;
export type Progress = { phase: string; completed: number; total: number };
export interface Bridge {
  onPrepareClose(callback: () => Promise<boolean>): () => void;
  call<T = ApiResult>(action: Action, input?: unknown): Promise<T>;
  onProgress(callback: (progress: Progress) => void): () => void;
  onEvent(callback: (event: AutomationEvent) => void): () => void;
  pathForFile(file: File): string;
}
declare global {
  interface Window {
    storeflow: Bridge;
  }
}
