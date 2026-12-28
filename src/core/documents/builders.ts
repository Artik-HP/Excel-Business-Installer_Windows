import type { Document, Store, Supplier } from "../../shared/contracts.js";
import {
  labelLayouts,
  postedKinds,
  type CompanyProfile,
  type DocBlock,
  type DocCell,
  type DocColumn,
  type DocKind,
  type DocLang,
  type DocModel,
  type DocPage,
  type DocSource,
  type DocTable,
  type DocTag,
  type ManualDoc,
  type NumberedKind,
} from "../../shared/documents.js";
import { reportLabels } from "../../shared/reportlabels.js";
import type { Analysis } from "../analysis.js";
import type { Analytics } from "../analytics.js";
import type { Database } from "../database.js";
import type { Ledger } from "../ledger.js";
import { add, mulDiv } from "../numbers.js";
import type { Purchasing } from "../purchasing.js";
import type { ReportBuilder } from "../reportbuilder.js";
import { code128, encodeRetail } from "./barcode.js";
import type { Fmt } from "./format.js";
import { label, type DocKey } from "./strings.js";
import { localDay } from "../local-day.js";

// Сборка моделей документов из данных программы. Здесь нет разметки: модель описывает содержание,
// а превью, PDF и XLSX получают её через render.ts и xlsx.ts.
export type Ctx = {
  db: Database;
  ledger: Ledger;
  purchasing: Purchasing;
  analytics: Analytics;
  analysis: Analysis;
  reports: ReportBuilder;
  lang: DocLang;
  company: CompanyProfile;
  fmt: Fmt;
  now: Date;
};
const t = (ctx: Ctx, key: DocKey) => label(ctx.lang, key);

const PORTRAIT: DocPage = {
  width: 210,
  height: 297,
  landscape: false,
  margin: 12,
};
const LANDSCAPE: DocPage = {
  width: 297,
  height: 210,
  landscape: true,
  margin: 10,
};
/** Лист A4: альбомный, если в таблице больше восьми столбцов. */
const pageFor = (columns: number): DocPage =>
  columns > 8 ? LANDSCAPE : PORTRAIT;

/** Ограничение на число строк в одном документе: больше — это уже выгрузка, а не печатная форма. */
export const maxRows = 20_000;
/** Подпись под документом, обрезанным по `maxRows`: без неё нехватка строк выглядела бы как их отсутствие в учёте. */
const rowsCutNote = (ctx: Ctx) => t(ctx, "rowsCut").replace("{n}", String(maxRows));
export const maxTags = 5_000;

function companyBlock(ctx: Ctx): DocModel["company"] {
  const c = ctx.company;
  const name = c.name || c.legalName;
  const lines: string[] = [];
  if (c.legalName && c.legalName !== name) lines.push(c.legalName);
  if (c.address) lines.push(c.address);
  if (c.taxId) lines.push(`${t(ctx, "taxId")}: ${c.taxId}`);
  const contacts = [c.phone, c.email, c.site].filter(Boolean).join(" · ");
  if (contacts) lines.push(contacts);
  return { name, lines };
}

export function base(
  ctx: Ctx,
  kind: DocKind,
  over: Partial<DocModel> = {},
): DocModel {
  const title = t(
    ctx,
    `kind_${kind === "builder" ? "report" : kind}` as DocKey,
  );
  return {
    version: 1,
    kind,
    lang: ctx.lang,
    title,
    number: "",
    date: ctx.fmt.date(ctx.now),
    company: companyBlock(ctx),
    parties: [],
    meta: [],
    blocks: [],
    summary: [],
    notes: "",
    signatures: [],
    footer: ctx.company.footer,
    disclaimer: t(ctx, "disclaimer"),
    page: PORTRAIT,
    draft: false,
    ...over,
  };
}

const table = (
  columns: DocColumn[],
  rows: DocCell[][],
  totals?: DocCell[],
  title?: string,
): DocTable => ({
  columns,
  rows,
  ...(totals ? { totals } : {}),
  ...(title ? { title } : {}),
});
const left = (l: string): DocColumn => ({ label: l });
const right = (l: string): DocColumn => ({ label: l, align: "right" });
const nonEmpty = (list: (string | null | undefined)[]) =>
  list.filter((s): s is string => !!s && s.trim() !== "");
const slug = (s: string) =>
  s
    .replace(/[\\/:*?"<>|\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
/** Имя файла по умолчанию: номер или «Название-ГГГГ-ММ-ДД». */
export function fileName(model: DocModel, now: Date): string {
  return slug(model.number || `${model.title}-${localDay(now)}`);
}

// ---------- заказ поставщику ----------
export function purchaseOrder(ctx: Ctx, id: string): DocModel {
  const d = ctx.purchasing.detail(id);
  const o = d.order;
  const supplier = ctx.db.one<Supplier>(
    "SELECT * FROM suppliers WHERE id=?",
    o.supplier,
  );
  const store = ctx.db.one<Store>("SELECT * FROM stores WHERE id=?", o.store);
  const rows = d.lines.map((l, i): DocCell[] => [
    String(i + 1),
    l.sku,
    l.code,
    l.name,
    ctx.fmt.unit(l.unit),
    ctx.fmt.qtyCell(l.qty),
    ctx.fmt.moneyCell(l.price),
    ctx.fmt.moneyCell(l.amount),
  ]);
  const total = d.lines.reduce((s, l) => add(s, l.amount), 0);
  return base(ctx, "purchaseOrder", {
    number: o.number,
    date: ctx.fmt.date(o.created),
    draft: o.status === "draft",
    parties: [
      {
        label: t(ctx, "supplier"),
        lines: nonEmpty([
          o.supplierName,
          supplier?.contact,
          supplier?.phone,
          supplier?.email,
          supplier?.address,
        ]),
      },
      {
        label: t(ctx, "recipient"),
        lines: nonEmpty([o.storeName, store?.address, store?.contact]),
      },
    ],
    meta: [
      { label: t(ctx, "status"), value: t(ctx, `po_${o.status}` as DocKey) },
      ...(o.expected
        ? [{ label: t(ctx, "expected"), value: ctx.fmt.date(o.expected) }]
        : []),
      ...(supplier?.paymentTerms
        ? [{ label: t(ctx, "paymentTerms"), value: supplier.paymentTerms }]
        : []),
      { label: t(ctx, "currency"), value: ctx.fmt.currency },
    ],
    blocks: [
      {
        type: "table",
        table: table(
          [
            left(t(ctx, "no")),
            left(t(ctx, "sku")),
            left(t(ctx, "supplierCode")),
            left(t(ctx, "name")),
            left(t(ctx, "unit")),
            right(t(ctx, "qty")),
            right(t(ctx, "price")),
            right(t(ctx, "amount")),
          ],
          rows,
          ["", "", "", t(ctx, "total"), "", "", "", ctx.fmt.moneyCell(total)],
        ),
      },
    ],
    notes: o.note,
    signatures: [t(ctx, "sig_prepared"), t(ctx, "sig_supplier")],
    page: PORTRAIT,
  });
}

// ---------- складские документы ----------
const signatures: Record<NumberedKind, DocKey[]> = {
  receipt: ["sig_received", "sig_sender"],
  sale: ["sig_released", "sig_customer"],
  return: ["sig_received", "sig_customer"],
  writeoff: ["sig_commission", "sig_approved"],
  supplierReturn: ["sig_released", "sig_supplier"],
  adjustment: ["sig_commission", "sig_responsible"],
  transfer: ["sig_released", "sig_received"],
  offer: ["sig_prepared"],
  invoice: ["sig_prepared"],
};
const blank = "________________________";

export function posted(
  ctx: Ctx,
  id: string,
): { model: DocModel; kind: NumberedKind } {
  const doc: Document = ctx.ledger.document(id);
  if (!(postedKinds as readonly string[]).includes(doc.kind))
    throw new Error("Для этого документа нет печатной формы");
  const kind = doc.kind as NumberedKind;
  const lines = ctx.ledger.lines(id);
  const store = ctx.db.one<Store>("SELECT * FROM stores WHERE id=?", doc.store);
  const target = doc.target
    ? ctx.db.one<Store>("SELECT * FROM stores WHERE id=?", doc.target)
    : undefined;
  const storeLines = nonEmpty([store?.name, store?.address, store?.contact]);
  let columns: DocColumn[];
  let rows: DocCell[][];
  let totals: DocCell[];
  const head = [
    left(t(ctx, "no")),
    left(t(ctx, "sku")),
    left(t(ctx, "name")),
    left(t(ctx, "unit")),
  ];
  if (kind === "adjustment") {
    // Остатки до и после берутся из движений документа: «после» — бегущий остаток на этом движении.
    const moves = ctx.db.all<{
      product: string;
      delta: number;
      value: number;
      after: number;
    }>(
      `SELECT m.product,m.qty delta,m.value,(SELECT COALESCE(SUM(x.qty),0) FROM movements x WHERE x.store=m.store AND x.product=m.product AND x.id<=m.id) after FROM movements m WHERE m.document=?`,
      id,
    );
    const byProduct = new Map(moves.map((m) => [m.product, m]));
    columns = [
      ...head,
      right(t(ctx, "bookQty")),
      right(t(ctx, "countedQty")),
      right(t(ctx, "diffQty")),
      right(t(ctx, "diffValue")),
    ];
    let sum = 0;
    rows = lines.map((l, i) => {
      const m = byProduct.get(l.product);
      const delta = m?.delta ?? 0;
      const after = m?.after ?? 0;
      sum += m?.value ?? 0;
      return [
        String(i + 1),
        l.sku,
        l.name,
        ctx.fmt.unit(l.unit),
        ctx.fmt.qtyCell(after - delta),
        ctx.fmt.qtyCell(after),
        ctx.fmt.qtyCell(delta),
        ctx.fmt.moneyCell(m?.value ?? 0),
      ];
    });
    totals = ["", "", t(ctx, "total"), "", "", "", "", ctx.fmt.moneyCell(sum)];
  } else if (kind === "sale" || kind === "return") {
    const hasDiscount = lines.some((l) => l.discount > 0);
    columns = [
      ...head,
      right(t(ctx, "qty")),
      right(t(ctx, "price")),
      ...(hasDiscount ? [right(t(ctx, "discount"))] : []),
      right(t(ctx, "amount")),
    ];
    rows = lines.map((l, i) => [
      String(i + 1),
      l.sku,
      l.name,
      ctx.fmt.unit(l.unit),
      ctx.fmt.qtyCell(l.qty),
      // Цена за единицу до скидки: (сумма + скидка) / количество.
      ctx.fmt.moneyCell(mulDiv(l.amount + l.discount, 1000, l.qty)),
      ...(hasDiscount ? [ctx.fmt.moneyCell(l.discount)] : []),
      ctx.fmt.moneyCell(l.amount),
    ]);
    totals = [
      ...Array<string>(6).fill(""),
      ...(hasDiscount ? [ctx.fmt.moneyCell(doc.discount)] : []),
      ctx.fmt.moneyCell(doc.total),
    ];
    totals[2] = t(ctx, "total");
  } else {
    columns = [
      ...head,
      right(t(ctx, "qty")),
      right(t(ctx, "price")),
      right(t(ctx, "amount")),
    ];
    rows = lines.map((l, i) => [
      String(i + 1),
      l.sku,
      l.name,
      ctx.fmt.unit(l.unit),
      ctx.fmt.qtyCell(l.qty),
      ctx.fmt.moneyCell(mulDiv(l.cost, 1000, l.qty)),
      ctx.fmt.moneyCell(l.cost),
    ]);
    totals = ["", "", t(ctx, "total"), "", "", "", ctx.fmt.moneyCell(doc.cost)];
  }
  const parties: DocModel["parties"] = [];
  const meta: DocModel["meta"] = [];
  const receipt =
    kind === "receipt"
      ? ctx.db.one<{ invoice: string; number: string; supplier: string }>(
          "SELECT r.invoice,po.number,po.supplier FROM purchase_receipts r JOIN purchase_orders po ON po.id=r.purchase WHERE r.id=?",
          id,
        )
      : undefined;
  if (kind === "transfer") {
    parties.push(
      { label: t(ctx, "fromStore"), lines: storeLines },
      {
        label: t(ctx, "toStore"),
        lines: nonEmpty([target?.name, target?.address, target?.contact]),
      },
    );
    meta.push({
      label: t(ctx, "status"),
      value: t(ctx, doc.status === "received" ? "st_received" : "st_transit"),
    });
  } else if (kind === "receipt") {
    const supplier = receipt
      ? ctx.db.one<Supplier>(
          "SELECT * FROM suppliers WHERE id=?",
          receipt.supplier,
        )
      : undefined;
    parties.push({ label: t(ctx, "recipient"), lines: storeLines });
    if (supplier)
      parties.unshift({
        label: t(ctx, "supplier"),
        lines: nonEmpty([
          supplier.name,
          supplier.contact,
          supplier.phone,
          supplier.address,
        ]),
      });
    if (receipt) {
      meta.push({
        label: t(ctx, "basis"),
        value: `${t(ctx, "purchaseBasis")} ${receipt.number}`,
      });
      if (receipt.invoice)
        meta.push({ label: t(ctx, "invoiceNo"), value: receipt.invoice });
    }
  } else if (kind === "sale") {
    parties.push(
      { label: t(ctx, "seller"), lines: storeLines },
      { label: t(ctx, "customer"), lines: [blank] },
    );
  } else if (kind === "supplierReturn") {
    parties.push(
      { label: t(ctx, "store"), lines: storeLines },
      { label: t(ctx, "supplier"), lines: [blank] },
    );
  } else {
    parties.push({ label: t(ctx, "store"), lines: storeLines });
  }
  if (kind === "return" && doc.reference) {
    const sale = ctx.db.one<{ created: string }>(
      "SELECT created FROM documents WHERE id=?",
      doc.reference,
    );
    if (sale)
      meta.push({
        label: t(ctx, "basis"),
        value: `${t(ctx, "saleReturnBasis")} ${ctx.fmt.date(sale.created)}`,
      });
  }
  const summary: DocModel["summary"] = [];
  if ((kind === "sale" || kind === "return") && doc.discount > 0)
    summary.push({
      label: t(ctx, "discountIncluded"),
      value: ctx.fmt.moneyCell(doc.discount),
    });
  return {
    model: base(ctx, kind, {
      date: ctx.fmt.date(doc.created),
      parties,
      meta,
      blocks: [{ type: "table", table: table(columns, rows, totals) }],
      summary,
      // У возврата примечание создаёт сама программа (на языке по умолчанию) — в печать не берём.
      notes: kind === "return" ? "" : doc.note,
      signatures: signatures[kind].map((k) => t(ctx, k)),
      page: pageFor(columns.length),
    }),
    kind,
  };
}

// ---------- КП и счёт ----------
export function manual(
  ctx: Ctx,
  kind: "offer" | "invoice",
  data: ManualDoc,
): DocModel {
  let total = 0;
  const rows = data.lines.map((l, i): DocCell[] => {
    const amount = mulDiv(l.price, l.qty, 1000);
    total = add(total, amount);
    return [
      String(i + 1),
      l.sku,
      l.name,
      // pcs, kg и l переводятся на язык документа; свободный текст остаётся как есть
      ctx.fmt.unit(l.unit),
      ctx.fmt.qtyCell(l.qty),
      ctx.fmt.moneyCell(l.price),
      ctx.fmt.moneyCell(amount),
    ];
  });
  const details = data.customerDetails.split(/\r?\n/).map((s) => s.trim());
  const c = ctx.company;
  const parties: DocModel["parties"] = [
    { label: t(ctx, "customer"), lines: nonEmpty([data.customer, ...details]) },
  ];
  if (kind === "invoice") {
    const pay = nonEmpty([
      c.legalName || c.name,
      c.bank,
      c.account ? `${t(ctx, "account")}: ${c.account}` : "",
    ]);
    if (pay.length) parties.push({ label: t(ctx, "payTo"), lines: pay });
  }
  const meta: DocModel["meta"] = [
    { label: t(ctx, "currency"), value: ctx.fmt.currency },
  ];
  if (data.validUntil)
    meta.push({
      label: t(ctx, "validUntil"),
      value: ctx.fmt.date(new Date(data.validUntil + "T00:00:00")),
    });
  return base(ctx, kind, {
    parties,
    meta,
    blocks: [
      {
        type: "table",
        table: table(
          [
            left(t(ctx, "no")),
            left(t(ctx, "sku")),
            left(t(ctx, "name")),
            left(t(ctx, "unit")),
            right(t(ctx, "qty")),
            right(t(ctx, "price")),
            right(t(ctx, "amount")),
          ],
          rows,
        ),
      },
    ],
    summary: [
      {
        label: t(ctx, kind === "invoice" ? "totalPayable" : "total"),
        value: ctx.fmt.moneyCell(total),
        strong: true,
      },
    ],
    notes: data.note,
    signatures: [t(ctx, "sig_prepared")],
    draft: true,
  });
}

// ---------- прайс-лист ----------
export function priceList(
  ctx: Ctx,
  src: Extract<DocSource, { kind: "priceList" }>,
): DocModel {
  const items = ctx.db.all<{
    sku: string;
    barcode: string | null;
    name: string;
    category: string;
    unit: string;
    price: number;
    wholesale: number;
  }>(
    `SELECT p.sku,p.barcode,p.name,COALESCE(p.category,'') category,p.unit,p.price,p.wholesale FROM products p WHERE p.active=1 AND (? IS NULL OR p.category=?) AND (?=0 OR EXISTS(SELECT 1 FROM balances b WHERE b.product=p.id AND b.qty>0 AND (? IS NULL OR b.store=?))) ORDER BY storeflow_sortkey(p.category),p.category,storeflow_sortkey(p.name),p.name,p.sku LIMIT ${maxRows + 1}`,
    src.category ?? null,
    src.category ?? null,
    src.inStockOnly ? 1 : 0,
    src.store ?? null,
    src.store ?? null,
  );
  const cut = items.length > maxRows;
  const shown = cut ? items.slice(0, maxRows) : items;
  const wholesale = src.priceKind === "wholesale";
  const withCategory = !src.category;
  const columns = [
    left(t(ctx, "no")),
    left(t(ctx, "sku")),
    ...(src.barcode ? [left(t(ctx, "barcode"))] : []),
    left(t(ctx, "name")),
    ...(withCategory ? [left(t(ctx, "category"))] : []),
    left(t(ctx, "unit")),
    right(t(ctx, "price")),
  ];
  const rows = shown.map((p, i): DocCell[] => {
    const price = wholesale ? p.wholesale : p.price;
    return [
      String(i + 1),
      p.sku,
      ...(src.barcode ? [p.barcode ?? ""] : []),
      p.name,
      ...(withCategory ? [p.category] : []),
      ctx.fmt.unit(p.unit),
      wholesale && !price ? "—" : ctx.fmt.moneyCell(price),
    ];
  });
  const store = src.store
    ? ctx.db.one<{ name: string }>(
        "SELECT name FROM stores WHERE id=?",
        src.store,
      )
    : undefined;
  return base(ctx, "priceList", {
    notes: cut ? rowsCutNote(ctx) : "",
    meta: [
      {
        label: t(ctx, "priceType"),
        value: t(ctx, wholesale ? "priceWholesale" : "priceRetail"),
      },
      {
        label: t(ctx, "filterCategory"),
        value: src.category ?? t(ctx, "allCategories"),
      },
      ...(src.inStockOnly
        ? [
            {
              label: t(ctx, "filterStore"),
              value: `${store?.name ?? t(ctx, "allStores")}, ${t(ctx, "onlyInStock")}`,
            },
          ]
        : []),
      { label: t(ctx, "currency"), value: ctx.fmt.currency },
    ],
    blocks: [{ type: "table", table: table(columns, rows) }],
    page: PORTRAIT,
  });
}

// ---------- ценники ----------
/** Код для ценника: розничный штрихкод (EAN/UPC), иначе Code 128, иначе QR — кириллица в Code 128 не помещается. */
export function tagCode(
  mode: "auto" | "code128" | "qr" | "none",
  barcode: string,
  sku: string,
): DocTag["code"] {
  if (mode === "none") return null;
  const value = barcode || sku;
  if (!value) return null;
  if (mode === "qr") return { format: "qr", value };
  if (mode === "auto" && encodeRetail(value)) return { format: "ean13", value };
  if (code128(value)) return { format: "code128", value };
  return { format: "qr", value };
}

export function priceTags(
  ctx: Ctx,
  src: Extract<DocSource, { kind: "priceTags" }>,
): DocModel {
  const layout = labelLayouts[src.layout];
  const tags: DocTag[] = [];
  for (const item of src.items) {
    const p = ctx.ledger.product(item.product);
    const tag: DocTag = {
      name: p.name,
      price: ctx.fmt.money(p.price),
      sku: src.showSku ? p.sku : "",
      unit: ctx.fmt.unit(p.unit),
      code: tagCode(src.code, p.barcode ?? "", p.sku),
    };
    for (let i = 0; i < item.copies; i++) {
      if (tags.length >= maxTags)
        throw new Error(`Слишком много ценников: не более ${maxTags} за раз`);
      tags.push(tag);
    }
  }
  const block: DocBlock = { type: "tags", layout: src.layout, tags };
  return base(ctx, "priceTags", {
    blocks: [block],
    disclaimer: "",
    footer: "",
    page: {
      width: layout.pageW,
      height: layout.pageH,
      landscape: layout.pageW > layout.pageH,
      margin: 0,
    },
  });
}

// ---------- стандартные отчёты и конструктор ----------
const decimals = (v: number) =>
  Number.isInteger(v)
    ? 0
    : Math.abs(v * 100 - Math.round(v * 100)) < 1e-7
      ? 2
      : 3;

/** Дата периода: «ГГГГ-ММ-ДД» из конструктора — местная календарная дата, ISO со временем — момент. */
const dayOrMoment = (s: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + "T00:00:00") : s;

function periodMeta(
  ctx: Ctx,
  from?: string,
  to?: string,
  store?: string,
): DocModel["meta"] {
  const meta: DocModel["meta"] = [
    {
      label: t(ctx, "period"),
      value:
        from || to
          ? `${from ? ctx.fmt.date(dayOrMoment(from)) : "…"} — ${ctx.fmt.date(to ? dayOrMoment(to) : ctx.now)}`
          : t(ctx, "allTime"),
    },
  ];
  if (store) {
    const row = ctx.db.one<{ name: string }>(
      "SELECT name FROM stores WHERE id=?",
      store,
    );
    meta.push({ label: t(ctx, "filterStore"), value: row?.name ?? "" });
  }
  return meta;
}

/** Стандартный отчёт «таблицей»: заголовки берутся из отчёта (они русские), числа форматируются по столбцам. */
export function reportTable(
  ctx: Ctx,
  src: Extract<DocSource, { kind: "report" }>,
): DocModel {
  const result = ctx.analytics.report(src.report, src);
  const cutRows = result.rows.length > maxRows;
  const rows = result.rows.slice(0, maxRows);
  const columnDecimals = result.headers.map((_, c) => {
    const values = rows.map((r) => r[c]);
    const numeric = values.every((v) => typeof v === "number" || v === "");
    return numeric && values.some((v) => typeof v === "number")
      ? Math.max(
          0,
          ...values.map((v) => (typeof v === "number" ? decimals(v) : 0)),
        )
      : -1;
  });
  // Столбец, где только коды единиц (pcs, kg, l), переводится на язык документа.
  const unitColumns = result.headers.map((_, c) => {
    const values = rows.map((r) => r[c]).filter((v) => v !== "");
    return (
      values.length > 0 &&
      values.every((v) => v === "pcs" || v === "kg" || v === "l")
    );
  });
  const cells = rows.map((r) =>
    r.map((v, c): DocCell => {
      const d = columnDecimals[c];
      if (unitColumns[c]) return ctx.fmt.unit(String(v));
      if (d < 0 || typeof v !== "number") return String(v ?? "");
      return {
        n: v,
        text: ctx.fmt.decimal(v, d),
        fmt: d === 0 ? "int" : d === 2 ? "money" : "qty",
      };
    }),
  );
  const columns = result.headers.map((h, c) =>
    columnDecimals[c] >= 0 ? right(h) : left(h),
  );
  return base(ctx, "report", {
    title: t(ctx, `report_${src.report}` as DocKey),
    notes: cutRows ? rowsCutNote(ctx) : "",
    meta: periodMeta(ctx, src.from, src.to, src.store),
    blocks: [{ type: "table", table: table(columns, cells) }],
    page: pageFor(columns.length),
  });
}

/** Отчёт конструктора: подписи столбцов — на языке документа. */
export function builderReport(
  ctx: Ctx,
  src: Extract<DocSource, { kind: "builder" }>,
): DocModel {
  const result = ctx.reports.run(src.definition);
  const labels = reportLabels[ctx.lang] as Record<string, string>;
  const name = (kind: string, key: string, fallback: string) =>
    labels[`${kind === "dim" ? "rbDim_" : "rbM_"}${key}`] ?? fallback;
  const dim = (key: string, v: string | number | null): string => {
    if (v === null) return "—";
    const s = String(v);
    if (key === "weekday") return ctx.fmt.weekday(Number(s));
    if (key === "hour") return `${s}:00`;
    if (key === "kind") return t(ctx, `op_${s}` as DocKey);
    if (key === "status") return t(ctx, `po_${s}` as DocKey);
    if (key === "unit") return ctx.fmt.unit(s);
    return s;
  };
  const cell = (
    c: (typeof result.columns)[number],
    v: string | number | null,
  ): DocCell => {
    if (c.kind === "dim") return dim(c.key, v);
    if (v === null) return "—";
    const n = Number(v);
    switch (c.kind) {
      case "money":
        return ctx.fmt.moneyCell(n);
      case "qty":
        return ctx.fmt.qtyCell(n);
      case "percent":
        return ctx.fmt.percentCell(n);
      default:
        return ctx.fmt.intCell(n);
    }
  };
  const columns = result.columns.map((c) => {
    const text = name(c.kind, c.key, c.label);
    return c.kind === "dim" ? left(text) : right(text);
  });
  const cutRows = result.rows.length > maxRows;
  const incomplete = cutRows || result.truncated;
  const rows = result.rows
    .slice(0, maxRows)
    .map((r) => r.map((v, i) => cell(result.columns[i], v)));
  const grouped = result.definition.groupBy.length > 0 && rows.length > 0;
  const totals: DocCell[] | undefined = grouped
    ? result.totals.map((v, i) =>
        i === 0
          ? incomplete ? labels.rbTotalAll : t(ctx, "total")
          : result.columns[i].kind === "dim"
            ? ""
            : cell(result.columns[i], v),
      )
    : undefined;
  const f = result.definition.filters;
  const meta: DocModel["meta"] = [
    {
      label: t(ctx, "kind_report"),
      value: t(ctx, `dataset_${result.definition.dataset}` as DocKey),
    },
  ];
  if (f.from || f.to) meta.push(...periodMeta(ctx, f.from, f.to));
  if (f.store) {
    const row = ctx.db.one<{ name: string }>(
      "SELECT name FROM stores WHERE id=?",
      f.store,
    );
    meta.push({ label: t(ctx, "filterStore"), value: row?.name ?? "" });
  }
  if (f.supplier) {
    const row = ctx.db.one<{ name: string }>(
      "SELECT name FROM suppliers WHERE id=?",
      f.supplier,
    );
    meta.push({ label: t(ctx, "supplier"), value: row?.name ?? "" });
  }
  if (f.category)
    meta.push({ label: t(ctx, "filterCategory"), value: f.category });
  return base(ctx, "builder", {
    title: t(ctx, "kind_report"),
    notes: incomplete ? `${labels.rbRowsSummary.replace("{shown}", String(rows.length)).replace("{total}", String(result.totalRows))} ${labels.rbTotalsHint}` : "",
    meta,
    blocks: [{ type: "table", table: table(columns, rows, totals) }],
    page: pageFor(columns.length),
  });
}

// ---------- отчёт руководству ----------
function delta(
  ctx: Ctx,
  d: { percent: number | null } | undefined,
): { delta?: string; trend?: "up" | "down" | "flat" } {
  if (!d || d.percent === null) return {};
  const trend = d.percent > 0 ? "up" : d.percent < 0 ? "down" : "flat";
  const arrow = trend === "up" ? "▲ +" : trend === "down" ? "▼ −" : "● ";
  return {
    delta: `${arrow}${ctx.fmt.decimal(Math.abs(d.percent), 1)}% ${t(ctx, "vsPrev")}`,
    trend,
  };
}

export function management(
  ctx: Ctx,
  src: Extract<DocSource, { kind: "management" }>,
): DocModel {
  const period = { store: src.store, from: src.from, to: src.to };
  const kpi = ctx.analysis.compare(period);
  const m = ctx.analytics.metrics(period);
  const cur = kpi.current;
  const dl = kpi.deltas;
  const blocks: DocBlock[] = [
    {
      type: "kpis",
      items: [
        {
          label: t(ctx, "mgmt_revenue"),
          value: ctx.fmt.money(cur.revenue),
          ...delta(ctx, dl?.revenue),
        },
        {
          label: t(ctx, "mgmt_profit"),
          value: ctx.fmt.money(cur.profit),
          ...delta(ctx, dl?.profit),
        },
        {
          label: t(ctx, "mgmt_margin"),
          value: cur.marginBp === null ? "—" : ctx.fmt.percent(cur.marginBp),
        },
        {
          label: t(ctx, "mgmt_sales"),
          value: ctx.fmt.int(cur.sales),
          ...delta(ctx, dl?.sales),
        },
        {
          label: t(ctx, "mgmt_average"),
          value: ctx.fmt.money(cur.average),
          ...delta(ctx, dl?.average),
        },
        {
          label: t(ctx, "mgmt_inventory"),
          value: ctx.fmt.money(kpi.inventoryValue),
        },
      ],
    },
  ];
  const share = (v: number, total: number) =>
    total > 0 ? ctx.fmt.percentCell(Math.round((v / total) * 10000)) : "—";
  if (m.top.length)
    blocks.push({
      type: "table",
      table: table(
        [left(t(ctx, "name")), right(t(ctx, "sold")), right(t(ctx, "revenue"))],
        m.top.map((r): DocCell[] => [
          r.name,
          ctx.fmt.qtyCell(r.qty),
          ctx.fmt.moneyCell(r.revenue),
        ]),
        undefined,
        t(ctx, "mgmt_top"),
      ),
    });
  const catTotal = m.categories.reduce((s, r) => s + Math.max(r.revenue, 0), 0);
  if (m.categories.length)
    blocks.push({
      type: "table",
      table: table(
        [left(t(ctx, "category")), right(t(ctx, "revenue")), right("%")],
        m.categories.map((r): DocCell[] => [
          r.name,
          ctx.fmt.moneyCell(r.revenue),
          share(r.revenue, catTotal),
        ]),
        undefined,
        t(ctx, "mgmt_categories"),
      ),
    });
  if (m.byStore.length)
    blocks.push({
      type: "table",
      table: table(
        [
          left(t(ctx, "store")),
          right(t(ctx, "revenue")),
          right(t(ctx, "grossProfit")),
        ],
        m.byStore.map((r): DocCell[] => [
          r.name,
          ctx.fmt.moneyCell(r.revenue),
          ctx.fmt.moneyCell(r.profit),
        ]),
        undefined,
        t(ctx, "mgmt_stores"),
      ),
    });
  const low = ctx.db.all<{
    sku: string;
    name: string;
    store: string;
    qty: number;
    minimum: number;
  }>(
    `SELECT p.sku,p.name,s.name store,COALESCE(b.qty,0) qty,p.minimum FROM products p CROSS JOIN stores s LEFT JOIN balances b ON b.product=p.id AND b.store=s.id WHERE p.active=1 AND s.active=1 AND (? IS NULL OR s.id=?) AND COALESCE(b.qty,0)<=p.minimum ORDER BY COALESCE(b.qty,0)*1.0/CASE WHEN p.minimum=0 THEN 1 ELSE p.minimum END,storeflow_sortkey(p.name),p.name,p.sku,s.name LIMIT 15`,
    src.store ?? null,
    src.store ?? null,
  );
  if (low.length)
    blocks.push({
      type: "table",
      table: table(
        [
          left(t(ctx, "sku")),
          left(t(ctx, "name")),
          left(t(ctx, "store")),
          right(t(ctx, "stockQty")),
          right(t(ctx, "minimum")),
        ],
        low.map((r): DocCell[] => [
          r.sku,
          r.name,
          r.store,
          ctx.fmt.qtyCell(r.qty),
          ctx.fmt.qtyCell(r.minimum),
        ]),
        undefined,
        t(ctx, "mgmt_low"),
      ),
    });
  return base(ctx, "management", {
    meta: periodMeta(ctx, src.from, src.to, src.store),
    blocks,
    signatures: [t(ctx, "sig_prepared")],
    page: PORTRAIT,
  });
}
