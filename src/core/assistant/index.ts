import {
  intentSchema,
  type AssistantApplyResult,
  type Intent,
  type Plan,
  type PlanCell,
  type PlanColumn,
  type PlanFact,
  type PlanStep,
  type PlanTable,
} from "../../shared/assistant.js";
import type { Service } from "../service.js";
import { intentFromModel } from "./model.js";
import { parseIntent, type ParseContext, type ParseNote } from "./parser.js";
import { asText, type AsKey, type AsLang } from "./strings.js";

// Планировщик запросов: намерение → план из шагов, которые вызывают существующие действия
// программы. Построение плана только читает данные; меняющий шаг (черновики заказов) выполняется
// отдельным действием и только с подтверждением.
import { likePattern } from "../search-fold.js";
import { selectBulkTransfer } from "../bulk-transfer.js";
import { randomUUID } from "node:crypto";
import { buildDecline, buildExplain, buildSmartMove, buildUndo } from "./smart.js";
import { parseSmartIntent } from "./smart-parse.js";
import type { SmartMoveParseResult } from "../../shared/smart-move.js";

const PREVIEW_ROWS = 200;
const MAX_ROWS = 20_000;
type Full = { columns: PlanColumn[]; rows: PlanCell[][] };
type Built = {
  params: [string, string][];
  table: Full | null;
  facts: PlanFact[];
  warnings: string[];
  steps: PlanStep[];
};
type Of<N extends Intent["name"]> = Extract<Intent, { name: N }>;

const bounds = (range: { from: string; to: string }) => ({
  from: new Date(range.from + "T00:00:00").toISOString(),
  to: new Date(range.to + "T23:59:59.999").toISOString(),
});

export class Assistant {
  constructor(private svc: Service) {}

  private lang(): AsLang {
    const v = this.svc.db.one<{ value: string }>(
      "SELECT value FROM settings WHERE key='language'",
    )?.value;
    return v === "uk" || v === "en" ? v : "ru";
  }
  /** Справочники для узнавания названий в тексте запроса. */
  private context(now: Date): ParseContext {
    const db = this.svc.db;
    return {
      now,
      stores: db.all<{ id: string; name: string }>(
        "SELECT id,name FROM stores WHERE active=1 ORDER BY name",
      ),
      suppliers: db.all<{ id: string; name: string }>(
        "SELECT id,name FROM suppliers WHERE active=1 ORDER BY name",
      ),
      categories: db
        .all<{ category: string }>(
          "SELECT DISTINCT category FROM products WHERE active=1 AND category<>'' ORDER BY category",
        )
        .map((r) => r.category),
    };
  }
  private storeName(id: string | undefined) {
    return id
      ? (this.svc.db.one<{ name: string }>(
          "SELECT name FROM stores WHERE id=?",
          id,
        )?.name ?? "")
      : "";
  }
  private supplierName(id: string | undefined) {
    return id
      ? (this.svc.db.one<{ name: string }>(
          "SELECT name FROM suppliers WHERE id=?",
          id,
        )?.name ?? "")
      : "";
  }

  /** Запрос → план. `intent` (если задан) — уже проверенное намерение от внешней модели. */
  plan(
    input: {
      query: string;
      intent?: Intent;
      note?: string;
      modelAnswer?: string;
      modelError?: string;
    },
    now = new Date(),
  ): Plan {
    const lang = this.lang();
    const t = (key: AsKey, params: Record<string, string | number> = {}) =>
      asText(lang, key, params);
    const warnings: string[] = input.note ? [input.note] : [];
    if (input.modelError)
      warnings.push(t("w_modelDown", { reason: input.modelError }));
    const ctx = this.context(now);
    let unresolvedFilter = false;
    const addNotes = (notes: ParseNote[]) => {
      for (const n of notes) warnings.push(this.note(n, t));
      unresolvedFilter ||= notes.some((n) =>
        [
          "storeUnknown",
          "supplierUnknown",
          "storeAmbiguous",
          "supplierAmbiguous",
        ].includes(n.kind),
      );
    };
    let intent: Intent | null = input.intent ?? null;
    let engine: Plan["engine"] = input.intent ? "model" : "local";
    // Ответ внешней модели проверяется той же схемой, что и локальный разбор.
    if (!intent && input.modelAnswer !== undefined) {
      const fromModel = intentFromModel(input.modelAnswer, ctx);
      if(fromModel.notes.some(n=>["storeUnknown","supplierUnknown","storeAmbiguous","supplierAmbiguous"].includes(n.kind))) addNotes(fromModel.notes);
      const checked = intentSchema.safeParse(fromModel.intent);
      if (checked.success) {
        intent = checked.data;
        engine = "model";
        if(!unresolvedFilter) addNotes(fromModel.notes);
      } else if (fromModel.notes.some((n) => n.kind === "modelBad")) {
        warnings.push(t("w_modelBad"));
      }
    }
    if (!intent && !unresolvedFilter) {
      const parsed = parseIntent(input.query, ctx);
      const checked = intentSchema.safeParse(parsed.intent);
      intent = checked.success ? checked.data : null;
      addNotes(parsed.notes);
      if (intent && input.modelAnswer !== undefined)
        warnings.push(t("w_modelFallback"));
    }
    // Неизвестный фильтр не разрешает расширять выборку или готовить запись.
    if (!intent || unresolvedFilter)
      return {
        recognized: false,
        intent: null,
        title: t("title_unknown"),
        params: [],
        steps: [],
        preview: null,
        facts: [],
        warnings: [...warnings, t("w_unknown")],
        engine,
      };
    const built = this.build(intent, lang, now, engine);
    const total = built.table?.rows.length ?? 0;
    const previewLimit=intent.name==="stockTransfer" || intent.name==="smartMove" || intent.name==="explainSmartMove" ? 500 : PREVIEW_ROWS;
    const preview: PlanTable | null = built.table
      ? {
          columns: built.table.columns,
          rows: built.table.rows.slice(0, previewLimit),
          total,
        }
      : null;
    if (preview && total > previewLimit)
      built.warnings.push(
        t("w_truncated", { shown: previewLimit, total }),
      );
    return {
      recognized: true,
      intent,
      title: t(`title_${intent.name}` as AsKey),
      params: built.params.map(([label, value]) => ({ label, value })),
      steps: built.steps,
      preview,
      facts: built.facts,
      warnings: [...warnings, ...built.warnings],
      engine,
    };
  }
  /** Фраза без модели → задание для конструктора (раздел «Умные перемещения»); неясное не угадывается. */
  parseSmartText(text: string, now = new Date()): SmartMoveParseResult {
    const lang = this.lang();
    const t = (key: AsKey, params: Record<string, string | number> = {}) =>
      asText(lang, key, params);
    const result = parseSmartIntent(text, this.context(now));
    const notes = (result?.notes ?? []).map((n) => this.note(n, t));
    if (result?.intent?.name === "smartMove")
      return { recognized: true, spec: result.intent.spec, notes };
    return {
      recognized: false,
      spec: null,
      notes: notes.length ? notes : [t("w_smartUnclear", { detail: text.slice(0, 60) })],
    };
  }
  private note(
    n: ParseNote,
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ) {
    switch (n.kind) {
      case "storeAmbiguous":
        return t("w_storeAmbiguous");
      case "supplierAmbiguous":
        return t("w_supplierAmbiguous");
      case "daysClamped":
        return t("w_daysClamped", { days: n.days });
      case "storeUnknown":
        return t("w_storeUnknown", { name: n.name });
      case "supplierUnknown":
        return t("w_supplierUnknown", { name: n.name });
      case "modelBad":
        return t("w_modelBad");
      case "smartUnclear":
        return t("w_smartUnclear", { detail: n.detail });
    }
  }

  private build(intent: Intent, lang: AsLang, now: Date, engine: Plan["engine"] = "local"): Built {
    const t = (key: AsKey, params: Record<string, string | number> = {}) =>
      asText(lang, key, params);
    switch (intent.name) {
      case "smartMove":
        return buildSmartMove(this.svc, intent, lang, engine === "model" ? "ai" : "text");
      case "explainSmartMove":
        return buildExplain(this.svc, lang);
      case "undoSmartMove":
        return buildUndo(this.svc, lang);
      case "salesDecline":
        return buildDecline(this.svc, intent, lang, now);
      case "stockTransfer": {
        const preview=selectBulkTransfer(this.svc,intent.store,intent.target,intent.selection,intent.qty);
        return {
          params:[[t("p_from"),preview.from],[t("p_to"),preview.to]],
          table:{columns:[{label:t("c_sku"),kind:"text"},{label:t("c_name"),kind:"text"},{label:t("c_sending"),kind:"qty"},{label:t("c_after"),kind:"qty"},{label:t("c_value"),kind:"money"}],rows:preview.lines.map(l=>[l.sku,l.name,l.sending,l.after,l.cost])},
          facts:[{label:t("f_lines"),value:preview.lines.length,kind:"count"}],
          warnings:[t("w_transferTransit")],
          steps:[{kind:"read",label:t("s_read")},{kind:"write",label:t("s_sendTransfer"),detail:`${preview.from} → ${preview.to}; ${preview.lines.map(l=>`${l.sku}: ${l.sending/1000}`).join("; ")}. ${t("w_transferTransit")}`,call:{action:"bulkTransferPost",input:{...preview.input,id:randomUUID(),hash:preview.hash,confirm:true}}}],
        };
      }
      case "findProduct":
        return this.findProduct(intent, t);
      case "lowStock":
        return this.lowStock(intent, t);
      case "deadStock":
        return this.deadStock(intent, t);
      case "salesReport":
        return this.salesReport(intent, lang, t);
      case "topProducts":
        return this.topProducts(intent, t);
      case "reorder":
        return this.reorder(intent, t);
      case "costIncrease":
        return this.costIncrease(intent, now, t);
      case "stockValue":
        return this.stockValue(intent, t);
      case "summary":
        return this.summary(intent, t);
      case "mergeFiles":
        return this.guide("xfer", t("s_merge", { count: intent.count ? ` (${intent.count})` : "" }), intent.count ? [[t("p_count"), String(intent.count)]] : []);
      case "comparePricelists":
        return this.guide("excel", t("s_compare"), []);
      case "transferByCategory":
        return this.guide(
          "xfer",
          intent.category
            ? t("s_transfer", { category: intent.category })
            : t("s_transferAny"),
          [[t("p_category"), intent.category ?? t("p_pickInBuilder")]],
        );
    }
  }

  // ---------- переходы в разделы ----------
  private guide(
    section: "xfer" | "excel",
    label: string,
    params: [string, string][],
  ): Built {
    return {
      params,
      table: null,
      facts: [],
      warnings: [],
      steps: [{ kind: "navigate", label, section }],
    };
  }

  // ---------- остатки ----------
  private findProduct(
    i: Of<"findProduct">,
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): Built {
    const pattern = likePattern(i.query);
    const store = i.store ?? null;
    const rows = this.svc.db.all<{
      sku: string;
      name: string;
      store: string;
      qty: number;
      price: number;
    }>(
      `SELECT p.sku,p.name,s.name store,COALESCE(b.qty,0) qty,p.price
       FROM products p CROSS JOIN stores s LEFT JOIN balances b ON b.product=p.id AND b.store=s.id
       WHERE p.active=1 AND s.active=1 AND (? IS NULL OR s.id=?)
       AND (storeflow_fold(p.name) LIKE ? ESCAPE '\\' OR storeflow_fold(p.sku) LIKE ? ESCAPE '\\' OR storeflow_fold(p.barcode) LIKE ? ESCAPE '\\')
       ORDER BY storeflow_sortkey(p.name),p.name,p.sku,storeflow_sortkey(s.name),s.name LIMIT ${MAX_ROWS}`,
      store,
      store,
      pattern,
      pattern,
      pattern,
    );
    return {
      params: [
        [t("p_search"), i.query],
        [t("p_store"), i.store ? this.storeName(i.store) : t("p_allStores")],
      ],
      table: {
        columns: [
          { label: t("c_sku"), kind: "text" },
          { label: t("c_name"), kind: "text" },
          { label: t("c_store"), kind: "text" },
          { label: t("c_qty"), kind: "qty" },
          { label: t("c_price"), kind: "money" },
        ],
        rows: rows.map((r) => [r.sku, r.name, r.store, r.qty, r.price]),
      },
      facts: [{ label: t("f_lines"), value: rows.length, kind: "count" }],
      warnings:
        rows.length === MAX_ROWS
          ? [t("w_searchLimit", { count: MAX_ROWS })]
          : [],
      steps: this.fileSteps(rows.length, i, t),
    };
  }
  private lowStock(
    i: Of<"lowStock">,
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): Built {
    const store = i.store ?? null;
    const limit = i.threshold === null ? null : i.threshold * 1000;
    const condition =
      limit === null
        ? "COALESCE(b.qty,0)<=p.minimum"
        : i.inclusive
          ? "COALESCE(b.qty,0)<=?"
          : "COALESCE(b.qty,0)<?";
    const rows = this.svc.db.all<{
      sku: string;
      name: string;
      store: string;
      qty: number;
      minimum: number;
    }>(
      `SELECT p.sku,p.name,s.name store,COALESCE(b.qty,0) qty,p.minimum minimum
       FROM products p CROSS JOIN stores s LEFT JOIN balances b ON b.product=p.id AND b.store=s.id
       WHERE p.active=1 AND s.active=1 AND (? IS NULL OR s.id=?) AND ${condition}
       ORDER BY COALESCE(b.qty,0),storeflow_sortkey(p.name),p.name,p.sku,storeflow_sortkey(s.name),s.name LIMIT ${MAX_ROWS}`,
      store,
      store,
      ...(limit === null ? [] : [limit]),
    );
    return {
      params: [
        [
          t("p_threshold"),
          i.threshold === null
            ? t("p_minimum")
            : t(i.inclusive ? "p_atMost" : "p_lessThan", { n: i.threshold }),
        ],
        [t("p_store"), i.store ? this.storeName(i.store) : t("p_allStores")],
      ],
      table: {
        columns: [
          { label: t("c_sku"), kind: "text" },
          { label: t("c_name"), kind: "text" },
          { label: t("c_store"), kind: "text" },
          { label: t("c_qty"), kind: "qty" },
          { label: t("c_minimum"), kind: "qty" },
        ],
        rows: rows.map((r) => [r.sku, r.name, r.store, r.qty, r.minimum]),
      },
      facts: [{ label: t("f_lines"), value: rows.length, kind: "count" }],
      warnings: rows.length === MAX_ROWS ? [t("w_searchLimit", { count: MAX_ROWS })] : [],
      steps: this.fileSteps(rows.length, i, t),
    };
  }
  private fileSteps(
    count: number,
    intent: Intent,
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): PlanStep[] {
    const steps: PlanStep[] = [{ kind: "read", label: t("s_read") }];
    if (count > 0)
      steps.push({
        kind: "file",
        label: t("s_exportTable"),
        call: { action: "assistantExport", input: { intent } },
      });
    return steps;
  }

  private deadStock(
    i: Of<"deadStock">,
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): Built {
    const result = this.svc.analysis.deadStock({
      store: i.store,
      days: i.days,
      limit: 5000,
    });
    return {
      params: [
        [t("p_days"), String(i.days)],
        [t("p_store"), i.store ? this.storeName(i.store) : t("p_allStores")],
      ],
      table: {
        columns: [
          { label: t("c_sku"), kind: "text" },
          { label: t("c_name"), kind: "text" },
          { label: t("c_category"), kind: "text" },
          { label: t("c_qty"), kind: "qty" },
          { label: t("c_value"), kind: "money" },
          { label: t("c_lastSale"), kind: "date" },
          { label: t("c_daysSince"), kind: "days" },
        ],
        rows: result.rows.map((r) => [
          r.sku,
          r.name,
          r.category,
          r.qty,
          r.value,
          r.lastSale,
          r.daysSinceSale,
        ]),
      },
      facts: [
        { label: t("f_lines"), value: result.rows.length, kind: "count" },
        { label: t("f_inventory"), value: result.totalValue, kind: "money" },
      ],
      warnings: [],
      steps: this.fileSteps(result.rows.length, i, t),
    };
  }

  // ---------- продажи ----------
  private kpiFacts(
    range: { from: string; to: string } | undefined,
    store: string | undefined,
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): PlanFact[] {
    const k = this.svc.analysis.compare({
      store,
      ...(range ? bounds(range) : {}),
    }).current;
    return [
      { label: t("f_revenue"), value: k.revenue, kind: "money" },
      { label: t("f_profit"), value: k.profit, kind: "money" },
      ...(k.marginBp === null
        ? []
        : [{ label: t("f_margin"), value: k.marginBp, kind: "percent" as const }]),
      { label: t("f_sales"), value: k.sales, kind: "count" },
      { label: t("f_average"), value: k.average, kind: "money" },
    ];
  }
  private topRows(
    metric: "revenue" | "profit" | "qty",
    range: { from: string; to: string },
    store: string | undefined,
    limit: number,
  ) {
    return this.svc.analysis
      .abcXyz({
        metric,
        aShare: 80,
        bShare: 95,
        bucket: "month",
        xCv: 10,
        yCv: 25,
        limit: 5000,
        store,
        ...bounds(range),
      })
      .rows.slice(0, limit);
  }
  private topColumns(
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): PlanColumn[] {
    return [
      { label: t("c_sku"), kind: "text" },
      { label: t("c_name"), kind: "text" },
      { label: t("c_category"), kind: "text" },
      { label: t("c_sold"), kind: "qty" },
      { label: t("c_revenue"), kind: "money" },
      { label: t("c_profit"), kind: "money" },
    ];
  }
  private salesReport(
    i: Of<"salesReport">,
    lang: AsLang,
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): Built {
    const rows = this.topRows("revenue", i.range, i.store, 10);
    const { from, to } = bounds(i.range);
    const period = { store: i.store, from, to };
    return {
      params: [
        [t("p_period"), `${i.range.from} — ${i.range.to}`],
        [t("p_store"), i.store ? this.storeName(i.store) : t("p_allStores")],
      ],
      table: {
        columns: this.topColumns(t),
        rows: rows.map((r) => [r.sku, r.name, r.category, r.qty, r.revenue, r.profit]),
      },
      facts: this.kpiFacts(i.range, i.store, t),
      warnings: [],
      steps: [
        { kind: "read", label: t("s_read") },
        {
          kind: "file",
          label: t("s_exportReport"),
          call: { action: "export", input: { report: "sales", ...period } },
        },
        {
          kind: "file",
          label: t("s_exportPdf"),
          call: {
            action: "docPdf",
            input: {
              source: { kind: "report", report: "sales", ...period },
              lang,
            },
          },
        },
      ],
    };
  }
  private topProducts(
    i: Of<"topProducts">,
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): Built {
    const rows = this.topRows(i.metric, i.range, i.store, i.limit);
    return {
      params: [
        [t("p_limit"), String(i.limit)],
        [t("p_metric"), t(`m_${i.metric}` as AsKey)],
        [t("p_period"), `${i.range.from} — ${i.range.to}`],
        [t("p_store"), i.store ? this.storeName(i.store) : t("p_allStores")],
      ],
      table: {
        columns: this.topColumns(t),
        rows: rows.map((r) => [r.sku, r.name, r.category, r.qty, r.revenue, r.profit]),
      },
      facts: [],
      warnings: [],
      steps: this.fileSteps(rows.length, i, t),
    };
  }
  private summary(
    i: Of<"summary">,
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): Built {
    const k = this.svc.analysis.compare({
      store: i.store,
      ...(i.range ? bounds(i.range) : {}),
    });
    return {
      params: [
        [
          t("p_period"),
          i.range ? `${i.range.from} — ${i.range.to}` : "—",
        ],
        [t("p_store"), i.store ? this.storeName(i.store) : t("p_allStores")],
      ],
      table: null,
      facts: [
        ...this.kpiFacts(i.range, i.store, t),
        { label: t("f_inventory"), value: k.inventoryValue, kind: "money" },
      ],
      warnings: [],
      steps: [{ kind: "read", label: t("s_read") }],
    };
  }
  private stockValue(
    i: Of<"stockValue">,
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): Built {
    const store = i.store ?? null;
    const rows = this.svc.db.all<{ category: string; qty: number; value: number }>(
      `SELECT COALESCE(p.category,'') category,SUM(b.qty) qty,SUM(b.value) value
       FROM balances b JOIN products p ON p.id=b.product
       WHERE b.qty<>0 AND (? IS NULL OR b.store=?)
       GROUP BY COALESCE(p.category,'') ORDER BY SUM(b.value) DESC,category`,
      store,
      store,
    );
    const total = rows.reduce((s, r) => s + r.value, 0);
    const positions = this.svc.db.one<{ n: number }>(
      "SELECT COUNT(DISTINCT product) n FROM balances WHERE qty>0 AND (? IS NULL OR store=?)",
      store,
      store,
    )!.n;
    return {
      params: [
        [t("p_store"), i.store ? this.storeName(i.store) : t("p_allStores")],
      ],
      table: {
        columns: [
          { label: t("c_category"), kind: "text" },
          { label: t("c_qty"), kind: "qty" },
          { label: t("c_value"), kind: "money" },
        ],
        rows: rows.map((r) => [r.category, r.qty, r.value]),
      },
      facts: [
        { label: t("f_inventory"), value: total, kind: "money" },
        { label: t("f_positions"), value: positions, kind: "count" },
      ],
      warnings: [],
      steps: [
        { kind: "read", label: t("s_read") },
        {
          kind: "file",
          label: t("s_exportReport"),
          call: {
            action: "export",
            input: { report: "stock", ...(i.store ? { store: i.store } : {}) },
          },
        },
      ],
    };
  }

  // ---------- закупки ----------
  /** Точка для расчёта: названная, иначе первая действующая (с замечанием, если их несколько). */
  private pickStore(
    named: string | undefined,
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): { id: string | null; warnings: string[] } {
    if (named) return { id: named, warnings: [] };
    const stores = this.svc.db.all<{ id: string; name: string }>(
      "SELECT id,name FROM stores WHERE active=1 ORDER BY rowid",
    );
    if (!stores.length) return { id: null, warnings: [t("w_noStore")] };
    return {
      id: stores[0].id,
      warnings:
        stores.length > 1
          ? [t("w_storeAssumed", { name: stores[0].name })]
          : [],
    };
  }
  private reorderPlan(i: Of<"reorder">, store: string) {
    const plan = this.svc.purchasing.plan({
      store,
      windowDays: 30,
      coverDays: i.coverDays,
      defaultLeadDays: 7,
      supplierChoice: "primary",
    });
    const groups = i.supplier
      ? plan.groups.filter((g) => g.supplier === i.supplier)
      : plan.groups;
    return { plan, groups };
  }
  private reorder(
    i: Of<"reorder">,
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): Built {
    const { id, warnings } = this.pickStore(i.store, t);
    const params: [string, string][] = [
      [t("p_cover"), t("p_coverDays", { n: i.coverDays })],
      [
        t("p_supplier"),
        i.supplier ? this.supplierName(i.supplier) : t("p_allSuppliers"),
      ],
    ];
    if (!id)
      return { params, table: null, facts: [], warnings, steps: [] };
    params.unshift([t("p_store"), this.storeName(id)]);
    const { plan, groups } = this.reorderPlan(i, id);
    const lines = groups.flatMap((g) =>
      g.lines.filter((l) => l.qty > 0).map((l) => ({ g, l })),
    );
    const total = groups.reduce((s, g) => s + g.total, 0);
    const out = [...warnings];
    if (plan.unassigned.length)
      out.push(t("w_unassigned", { count: plan.unassigned.length }));
    const below = groups.filter((g) => g.belowMinOrder).length;
    if (below) out.push(t("w_belowMin", { count: below }));
    if (!lines.length)
      out.push(t(i.supplier ? "w_noSupplierMatch" : "w_noLines"));
    const steps: PlanStep[] = [{ kind: "read", label: t("s_read") }];
    const drafts = groups.filter((g) => g.lines.some((l) => l.qty > 0)).length;
    if (drafts > 0)
      steps.push({
        kind: "write",
        label: t("s_createDrafts"),
        detail: t("s_createDraftsDetail", { count: drafts }),
        call: {
          action: "assistantApply",
          input: { intent: { ...i, store: id }, confirm: true },
        },
      });
    if (lines.length)
      steps.push({
        kind: "file",
        label: t("s_exportTable"),
        call: {
          action: "assistantExport",
          input: { intent: { ...i, store: id } },
        },
      });
    return {
      params,
      table: this.reorderTable(lines, t),
      facts: [
        { label: t("f_lines"), value: lines.length, kind: "count" },
        { label: t("f_total"), value: total, kind: "money" },
      ],
      warnings: out,
      steps,
    };
  }
  private reorderTable(
    lines: { g: { supplierName: string }; l: { sku: string; name: string; onHand: number; qty: number; price: number; amount: number } }[],
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): Full {
    return {
      columns: [
        { label: t("c_supplier"), kind: "text" },
        { label: t("c_sku"), kind: "text" },
        { label: t("c_name"), kind: "text" },
        { label: t("c_onHand"), kind: "qty" },
        { label: t("c_toOrder"), kind: "qty" },
        { label: t("c_price"), kind: "money" },
        { label: t("c_amount"), kind: "money" },
      ],
      rows: lines.map(({ g, l }) => [
        g.supplierName,
        l.sku,
        l.name,
        l.onHand,
        l.qty,
        l.price,
        l.amount,
      ]),
    };
  }

  // ---------- рост закупочной цены ----------
  private costIncrease(
    i: Of<"costIncrease">,
    now: Date,
    t: (key: AsKey, params?: Record<string, string | number>) => string,
  ): Built {
    const since = new Date(now.getTime() - i.days * 86_400_000).toISOString();
    const supplier = i.supplier ?? null;
    const rows = this.svc.db.all<{
      sku: string;
      name: string;
      kind: string;
      supplierName: string | null;
      oldValue: number;
      newValue: number;
      created: string;
      source: string;
    }>(
      `SELECT p.sku,p.name,h.kind,s.name supplierName,h.oldValue,h.newValue,h.created,h.source
       FROM price_history h JOIN products p ON p.id=h.product LEFT JOIN suppliers s ON s.id=h.ref AND h.kind='supplier'
       WHERE h.kind IN ('cost','supplier') AND h.newValue>h.oldValue AND h.created>=?
         AND (? IS NULL OR (h.kind='supplier' AND h.ref=?))
       ORDER BY CASE WHEN h.oldValue>0 THEN (h.newValue-h.oldValue)*10000/h.oldValue ELSE 999999999 END DESC,h.id DESC
       LIMIT ${MAX_ROWS}`,
      since,
      supplier,
      supplier,
    );
    return {
      params: [
        [t("p_period"), t("p_coverDays", { n: i.days })],
        [
          t("p_supplier"),
          i.supplier ? this.supplierName(i.supplier) : t("p_allSuppliers"),
        ],
      ],
      table: {
        columns: [
          { label: t("c_sku"), kind: "text" },
          { label: t("c_name"), kind: "text" },
          { label: t("c_what"), kind: "text" },
          { label: t("c_old"), kind: "money" },
          { label: t("c_new"), kind: "money" },
          { label: t("c_change"), kind: "percent" },
          { label: t("c_date"), kind: "date" },
          { label: t("c_source"), kind: "text" },
        ],
        rows: rows.map((r) => [
          r.sku,
          r.name,
          r.kind === "supplier"
            ? t("k_supplier", { name: r.supplierName ?? "" })
            : t("k_cost"),
          r.oldValue,
          r.newValue,
          r.oldValue > 0
            ? Math.round(((r.newValue - r.oldValue) * 10000) / r.oldValue)
            : null,
          r.created,
          r.source,
        ]),
      },
      facts: [{ label: t("f_lines"), value: rows.length, kind: "count" }],
      warnings: rows.length === MAX_ROWS ? [t("w_searchLimit", { count: MAX_ROWS })] : [],
      steps: this.fileSteps(rows.length, i, t),
    };
  }

  // ---------- файл и применение ----------
  /** Таблица результата для файла Excel: числа остаются числами (деньги в валюте, количества в единицах). */
  exportTable(
    intent: Intent,
    now = new Date(),
  ): { headers: string[]; rows: (string | number)[][] } {
    const built = this.build(intent, this.lang(), now);
    if (!built.table) throw new Error("У этого плана нет таблицы для файла");
    const { columns, rows } = built.table;
    return {
      headers: columns.map((c) => c.label),
      rows: rows.map((row) =>
        row.map((v, i) => {
          if (v === null) return "";
          if (typeof v === "string") return v;
          switch (columns[i].kind) {
            case "money":
            case "percent":
              return v / 100;
            case "qty":
              return v / 1000;
            default:
              return v;
          }
        }),
      ),
    };
  }
  /** Единственный меняющий шаг помощника: черновики заказов по расчёту (как в сценариях). */
  apply(intent: Intent): AssistantApplyResult {
    if (intent.name !== "reorder")
      throw new Error("Для этого плана нечего применять");
    const lang = this.lang();
    const t = (key: AsKey, params: Record<string, string | number> = {}) =>
      asText(lang, key, params);
    const { id } = this.pickStore(intent.store, t);
    if (!id) throw new Error(t("w_noStore"));
    const { plan } = this.reorderPlan(intent, id);
    return this.svc.purchasing.createDrafts(
      plan,
      lang === "en"
        ? "Created by the assistant"
        : lang === "uk"
          ? "Створено помічником"
          : "Создано помощником",
      intent.supplier,
    );
  }
}
