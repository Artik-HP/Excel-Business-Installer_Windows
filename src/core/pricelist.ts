import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { actions } from "../shared/contracts.js";
import type { ExcelSheet } from "../shared/contracts.js";
import {
  priceCurrencies,
  type ExchangeRateRow,
  type MarkupRuleRow,
  type PriceCurrency,
  type PricelistCandidate,
  type PricelistMapping,
  type PricelistOptions,
  type PricelistPage,
  type PricelistProfile,
  type PricelistRollbackResult,
  type PricelistRow,
  type PricelistRun,
  type PricelistRunSummary,
  type PricelistSummary,
  type PricelistTab,
} from "../shared/pricelist.js";
import type { Ledger } from "./ledger.js";
import { Matcher, type CatalogItem } from "./table/matching.js";
import { fold, nameKey, normalizeKey } from "./table/similarity.js";
import { applyMarkup, resolveMarkup, type MarkupRule } from "./markup.js";
import { mulDiv, scaled } from "./numbers.js";
import { localDay } from "./local-day.js";

// Импорт прайс-листов поставщиков. Файл разбирается в сеанс (анализ), пользователь проверяет
// сопоставление и изменения, затем применяет. Нечёткое совпадение никогда не применяется само:
// строка попадает в «Нужна проверка», пока человек не подтвердит товар. Применение — одна
// транзакция с записью в историю цен (источник pricelist:<id>) и журнал для отката.

type Item = PricelistRow & {
  /** Код поставщика как в файле (для сохранения у товара). */
  supplierCode: string;
  moq: number | null;
  pack: number | null;
};
type Session = {
  id: string;
  supplier: { id: string; name: string; currency: string };
  file: string;
  currency: string;
  rate: number;
  rateDate: string;
  rateSource: PricelistSummary["rateSource"];
  options: PricelistOptions;
  mapping: PricelistMapping;
  items: Item[];
  missing: Item[];
  stamp: string;
};
type Change = {
  product: string;
  field: "supplier" | "cost" | "price" | "created";
  /** null — записи не было (поставщик/товар создан этим импортом). */
  old: number | null;
  next: number;
};
type ProductRow = {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  category: string | null;
  price: number;
  cost: number;
  supplier: string | null;
  active: number;
};

const MICRO = 10_000_000_000; // price ×1e6 · rate ×1e6 → копейки (×100)
const MAX_SESSIONS = 4;
const currencyWords: Record<string, PriceCurrency> = {
  uah: "UAH",
  грн: "UAH",
  "грн.": "UAH",
  "₴": "UAH",
  usd: "USD",
  $: "USD",
  eur: "EUR",
  "€": "EUR",
  rub: "RUB",
  "₽": "RUB",
  руб: "RUB",
  "руб.": "RUB",
};

/** Ключ псевдонима: код поставщика или название без порядка слов. */
export function aliasKey(code: string, name: string): string {
  if (code.trim()) return "code:" + normalizeKey(code);
  const tokens = nameKey(name).tokens;
  return tokens.length ? "name:" + [...tokens].sort().join(" ") : "";
}

/** Цена из текста файла в ×1e6 (допускаются символы валюты и «12,5 грн»). */
export function parsePrice6(raw: string): number {
  if (/^\s*-/.test(raw)) throw new Error("Отрицательная цена");
  // Цена — одно число (пробелы между разрядами допускаются). «100-120», «12 шт 45,00» и «45,00 за 12 шт» нельзя
  // свести к одной цене: раньше цифры склеивались («100-120» → 100120) и цена молча искажалась.
  const numbers = raw.match(/\d(?:[\d.,\s\u00a0\u202f]*\d)?/g) ?? [];
  if (numbers.length > 1)
    throw new Error("В ячейке несколько чисел, цена неоднозначна: " + raw.trim().slice(0, 60));
  const cleaned = raw.replace(/[^\d.,\s\u00a0\u202f]/g, "").trim();
  if (!cleaned) throw new Error("Нет цены");
  const value = scaled(cleaned, 6);
  if (value === 0) throw new Error("Нулевая цена");
  return value;
}

type Decision = Item["decision"];
const TAB_FILTER: Record<PricelistTab, (r: Item) => boolean> = {
  changes: (r) => r.status === "exact" && !r.flags.includes("unchanged"),
  unchanged: (r) => r.status === "exact" && r.flags.includes("unchanged"),
  review: (r) =>
    r.status === "suggested" ||
    r.status === "review" ||
    r.status === "ambiguous",
  new: (r) => r.status === "new",
  errors: (r) => r.status === "error" || r.status === "duplicate",
  missing: (r) => r.status === "missing",
};

export class Pricelists {
  private sessions = new Map<string, Session>();
  constructor(public ledger: Ledger) {}
  get db() {
    return this.ledger.db;
  }

  // ---------- курсы валют ----------
  private base(): PriceCurrency {
    const v = this.db.one<{ value: string }>(
      "SELECT value FROM settings WHERE key='currency'",
    )?.value;
    return (priceCurrencies as readonly string[]).includes(v ?? "")
      ? (v as PriceCurrency)
      : "UAH";
  }
  rates(): ExchangeRateRow[] {
    return this.db.all<ExchangeRateRow>(
      "SELECT currency,day,rate,note FROM exchange_rates ORDER BY day DESC,currency",
    );
  }
  saveRate(input: z.output<typeof actions.rateSave>): ExchangeRateRow[] {
    if (input.currency === this.base())
      throw new Error("Курс базовой валюты равен 1 и не задаётся");
    this.db.run(
      "INSERT INTO exchange_rates(currency,day,rate,note) VALUES(?,?,?,?) ON CONFLICT(currency,day) DO UPDATE SET rate=excluded.rate,note=excluded.note",
      input.currency,
      input.day,
      input.rate,
      input.note,
    );
    this.ledger.audit("rate.save", `${input.currency}@${input.day}`, {
      rate: input.rate,
    });
    return this.rates();
  }
  deleteRate(currency: string, day: string): ExchangeRateRow[] {
    this.db.run(
      "DELETE FROM exchange_rates WHERE currency=? AND day=?",
      currency,
      day,
    );
    this.ledger.audit("rate.delete", `${currency}@${day}`, {});
    return this.rates();
  }
  /** Курс на дату: последний на эту дату или раньше. */
  rateFor(currency: string, day: string, manual?: number) {
    if (currency === this.base())
      return { rate: 1_000_000, source: "base" as const };
    if (manual) return { rate: manual, source: "manual" as const };
    const r = this.db.one<{ rate: number }>(
      "SELECT rate FROM exchange_rates WHERE currency=? AND day<=? ORDER BY day DESC LIMIT 1",
      currency,
      day,
    );
    if (!r)
      throw new Error(
        `Нет курса ${currency} на ${day} или раньше: добавьте его во вкладке «Курсы валют»`,
      );
    return { rate: r.rate, source: "table" as const };
  }

  // ---------- наценки ----------
  markups(): MarkupRuleRow[] {
    return this.db
      .all<Omit<MarkupRuleRow, "targetName">>(
        "SELECT id,scope,target,percent,rounding,note FROM markup_rules ORDER BY CASE scope WHEN 'all' THEN 0 WHEN 'supplier' THEN 1 WHEN 'category' THEN 2 ELSE 3 END,target",
      )
      .map((r) => ({
        ...r,
        targetName:
          r.scope === "supplier"
            ? (this.db.one<{ name: string }>(
                "SELECT name FROM suppliers WHERE id=?",
                r.target,
              )?.name ?? r.target)
            : r.scope === "product"
              ? (this.db.one<{ name: string }>(
                  "SELECT name FROM products WHERE id=?",
                  r.target,
                )?.name ?? r.target)
              : r.target,
      }));
  }
  saveMarkup(input: z.output<typeof actions.markupSave>): MarkupRuleRow[] {
    const target = input.scope === "all" ? "" : input.target.trim();
    if (input.scope !== "all" && !target)
      throw new Error("Укажите, к чему относится наценка");
    if (
      input.scope === "supplier" &&
      !this.db.one("SELECT id FROM suppliers WHERE id=?", target)
    )
      throw new Error("Поставщик не найден");
    if (
      input.scope === "product" &&
      !this.db.one("SELECT id FROM products WHERE id=?", target)
    )
      throw new Error("Товар не найден");
    const existing = this.db.one<{ id: string }>(
      "SELECT id FROM markup_rules WHERE scope=? AND target=?",
      input.scope,
      target,
    );
    const id = input.id ?? existing?.id ?? randomUUID();
    this.db.transaction(() => {
      // Одно правило на пару «область + цель»: повторное сохранение заменяет прежнее.
      if (existing && existing.id !== id)
        this.db.run("DELETE FROM markup_rules WHERE id=?", existing.id);
      this.db.run(
        "INSERT INTO markup_rules(id,scope,target,percent,rounding,note,created) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET scope=excluded.scope,target=excluded.target,percent=excluded.percent,rounding=excluded.rounding,note=excluded.note",
        id,
        input.scope,
        target,
        input.percent,
        input.rounding,
        input.note,
        new Date().toISOString(),
      );
      this.ledger.audit("markup.save", id, input);
    });
    return this.markups();
  }
  deleteMarkup(id: string): MarkupRuleRow[] {
    this.db.run("DELETE FROM markup_rules WHERE id=?", id);
    this.ledger.audit("markup.delete", id, {});
    return this.markups();
  }
  private rules(): MarkupRule[] {
    return this.db.all<MarkupRule>(
      "SELECT scope,target,percent,rounding FROM markup_rules",
    );
  }

  // ---------- профиль ----------
  profile(supplier: string): PricelistProfile {
    const row = this.db.one<{
      mapping: string;
      options: string;
      updated: string;
    }>(
      "SELECT mapping,options,updated FROM pricelist_profiles WHERE supplier=?",
      supplier,
    );
    if (!row) return null;
    const mapping = actions.pricelistAnalyze.shape.mapping.safeParse(
      JSON.parse(row.mapping),
    );
    const options = actions.pricelistAnalyze.shape.options.safeParse(
      JSON.parse(row.options),
    );
    return mapping.success && options.success
      ? { mapping: mapping.data, options: options.data, updated: row.updated }
      : null;
  }

  // ---------- анализ ----------
  private stamp(): string {
    const p = this.db.one<{ n: number; m: string }>(
      "SELECT COUNT(*) n,COALESCE(MAX(updated),'') m FROM products",
    )!;
    const s = this.db.one<{ n: number; m: string }>(
      "SELECT COUNT(*) n,COALESCE(MAX(updated),'') m FROM product_suppliers",
    )!;
    const a = this.db.one<{ n: number }>(
      "SELECT COUNT(*) n FROM product_aliases",
    )!.n;
    return `${p.n}|${p.m}|${s.n}|${s.m}|${a}`;
  }
  private session(id: string): Session {
    const s = this.sessions.get(id);
    if (!s)
      throw new Error(
        "Анализ закрыт или устарел: загрузите прайс и проанализируйте снова",
      );
    return s;
  }
  close(id: string) {
    this.sessions.delete(id);
    return null;
  }

  analyze(
    input: z.output<typeof actions.pricelistAnalyze>,
    sheet: ExcelSheet,
    file: string,
  ): PricelistPage {
    const supplier = this.db.one<{
      id: string;
      name: string;
      currency: string;
    }>("SELECT id,name,currency FROM suppliers WHERE id=?", input.supplier);
    if (!supplier) throw new Error("Поставщик не найден");
    const column = (name: string, required: boolean) => {
      if (!name) {
        if (required) throw new Error("Укажите столбец цены");
        return -1;
      }
      const i = sheet.headers.indexOf(name);
      if (i < 0) throw new Error("Столбец не найден: " + name);
      return i;
    };
    const m = input.mapping;
    const col = {
      price: column(m.price, true),
      code: column(m.code, false),
      barcode: column(m.barcode, false),
      name: column(m.name, false),
      currency: column(m.currency, false),
      moq: column(m.moq, false),
      pack: column(m.pack, false),
    };
    if (col.code < 0 && col.barcode < 0 && col.name < 0)
      throw new Error(
        "Укажите хотя бы один из столбцов: код, штрихкод, название",
      );
    const o = input.options;
    const base = this.base();
    const rateDate = o.rateDate ?? localDay();
    const fallbackCurrency = o.currency || supplier.currency || base;
    // Курс вручную относится к одной валюте: к валюте прайса, а если строк в ней нет — к единственной иностранной
    // валюте строк. Остальные валюты берут курс из таблицы: цена в евро не считается по курсу доллара.
    const manualCurrency = (() => {
      if (!o.rate) return "";
      const used = new Set<string>();
      for (const row of sheet.rows) {
        if (!(row[col.price] ?? "").trim()) continue;
        const text = col.currency >= 0 ? (row[col.currency] ?? "").trim() : "";
        const c = text ? currencyWords[fold(text)] : fallbackCurrency;
        if (c && c !== base) used.add(c);
      }
      if (used.has(fallbackCurrency)) return fallbackCurrency;
      return used.size === 1 ? [...used][0] : "";
    })();
    // Курс для каждой валюты считается один раз; ошибка (нет курса) помечает только её строки.
    const rateCache = new Map<
      string,
      { rate: number; source: "base" | "table" | "manual" } | Error
    >();
    const rateOf = (currency: string) => {
      let r = rateCache.get(currency);
      if (!r) {
        try {
          r = this.rateFor(
            currency,
            rateDate,
            currency === manualCurrency ? o.rate : undefined,
          );
        } catch (e) {
          r = e instanceof Error ? e : new Error(String(e));
        }
        rateCache.set(currency, r);
      }
      return r;
    };
    // Каталог, коды и псевдонимы этого поставщика.
    const products = this.db.all<ProductRow>(
      "SELECT id,sku,barcode,name,category,price,cost,supplier,active FROM products",
    );
    const byId = new Map(products.map((p) => [p.id, p]));
    const offers = new Map(
      this.db
        .all<{
          product: string;
          code: string;
          price: number;
        }>(
          "SELECT product,code,price FROM product_suppliers WHERE supplier=?",
          supplier.id,
        )
        .map((r) => [r.product, r] as const),
    );
    const codeMap = new Map<string, string[]>();
    const addCode = (key: string, product: string) => {
      if (!key) return;
      const list = codeMap.get(key) ?? [];
      if (!list.includes(product)) list.push(product);
      codeMap.set(key, list);
    };
    for (const [product, r] of offers)
      if (r.code) addCode("code:" + normalizeKey(r.code), product);
    for (const r of this.db.all<{ alias: string; product: string }>(
      "SELECT alias,product FROM product_aliases WHERE supplier=?",
      supplier.id,
    ))
      addCode(r.alias, r.product);
    const matcher = new Matcher(
      products.map((p): CatalogItem => ({
        id: p.id,
        sku: p.sku,
        barcode: p.barcode ?? undefined,
        name: p.name,
      })),
    );
    const rules = o.recalcRetail ? this.rules() : [];
    const candidate = (c: {
      id: string;
      score: number;
      method: string;
      reasons: string[];
      conflicts: string[];
    }): PricelistCandidate | null => {
      const p = byId.get(c.id);
      return p
        ? {
            id: p.id,
            sku: p.sku,
            name: p.name,
            score: c.score,
            method: c.method,
            reasons: c.reasons,
            conflicts: c.conflicts,
          }
        : null;
    };

    const items: Item[] = [];
    const seen = new Set<string>();
    sheet.rows.forEach((row, i) => {
      const rowNo = sheet.rowNumbers?.[i] ?? i + (sheet.headerRow ?? 1) + 1;
      const cell = (c: number) => (c >= 0 ? (row[c] ?? "").trim() : "");
      const code = cell(col.code);
      const barcode = cell(col.barcode);
      const name = cell(col.name);
      const rawPrice = cell(col.price);
      const rowCurrencyText = cell(col.currency);
      if (!code && !barcode && !name && !rawPrice) return; // пустая строка
      const item: Item = {
        row: rowNo,
        code,
        barcode,
        name,
        rawPrice,
        currency: fallbackCurrency,
        price: null,
        status: "error",
        method: null,
        product: null,
        candidates: [],
        oldPrice: null,
        changePercent: null,
        flags: [],
        retail: null,
        decision: "skip",
        message: "",
        supplierCode: code,
        moq: null,
        pack: null,
      };
      items.push(item);
      try {
        if (rowCurrencyText) {
          const c = currencyWords[fold(rowCurrencyText)];
          if (!c) throw new Error("Неизвестная валюта: " + rowCurrencyText);
          item.currency = c;
        }
        if (!code && !barcode && !name)
          throw new Error("Нет ни кода, ни штрихкода, ни названия");
        const price6 = parsePrice6(rawPrice);
        const r = rateOf(item.currency);
        if (r instanceof Error) throw r;
        item.price = mulDiv(price6, r.rate, MICRO);
        if (item.price === 0)
          throw new Error("Цена после пересчёта равна нулю");
        for (const [field, c] of [
          ["moq", col.moq],
          ["pack", col.pack],
        ] as const) {
          const text = cell(c);
          if (text) {
            try {
              item[field] = scaled(text, 3);
            } catch {
              item[field] = null;
            }
          }
        }
      } catch (e) {
        item.message = e instanceof Error ? e.message : "Ошибка строки";
        return; // status остаётся «error»
      }
      const dupKey = code
        ? "code:" + normalizeKey(code)
        : barcode
          ? "bc:" + barcode
          : "nm:" + fold(name);
      if (seen.has(dupKey)) {
        item.status = "duplicate";
        item.message = "Повтор строки в файле: используется первая";
        return;
      }
      seen.add(dupKey);
      // 1. код или псевдоним этого поставщика — самый надёжный признак
      const keys = [
        code ? "code:" + normalizeKey(code) : "",
        aliasKey("", name),
      ].filter(Boolean);
      let hits: string[] = [];
      for (const k of keys) {
        const list = codeMap.get(k);
        if (list?.length) {
          hits = list;
          break;
        }
      }
      if (hits.length === 1) {
        const p = byId.get(hits[0])!;
        item.status = "exact";
        item.method = "supplierCode";
        item.product = { id: p.id, sku: p.sku, name: p.name };
        item.message = "Код или псевдоним поставщика известен";
      } else if (hits.length > 1) {
        item.status = "ambiguous";
        item.candidates = hits
          .map((id) =>
            candidate({
              id,
              score: 1,
              method: "alias",
              reasons: ["Код поставщика"],
              conflicts: ["Один код у нескольких товаров"],
            }),
          )
          .filter((c): c is PricelistCandidate => c !== null);
        item.message = "Код поставщика указывает на несколько товаров";
      } else {
        // 2. штрихкод → артикул каталога → похожее название
        const result = matcher.match({ barcode, sku: code, name });
        item.candidates = result.candidates
          .map(candidate)
          .filter((c): c is PricelistCandidate => c !== null);
        if (result.status === "exact" && result.best) {
          const p = byId.get(result.best.id)!;
          item.status = "exact";
          item.method = result.best.method;
          item.product = { id: p.id, sku: p.sku, name: p.name };
          item.message = result.best.reasons[0] ?? "";
        } else if (result.status === "suggested" && result.best) {
          const p = byId.get(result.best.id)!;
          item.status = "suggested";
          item.method = "name";
          item.product = { id: p.id, sku: p.sku, name: p.name };
          item.message = "Похожий товар: подтвердите вручную";
        } else if (result.status === "review") {
          item.status = "review";
          item.message = "Есть похожие товары: выберите нужный";
        } else if (result.status === "ambiguous") {
          item.status = "ambiguous";
          item.message = "Подходит несколько товаров: выберите нужный";
        } else {
          item.status = "new";
          item.message = item.candidates.length
            ? "В каталоге нет; ниже — похожие, но не совпавшие товары"
            : "Нет в каталоге";
        }
      }
    });
    const session: Session = {
      id: randomUUID(),
      supplier,
      file,
      currency: fallbackCurrency,
      rate: 1_000_000,
      rateDate,
      rateSource: "base",
      options: o,
      mapping: m,
      items,
      missing: [],
      stamp: this.stamp(),
    };
    // сводка по курсам
    const sources = new Set<string>();
    for (const [, r] of rateCache)
      if (!(r instanceof Error)) sources.add(r.source);
    // Введённый курс показывается с той валютой, к которой он применён.
    if (manualCurrency && !rateCache.has(fallbackCurrency)) session.currency = manualCurrency;
    const main = rateOf(session.currency);
    if (!(main instanceof Error)) {
      session.rate = main.rate;
      session.rateSource = main.source;
    }
    if (sources.size > 1) session.rateSource = "mixed";
    for (const item of items) this.refresh(session, item, byId, offers, rules);
    // товары поставщика, которых нет в файле
    const present = new Set(
      items.filter((r) => r.product).map((r) => r.product!.id),
    );
    for (const p of products) {
      const linked = offers.has(p.id) || p.supplier === supplier.id;
      if (!linked || !p.active || present.has(p.id)) continue;
      const offer = offers.get(p.id);
      session.missing.push({
        row: 0,
        code: offer?.code ?? "",
        barcode: p.barcode ?? "",
        name: p.name,
        rawPrice: "",
        currency: "",
        price: null,
        status: "missing",
        method: null,
        product: { id: p.id, sku: p.sku, name: p.name },
        candidates: [],
        oldPrice: offer?.price || null,
        changePercent: null,
        flags: [],
        retail: null,
        decision: "skip",
        message: "",
        supplierCode: offer?.code ?? "",
        moq: null,
        pack: null,
      });
    }
    this.sessions.set(session.id, session);
    while (this.sessions.size > MAX_SESSIONS)
      this.sessions.delete(this.sessions.keys().next().value as string);
    return this.page(session.id, "changes", "", 0, 100);
  }

  /** Пересчёт производных полей строки после выбора товара: прежняя цена, изменение, флаги, решение. */
  private refresh(
    s: Session,
    item: Item,
    byId: Map<string, ProductRow>,
    offers: Map<string, { product: string; code: string; price: number }>,
    rules: MarkupRule[],
  ) {
    item.flags = [];
    item.oldPrice = null;
    item.changePercent = null;
    item.retail = null;
    if (!item.product || item.price === null) {
      item.decision =
        item.status === "new" && s.options.createNew && this.creatable(item)
          ? "create"
          : "skip";
      return;
    }
    const p = byId.get(item.product.id)!;
    const offer = offers.get(p.id);
    item.oldPrice = offer?.price ? offer.price : null;
    if (!p.active) item.flags.push("archived");
    if (item.oldPrice === null) item.flags.push("first");
    else {
      const diff = item.price - item.oldPrice;
      item.changePercent = Math.round((diff * 1000) / item.oldPrice) / 10;
      if (diff === 0) item.flags.push("unchanged");
      else item.flags.push(diff > 0 ? "increase" : "decrease");
      if (Math.abs(item.changePercent) >= s.options.suspiciousPercent)
        item.flags.push("suspicious");
    }
    const costGoes =
      s.options.costMode === "all" ||
      (s.options.costMode === "primary" && p.supplier === s.supplier.id);
    if (s.options.recalcRetail && costGoes) {
      const rule = resolveMarkup(rules, p, s.supplier.id);
      if (rule) {
        const next = applyMarkup(item.price, rule.percent, rule.rounding);
        if (next > 0)
          item.retail = { old: p.price, next, percent: rule.percent };
      }
    }
    const cleanExact = item.status === "exact" || item.method === "manual";
    item.decision =
      cleanExact &&
      !item.flags.includes("archived") &&
      !item.flags.includes("unchanged") &&
      !item.flags.includes("suspicious")
        ? "apply"
        : "skip";
  }
  private creatable(item: Item): boolean {
    return !!item.name && !!(item.code || item.barcode) && item.price !== null;
  }

  // ---------- страницы, решения ----------
  summary(s: Session): PricelistSummary {
    const changed = s.items.filter(TAB_FILTER.changes);
    return {
      id: s.id,
      supplier: s.supplier.id,
      supplierName: s.supplier.name,
      file: s.file,
      currency: s.currency,
      rate: s.rate,
      rateDate: s.rateDate,
      rateSource: s.rateSource,
      totals: {
        rows: s.items.length,
        changed: changed.length,
        unchanged: s.items.filter(TAB_FILTER.unchanged).length,
        review: s.items.filter(TAB_FILTER.review).length,
        new: s.items.filter(TAB_FILTER.new).length,
        created: s.items.filter((r) => r.decision === "create").length,
        errors: s.items.filter(TAB_FILTER.errors).length,
        missing: s.missing.length,
        increase: changed.filter((r) => r.flags.includes("increase")).length,
        decrease: changed.filter((r) => r.flags.includes("decrease")).length,
        suspicious: changed.filter((r) => r.flags.includes("suspicious"))
          .length,
        selected: s.items.filter(
          (r) => r.decision === "apply" || r.decision === "create",
        ).length,
      },
      options: s.options,
      mapping: s.mapping,
    };
  }
  private view(item: Item): PricelistRow {
    const { supplierCode: _code, moq: _moq, pack: _pack, ...row } = item;
    void _code;
    void _moq;
    void _pack;
    return row;
  }
  rowsOf(s: Session, tab: PricelistTab, search: string): Item[] {
    const needle = fold(search);
    return (tab === "missing" ? s.missing : s.items.filter(TAB_FILTER[tab]))
      .filter(
        (r) =>
          !needle ||
          fold(
            `${r.code} ${r.barcode} ${r.name} ${r.product?.sku ?? ""} ${r.product?.name ?? ""}`,
          ).includes(needle),
      )
      .sort((a, b) => {
        // Сначала подозрительные, затем по величине изменения.
        const sa =
          Number(b.flags.includes("suspicious")) -
          Number(a.flags.includes("suspicious"));
        return (
          sa ||
          Math.abs(b.changePercent ?? 0) - Math.abs(a.changePercent ?? 0) ||
          a.row - b.row
        );
      });
  }
  page(
    id: string,
    tab: PricelistTab,
    search: string,
    offset: number,
    limit: number,
  ): PricelistPage {
    const s = this.session(id);
    const all = this.rowsOf(s, tab, search);
    return {
      total: all.length,
      rows: all.slice(offset, offset + limit).map((r) => this.view(r)),
      summary: this.summary(s),
    };
  }
  decide(
    id: string,
    patches: z.output<typeof actions.pricelistDecide>["rows"],
  ): PricelistPage["summary"] {
    const s = this.session(id);
    const byRow = new Map(s.items.map((r) => [r.row, r]));
    const productIds = new Set(
      patches
        .map((p) => p.product)
        .filter((p): p is string => typeof p === "string"),
    );
    const byId = new Map<string, ProductRow>();
    for (const pid of productIds) {
      const p = this.db.one<ProductRow>(
        "SELECT id,sku,barcode,name,category,price,cost,supplier,active FROM products WHERE id=?",
        pid,
      );
      if (!p) throw new Error("Товар не найден");
      byId.set(pid, p);
    }
    const offers = new Map(
      this.db
        .all<{ product: string; code: string; price: number }>(
          "SELECT product,code,price FROM product_suppliers WHERE supplier=?",
          s.supplier.id,
        )
        .map((r) => [r.product, r] as const),
    );
    const rules = s.options.recalcRetail ? this.rules() : [];
    for (const patch of patches) {
      const item = byRow.get(patch.row);
      if (!item) throw new Error("Строка не найдена: " + patch.row);
      if (patch.product !== undefined) {
        if (item.price === null)
          throw new Error(
            `Строка ${item.row}: цена не разобрана, сопоставить нельзя`,
          );
        if (patch.product === null) {
          item.product = null;
          item.method = null;
          item.status = "new";
          item.message = "Сопоставление снято";
        } else {
          const p = byId.get(patch.product)!;
          item.product = { id: p.id, sku: p.sku, name: p.name };
          item.method = "manual";
          item.status = "exact";
          item.message = "Выбрано вручную";
        }
        this.refresh(s, item, byId, offers, rules);
      }
      if (patch.decision) {
        this.checkDecision(item, patch.decision, s);
        item.decision = patch.decision;
      }
    }
    return this.summary(s);
  }
  private checkDecision(item: Item, decision: Decision, s: Session) {
    if (decision === "apply" && (!item.product || item.price === null))
      throw new Error(`Строка ${item.row}: сначала выберите товар`);
    if (decision === "create") {
      if (!s.options.createNew)
        throw new Error("Создание товаров выключено в параметрах импорта");
      if (item.product || !this.creatable(item))
        throw new Error(
          `Строка ${item.row}: товар создаётся только из строки с названием и кодом или штрихкодом, которой нет в каталоге`,
        );
    }
  }

  // ---------- применение ----------
  apply(id: string, saveProfile: boolean): PricelistRun {
    const s = this.session(id);
    if (s.stamp !== this.stamp())
      throw new Error(
        "Каталог изменился после анализа: загрузите прайс и проанализируйте его снова",
      );
    const runId = randomUUID();
    const source = `pricelist:${runId}`;
    const now = new Date().toISOString();
    const summary: PricelistRunSummary = {
      supplierPrices: 0,
      costs: 0,
      retail: 0,
      created: 0,
      aliases: 0,
      skipped: 0,
    };
    const changes: Change[] = [];
    this.db.transaction(() => {
      const rules = s.options.recalcRetail ? this.rules() : [];
      for (const item of s.items) {
        if (item.decision === "skip" || item.price === null) {
          summary.skipped++;
          continue;
        }
        if (item.decision === "create") {
          this.createProduct(s, item, source, rules, summary, changes);
          continue;
        }
        if (!item.product) {
          summary.skipped++;
          continue;
        }
        this.applyPrice(s, item, source, rules, summary, changes);
      }
      this.db.run(
        "INSERT INTO pricelist_runs(id,supplier,created,file,status,currency,rate,summary,changes,options,rolledBack) VALUES(?,?,?,?,'applied',?,?,?,?,?,NULL)",
        runId,
        s.supplier.id,
        now,
        s.file,
        s.currency,
        s.rate,
        JSON.stringify(summary),
        JSON.stringify(changes),
        JSON.stringify(s.options),
      );
      if (saveProfile)
        this.db.run(
          "INSERT INTO pricelist_profiles(supplier,mapping,options,updated) VALUES(?,?,?,?) ON CONFLICT(supplier) DO UPDATE SET mapping=excluded.mapping,options=excluded.options,updated=excluded.updated",
          s.supplier.id,
          JSON.stringify(s.mapping),
          JSON.stringify(s.options),
          now,
        );
      this.ledger.audit("pricelist.apply", runId, {
        supplier: s.supplier.id,
        file: s.file,
        ...summary,
      });
    });
    this.sessions.delete(id);
    return this.run(runId);
  }
  private upsertSupplierPrice(
    s: Session,
    item: Item,
    product: string,
    source: string,
    changes: Change[],
  ): boolean {
    const old = this.db.one<{ price: number }>(
      "SELECT price FROM product_suppliers WHERE product=? AND supplier=?",
      product,
      s.supplier.id,
    );
    const price = item.price!;
    this.db.run(
      "INSERT INTO product_suppliers(product,supplier,code,price,moq,pack,leadDays,note,updated) VALUES(?,?,?,?,?,?,0,'',?) ON CONFLICT(product,supplier) DO UPDATE SET code=CASE WHEN excluded.code<>'' THEN excluded.code ELSE product_suppliers.code END,price=excluded.price,moq=CASE WHEN ? IS NULL THEN product_suppliers.moq ELSE excluded.moq END,pack=CASE WHEN ? IS NULL THEN product_suppliers.pack ELSE excluded.pack END,updated=excluded.updated",
      product,
      s.supplier.id,
      item.supplierCode,
      price,
      item.moq ?? 0,
      item.pack ?? 0,
      new Date().toISOString(),
      item.moq,
      item.pack,
    );
    const changed = !old || old.price !== price;
    if (changed) {
      this.ledger.recordPrice(
        product,
        "supplier",
        s.supplier.id,
        old?.price ?? 0,
        price,
        source,
      );
      changes.push({
        product,
        field: "supplier",
        old: old ? old.price : null,
        next: price,
      });
    }
    return changed;
  }
  private applyPrice(
    s: Session,
    item: Item,
    source: string,
    rules: MarkupRule[],
    summary: PricelistRunSummary,
    changes: Change[],
  ) {
    const id = item.product!.id;
    const product = this.ledger.product(id);
    if (this.upsertSupplierPrice(s, item, id, source, changes))
      summary.supplierPrices++;
    const price = item.price!;
    const costGoes =
      s.options.costMode === "all" ||
      (s.options.costMode === "primary" && product.supplier === s.supplier.id);
    if (costGoes) {
      const next = { ...product, cost: price };
      if (product.cost !== price) {
        changes.push({
          product: id,
          field: "cost",
          old: product.cost,
          next: price,
        });
        summary.costs++;
      }
      // Розница пересчитывается и при прежней закупочной цене: предпросмотр обещает её по действующей наценке.
      if (s.options.recalcRetail) {
        const rule = resolveMarkup(rules, product, s.supplier.id);
        if (rule) {
          const retail = applyMarkup(price, rule.percent, rule.rounding);
          if (retail > 0 && retail !== product.price) {
            next.price = retail;
            changes.push({
              product: id,
              field: "price",
              old: product.price,
              next: retail,
            });
            summary.retail++;
          }
        }
      }
      if (next.cost !== product.cost || next.price !== product.price)
        this.ledger.saveProductInside(next, source);
    }
    // Подтверждённое вручную соответствие запоминается: в следующем прайсе строка найдётся сама.
    if (item.method === "manual" || item.status === "suggested") {
      const key = aliasKey(item.code, item.name);
      if (key) {
        this.db.run(
          "INSERT INTO product_aliases(supplier,alias,product,created) VALUES(?,?,?,?) ON CONFLICT(supplier,alias) DO UPDATE SET product=excluded.product",
          s.supplier.id,
          key,
          id,
          new Date().toISOString(),
        );
        summary.aliases++;
      }
    }
  }
  private createProduct(
    s: Session,
    item: Item,
    source: string,
    rules: MarkupRule[],
    summary: PricelistRunSummary,
    changes: Change[],
  ) {
    const sku = item.code || item.barcode;
    if (
      !sku ||
      !item.name ||
      this.db.one("SELECT id FROM products WHERE sku=?", sku)
    ) {
      summary.skipped++;
      return;
    }
    const price = item.price!;
    const barcode =
      /^\d{8,14}$/.test(item.barcode) &&
      !this.db.one("SELECT id FROM products WHERE barcode=?", item.barcode)
        ? item.barcode
        : "";
    const base = {
      id: "",
      category: s.options.newCategory || null,
    };
    const rule = s.options.recalcRetail
      ? resolveMarkup(
          rules,
          { id: base.id, category: base.category },
          s.supplier.id,
        )
      : undefined;
    const created = this.ledger.saveProductInside(
      {
        sku,
        name: item.name,
        barcode,
        category: s.options.newCategory,
        unit: "pcs",
        cost: s.options.costMode === "none" ? 0 : price,
        price: rule ? applyMarkup(price, rule.percent, rule.rounding) : 0,
        supplier: s.supplier.id,
        active: true,
      },
      source,
    );
    item.product = { id: created.id, sku: created.sku, name: created.name };
    this.upsertSupplierPrice(s, item, created.id, source, changes);
    changes.push({ product: created.id, field: "created", old: null, next: 0 });
    summary.created++;
    summary.supplierPrices++;
  }

  // ---------- журнал и откат ----------
  private run(id: string): PricelistRun {
    const row = this.db.one<{
      id: string;
      supplier: string;
      supplierName: string;
      created: string;
      file: string;
      status: "applied" | "rolledBack";
      currency: string;
      rate: number;
      summary: string;
      rolledBack: string | null;
    }>(
      "SELECT r.id,r.supplier,s.name supplierName,r.created,r.file,r.status,r.currency,r.rate,r.summary,r.rolledBack FROM pricelist_runs r JOIN suppliers s ON s.id=r.supplier WHERE r.id=?",
      id,
    );
    if (!row) throw new Error("Импорт не найден");
    return { ...row, summary: JSON.parse(row.summary) as PricelistRunSummary };
  }
  runs(limit: number): PricelistRun[] {
    return this.db
      .all<{ id: string }>(
        "SELECT id FROM pricelist_runs ORDER BY created DESC LIMIT ?",
        limit,
      )
      .map((r) => this.run(r.id));
  }
  rollback(id: string): PricelistRollbackResult {
    const run = this.run(id);
    if (run.status !== "applied") throw new Error("Этот импорт уже откачен");
    const changes = JSON.parse(
      this.db.one<{ changes: string }>(
        "SELECT changes FROM pricelist_runs WHERE id=?",
        id,
      )!.changes,
    ) as Change[];
    const source = `rollback:${id}`;
    let restored = 0;
    let conflicts = 0;
    let archived = 0;
    this.db.transaction(() => {
      for (const c of [...changes].reverse()) {
        if (c.field === "created") {
          const p = this.ledger.product(c.product);
          if (p.active) {
            this.ledger.saveProductInside({ ...p, active: false }, source);
            archived++;
          }
          continue;
        }
        if (c.field === "supplier") {
          const cur = this.db.one<{ price: number }>(
            "SELECT price FROM product_suppliers WHERE product=? AND supplier=?",
            c.product,
            run.supplier,
          );
          if (!cur || cur.price !== c.next) {
            conflicts++;
            continue;
          }
          if (c.old === null)
            this.db.run(
              "DELETE FROM product_suppliers WHERE product=? AND supplier=?",
              c.product,
              run.supplier,
            );
          else
            this.db.run(
              "UPDATE product_suppliers SET price=?,updated=? WHERE product=? AND supplier=?",
              c.old,
              new Date().toISOString(),
              c.product,
              run.supplier,
            );
          this.ledger.recordPrice(
            c.product,
            "supplier",
            run.supplier,
            c.next,
            c.old ?? 0,
            source,
          );
          restored++;
          continue;
        }
        const p = this.ledger.product(c.product);
        if (p[c.field] !== c.next) {
          conflicts++;
          continue;
        }
        this.ledger.saveProductInside({ ...p, [c.field]: c.old ?? 0 }, source);
        restored++;
      }
      this.db.run(
        "UPDATE pricelist_runs SET status='rolledBack',rolledBack=? WHERE id=?",
        new Date().toISOString(),
        id,
      );
      this.ledger.audit("pricelist.rollback", id, {
        restored,
        conflicts,
        archived,
      });
    });
    return { run: this.run(id), restored, conflicts, archived };
  }

  // ---------- экспорт ----------
  exportTable(
    id: string,
    tab: PricelistTab,
  ): { headers: string[]; rows: (string | number)[][] } {
    const s = this.session(id);
    const rows = this.rowsOf(s, tab, "");
    return {
      headers: [
        "Строка файла",
        "Код поставщика",
        "Штрихкод",
        "Название в прайсе",
        "Статус",
        "Артикул в каталоге",
        "Товар в каталоге",
        "Было",
        "Стало",
        "Изменение, %",
        "Розница: было",
        "Розница: станет",
        "Решение",
        "Примечание",
      ],
      rows: rows.map((r) => [
        r.row || "",
        r.code,
        r.barcode,
        r.name,
        r.status,
        r.product?.sku ?? "",
        r.product?.name ?? "",
        r.oldPrice === null ? "" : r.oldPrice / 100,
        r.price === null ? "" : r.price / 100,
        r.changePercent ?? "",
        r.retail ? r.retail.old / 100 : "",
        r.retail ? r.retail.next / 100 : "",
        r.decision,
        r.message,
      ]),
    };
  }
}
