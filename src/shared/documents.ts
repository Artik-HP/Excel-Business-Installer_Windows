import { z } from "zod";
import { id, dayString, exportReports } from "./primitives.js";
import { reportDefinition } from "./analysis.js";
import { LIST_LIMIT_MAX } from "./limits.js";

// Печатные документы: накладные, акты, заказ поставщику, КП, счёт, прайс-лист, ценники, отчёты.
// Один документ — одна модель (DocModel): из неё строятся превью, PDF и XLSX.
// Деньги — целые копейки, количества — тысячные доли (в моделях значения уже отформатированы).

export const docLangs = ["ru", "uk", "en"] as const;
export type DocLang = (typeof docLangs)[number];

/** Складские документы, из которых печатаются накладные и акты. */
export const postedKinds = [
  "receipt",
  "sale",
  "return",
  "writeoff",
  "supplierReturn",
  "adjustment",
  "transfer",
] as const;
/** Документы с номером: сохраняются в журнале как неизменяемый снимок. */
export const numberedKinds = [...postedKinds, "offer", "invoice"] as const;
export type NumberedKind = (typeof numberedKinds)[number];
export type DocKind =
  | NumberedKind
  | "purchaseOrder"
  | "priceList"
  | "priceTags"
  | "report"
  | "builder"
  | "management";

/** Раскладки ценников: сетка на листе A4 или рулонная этикетка (размеры в миллиметрах). */
export type LabelLayout = {
  cols: number;
  rows: number;
  w: number;
  h: number;
  pageW: number;
  pageH: number;
  /** Поле слева и сверху листа. */
  mx: number;
  my: number;
};
export const labelLayouts = {
  "a4-3x8": {
    cols: 3,
    rows: 8,
    w: 70,
    h: 37,
    pageW: 210,
    pageH: 297,
    mx: 0,
    my: 0.5,
  },
  "a4-3x7": {
    cols: 3,
    rows: 7,
    w: 70,
    h: 42.4,
    pageW: 210,
    pageH: 297,
    mx: 0,
    my: 0.1,
  },
  "a4-4x10": {
    cols: 4,
    rows: 10,
    w: 52.5,
    h: 29.7,
    pageW: 210,
    pageH: 297,
    mx: 0,
    my: 0,
  },
  "a4-2x5": {
    cols: 2,
    rows: 5,
    w: 105,
    h: 59.4,
    pageW: 210,
    pageH: 297,
    mx: 0,
    my: 0,
  },
  "roll-58x40": {
    cols: 1,
    rows: 1,
    w: 58,
    h: 40,
    pageW: 58,
    pageH: 40,
    mx: 0,
    my: 0,
  },
  "roll-40x30": {
    cols: 1,
    rows: 1,
    w: 40,
    h: 30,
    pageW: 40,
    pageH: 30,
    mx: 0,
    my: 0,
  },
} as const satisfies Record<string, LabelLayout>;
export type LabelLayoutId = keyof typeof labelLayouts;
export const labelLayoutIds = Object.keys(labelLayouts) as [
  LabelLayoutId,
  ...LabelLayoutId[],
];

// ---------- профиль компании ----------
export const companyFields = z.object({
  name: z.string().trim().max(200).default(""),
  legalName: z.string().trim().max(300).default(""),
  taxId: z.string().trim().max(60).default(""),
  address: z.string().trim().max(400).default(""),
  phone: z.string().trim().max(100).default(""),
  email: z.string().trim().max(200).default(""),
  site: z.string().trim().max(200).default(""),
  bank: z.string().trim().max(300).default(""),
  account: z.string().trim().max(100).default(""),
  footer: z.string().trim().max(500).default(""),
});
export type CompanyFields = z.output<typeof companyFields>;
export type CompanyProfile = CompanyFields & {
  /** Логотип как data URL (PNG, JPEG, GIF или WebP, до 512 КБ) или пустая строка. */
  logo: string;
  updated: string;
};
export const maxLogoBytes = 512 * 1024;

// ---------- источники документов ----------
const manualLine = z.object({
  product: id.optional(),
  sku: z.string().trim().max(100).default(""),
  name: z.string().trim().min(1).max(300),
  unit: z.string().trim().max(20).default(""),
  /** Тысячные доли единицы. */
  qty: z.number().int().min(1).max(1_000_000_000),
  /** Копейки за единицу. */
  price: z.number().int().min(0).max(1_000_000_000),
});
export const manualDoc = z.object({
  customer: z.string().trim().min(1).max(300),
  customerDetails: z.string().trim().max(1000).default(""),
  validUntil: dayString.optional(),
  note: z.string().trim().max(2000).default(""),
  lines: z.array(manualLine).min(1).max(500),
});
export type ManualDoc = z.output<typeof manualDoc>;

const store = id.optional();
const range = {
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
};
export const docSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("purchaseOrder"), id }),
  /** Складской документ → накладная или акт (журнал). */
  z.object({ kind: z.literal("posted"), id }),
  z.object({ kind: z.literal("offer"), data: manualDoc }),
  z.object({ kind: z.literal("invoice"), data: manualDoc }),
  /** Уже сформированный документ из журнала. */
  z.object({ kind: z.literal("journal"), id }),
  z.object({
    kind: z.literal("priceList"),
    store,
    category: z.string().max(150).optional(),
    priceKind: z.enum(["retail", "wholesale"]).default("retail"),
    inStockOnly: z.boolean().default(false),
    barcode: z.boolean().default(true),
  }),
  z.object({
    kind: z.literal("priceTags"),
    items: z
      .array(
        z.object({
          product: id,
          copies: z.number().int().min(1).max(500).default(1),
        }),
      )
      .min(1)
      .max(500),
    layout: z.enum(labelLayoutIds).default("a4-3x8"),
    code: z.enum(["auto", "code128", "qr", "none"]).default("auto"),
    showSku: z.boolean().default(true),
  }),
  z.object({
    kind: z.literal("report"),
    report: z.enum(exportReports),
    store,
    ...range,
  }),
  z.object({ kind: z.literal("builder"), definition: reportDefinition }),
  z.object({ kind: z.literal("management"), store, ...range }),
]);
export type DocSource = z.output<typeof docSource>;
const lang = z.enum(docLangs).default("ru");
const target = { source: docSource, lang };

export const documentActions = {
  companyGet: z.object({}),
  companySave: companyFields,
  /** Выбор файла логотипа выполняет main (системный диалог). */
  companyLogo: z.object({}),
  companyLogoClear: z.object({}),
  /** Построение документа для превью; для нумерованных видов без записи в журнал. */
  docBuild: z.object(target),
  /** Присвоение номера и сохранение снимка в журнале (складские документы, КП, счёт). */
  docCreate: z.object(target),
  docJournal: z.object({
    kind: z.enum(numberedKinds).optional(),
    status: z.enum(["issued", "cancelled"]).optional(),
    search: z.string().trim().max(300).optional(),
    limit: z.number().int().min(1).max(LIST_LIMIT_MAX).default(200),
  }),
  docCancel: z.object({ id }),
  /** Недавние складские документы, из которых можно напечатать накладную или акт. */
  docSources: z.object({
    kind: z.enum(postedKinds).optional(),
    limit: z.number().int().min(1).max(LIST_LIMIT_MAX).default(200),
  }),
  /** Готовый документ для печати: нумерованный вид должен быть уже сформирован. */
  docHtml: z.object(target),
  /** Сохранение в XLSX (диалог выбора файла открывает main). */
  docXlsx: z.object(target),
  /** Сохранение в PDF: печать выполняет main (Chromium), поэтому в worker обработчика нет. */
  docPdf: z.object(target),
};

// ---------- модель документа ----------
export type DocNumber = {
  /** Значение в основных единицах (для XLSX): деньги — гривны, количества — штуки. */
  n: number;
  /** Отформатированный текст для экрана и PDF. */
  text: string;
  fmt: "money" | "qty" | "int" | "percent";
};
export type DocCell = string | DocNumber;
export type DocColumn = { label: string; align?: "left" | "right" | "center" };
export type DocTable = {
  title?: string;
  columns: DocColumn[];
  rows: DocCell[][];
  totals?: DocCell[];
};
export type DocTag = {
  name: string;
  price: string;
  sku: string;
  unit: string;
  code: { format: "ean13" | "code128" | "qr"; value: string } | null;
};
export type DocBlock =
  | { type: "table"; table: DocTable }
  | {
      type: "kpis";
      items: {
        label: string;
        value: string;
        delta?: string;
        trend?: "up" | "down" | "flat";
      }[];
    }
  | { type: "text"; title?: string; text: string }
  | { type: "tags"; layout: LabelLayoutId; tags: DocTag[] };
export type DocPage = {
  width: number;
  height: number;
  landscape: boolean;
  /** Поля страницы, мм. */
  margin: number;
};
export type DocModel = {
  version: 1;
  kind: DocKind;
  lang: DocLang;
  title: string;
  /** Пусто, пока документ не сформирован. */
  number: string;
  date: string;
  company: { name: string; lines: string[] };
  parties: { label: string; lines: string[] }[];
  meta: { label: string; value: string }[];
  blocks: DocBlock[];
  summary: { label: string; value: DocCell; strong?: boolean }[];
  notes: string;
  signatures: string[];
  footer: string;
  disclaimer: string;
  page: DocPage;
  /** Черновик: на странице печатается водяной знак. */
  draft: boolean;
};
export type DocBuild = {
  model: DocModel;
  /** Тело документа и его стили (ограничены классом .sfd): из них заполняется превью. */
  body: string;
  css: string;
  /** Правила печати (@page): размер листа, поля, колонтитул; нужны только для PDF. */
  pageCss: string;
  /** Заголовок страницы для PDF. */
  title: string;
  /** Имя файла без расширения. */
  name: string;
  journalId: string | null;
};
export type JournalRow = {
  id: string;
  kind: NumberedKind;
  number: string;
  title: string;
  created: string;
  status: "issued" | "cancelled";
  lang: DocLang;
  /** Для складских документов — идентификатор исходного документа. */
  source: string | null;
};
export type DocSourceRow = {
  id: string;
  kind: (typeof postedKinds)[number];
  created: string;
  store: string;
  storeName: string;
  targetName: string | null;
  total: number;
  cost: number;
  /** Номер накладной или акта, если документ уже сформирован. */
  number: string | null;
};
