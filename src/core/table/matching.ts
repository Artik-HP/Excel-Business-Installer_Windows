import { Decimal } from "./decimal.js";
import { parseDate } from "./dates.js";
import {
  fold,
  jaroWinkler,
  levenshtein,
  levenshteinSimilarity,
  nameKey,
  normalizeBarcode,
  normalizeKey,
  tokenSimilarity,
  type NameKey,
} from "./similarity.js";
import { gtinValid } from "./validate.js";

// ============================================================================
// 1. Сопоставление столбцов (mapping): «Код → Артикул», «Закупка → Себестоимость»
// ============================================================================
export type FieldKind = "id" | "text" | "number" | "money" | "date" | "barcode";
export type FieldDef = {
  key: string;
  label: string;
  synonyms?: string[];
  kind?: FieldKind;
};
export type Confidence = "high" | "medium" | "low";
export type SuggestionMethod =
  "exact" | "normalized" | "synonym" | "fuzzy" | "content";
export type Suggestion = {
  target: string;
  /** Имя столбца-источника; пусто, если подходящего нет. */
  source: string;
  score: number;
  method: SuggestionMethod;
  confidence: Confidence;
};

/** Понятия, под которыми поставщики называют одно и то же (рус./укр./англ.). */
const concepts: Record<string, string[]> = {
  sku: [
    "sku",
    "артикул",
    "арт",
    "код",
    "код товара",
    "код товару",
    "артикул товара",
    "article",
    "item code",
    "vendor code",
    "номенклатура",
    "код номенклатуры",
    "product code",
    "id товара",
    "ид",
  ],
  name: [
    "название",
    "наименование",
    "товар",
    "назва",
    "найменування",
    "name",
    "title",
    "product",
    "product name",
    "описание",
    "опис",
    "номенклатура товара",
  ],
  barcode: [
    "штрихкод",
    "штрих код",
    "штрих-код",
    "ш/к",
    "шк",
    "ean",
    "ean13",
    "upc",
    "gtin",
    "barcode",
    "bar code",
    "штрихкод товара",
  ],
  category: [
    "категория",
    "категорія",
    "группа",
    "група",
    "раздел",
    "розділ",
    "category",
    "group",
    "тип",
  ],
  brand: [
    "бренд",
    "марка",
    "производитель",
    "виробник",
    "торговая марка",
    "тм",
    "brand",
    "manufacturer",
  ],
  price: [
    "цена",
    "ціна",
    "розничная цена",
    "роздрібна ціна",
    "розница",
    "ррц",
    "ррц",
    "мрц",
    "цена продажи",
    "цена розница",
    "retail price",
    "price",
    "pvp",
    "цена, грн",
    "цена грн",
  ],
  cost: [
    "закупка",
    "закупочная цена",
    "закупівельна ціна",
    "закупівля",
    "себестоимость",
    "собівартість",
    "цена закупки",
    "оптовая цена",
    "опт",
    "оптова ціна",
    "входная цена",
    "цена поставщика",
    "цена опт",
    "cost",
    "purchase price",
    "wholesale",
    "wholesale price",
    "цена оптовая",
    "прайс",
  ],
  quantity: [
    "количество",
    "кількість",
    "кол-во",
    "к-во",
    "остаток",
    "залишок",
    "наличие",
    "наявність",
    "склад",
    "qty",
    "quantity",
    "stock",
    "on hand",
    "в наличии",
    "кол",
  ],
  unit: [
    "единица",
    "одиниця",
    "ед",
    "ед изм",
    "ед.изм",
    "единица измерения",
    "одиниця виміру",
    "unit",
    "uom",
    "мера",
  ],
  supplier: ["поставщик", "постачальник", "supplier", "vendor", "контрагент"],
  date: ["дата", "date", "дата документа", "дата продажи", "дата поступления"],
  minimum: [
    "минимум",
    "мин остаток",
    "минимальный остаток",
    "мінімум",
    "min",
    "min stock",
    "неснижаемый остаток",
  ],
  currency: ["валюта", "currency", "cur"],
  vat: ["ндс", "пдв", "vat", "tax", "налог", "ставка ндс"],
  weight: ["вес", "вага", "weight", "масса"],
  volume: ["объем", "об'єм", "объём", "volume"],
};
const conceptIndex = new Map<string, string>();
for (const [concept, names] of Object.entries(concepts))
  for (const n of names)
    conceptIndex.set(fold(n).replace(/[^\p{L}\p{N}]+/gu, ""), concept);
const bare = (s: string) => fold(s).replace(/[^\p{L}\p{N}]+/gu, "");

/** Понятие, к которому относится заголовок (или undefined). Для почти-совпадений нужен порог 0.92. */
export function conceptOf(header: string): string | undefined {
  const key = bare(header);
  if (!key) return undefined;
  const direct = conceptIndex.get(key);
  if (direct) return direct;
  if (key.length < 4) return undefined;
  let best: [string, number] | undefined;
  for (const [name, concept] of conceptIndex) {
    if (name.length < 4) continue;
    const s = jaroWinkler(key, name);
    if (s >= 0.92 && (!best || s > best[1])) best = [concept, s];
  }
  return best?.[0];
}
/** Поля каталога StoreFlow для импорта: те же ключи, что у существующего мастера. */
export const catalogFields: FieldDef[] = [
  { key: "sku", label: "Артикул", kind: "id" },
  { key: "name", label: "Название", kind: "text" },
  { key: "barcode", label: "Штрихкод", kind: "barcode" },
  { key: "category", label: "Категория", kind: "text" },
  { key: "price", label: "Цена", kind: "money" },
  { key: "cost", label: "Закупочная цена", kind: "money" },
  { key: "quantity", label: "Количество", kind: "number" },
  { key: "unit", label: "Единица", kind: "text" },
  { key: "supplier", label: "Поставщик", kind: "text" },
  { key: "date", label: "Дата", kind: "date" },
];

type Content = {
  numeric: number;
  money: number;
  date: number;
  barcode: number;
  unique: number;
  shortCode: number;
  n: number;
};
function profile(values: string[]): Content {
  const filled = values.map((v) => v.trim()).filter(Boolean);
  const n = filled.length;
  if (!n)
    return {
      numeric: 0,
      money: 0,
      date: 0,
      barcode: 0,
      unique: 0,
      shortCode: 0,
      n,
    };
  let numeric = 0;
  let money = 0;
  let date = 0;
  let barcode = 0;
  let shortCode = 0;
  for (const v of filled) {
    const d = Decimal.parse(v);
    if (d) {
      numeric++;
      if (d.s <= 2 && v.length <= 12) money++;
    }
    if (parseDate(v)) date++;
    if (
      /^\d{8,14}$/.test(v) &&
      gtinValid(v.padStart(v.length === 11 ? 12 : v.length, "0"))
    )
      barcode++;
    if (
      v.length <= 24 &&
      /^[\p{L}\p{N}][\p{L}\p{N}\-_./ ]*$/u.test(v) &&
      !/\s{2,}/.test(v)
    )
      shortCode++;
  }
  return {
    numeric: numeric / n,
    money: money / n,
    date: date / n,
    barcode: barcode / n,
    unique: new Set(filled).size / n,
    shortCode: shortCode / n,
    n,
  };
}
function contentScore(kind: FieldKind | undefined, p: Content): number {
  if (!kind || p.n < 3) return 0;
  switch (kind) {
    case "barcode":
      return p.barcode >= 0.7 ? 0.55 + 0.4 * p.barcode : 0;
    case "date":
      return p.date >= 0.8 ? 0.5 + 0.4 * p.date : 0;
    case "money":
      return p.money >= 0.8 && p.barcode < 0.5 ? 0.45 + 0.3 * p.money : 0;
    case "number":
      return p.numeric >= 0.8 && p.barcode < 0.5 ? 0.4 + 0.3 * p.numeric : 0;
    case "id":
      // Слабая подсказка: любой столбец коротких уникальных значений похож на артикулы.
      // Результат остаётся с низкой уверенностью и сам не применяется.
      return p.unique >= 0.9 && p.shortCode >= 0.9 && p.numeric < 0.99
        ? 0.65
        : 0;
    default:
      return 0;
  }
}
function nameScore(
  source: string,
  field: FieldDef,
): { score: number; method: SuggestionMethod } {
  // Служебные имена пустых заголовков («Колонка 4», «Column 2», «Unnamed: 3»): по имени судить нельзя,
  // иначе «Колонка» нечётко совпадёт с «Количество». Такие столбцы сопоставляются только по содержимому.
  if (/^(колонка|column|col|field|unnamed:?)\s*\d+$/i.test(source.trim()))
    return { score: 0, method: "fuzzy" };
  if (source === field.label || source === field.key)
    return { score: 1, method: "exact" };
  const s = bare(source);
  const names = [field.label, field.key, ...(field.synonyms ?? [])];
  if (names.some((n) => bare(n) === s))
    return { score: 0.97, method: "normalized" };
  const sc = conceptOf(source);
  const fc =
    conceptOf(field.label) ??
    conceptOf(field.key) ??
    field.synonyms?.map(conceptOf).find(Boolean);
  if (sc && fc && sc === fc) return { score: 0.95, method: "synonym" };
  let best = 0;
  for (const n of names) {
    const t = bare(n);
    if (!t || !s) continue;
    best = Math.max(
      best,
      jaroWinkler(s, t),
      levenshteinSimilarity(s, t),
      tokenSimilarity(nameKey(source).tokens, nameKey(n).tokens),
    );
  }
  return { score: best * 0.88, method: "fuzzy" };
}
const confidenceOf = (score: number): Confidence =>
  score >= 0.9 ? "high" : score >= 0.7 ? "medium" : "low";

/**
 * Предлагает соответствие «поле назначения → столбец источника». Каждый столбец источника
 * используется не более одного раза. Предложения — подсказка: применяет их пользователь.
 */
export function suggestMapping(
  sourceHeaders: string[],
  sample: string[][],
  fields: FieldDef[],
  minScore = 0.5,
): Suggestion[] {
  const profiles = sourceHeaders.map((_, i) =>
    profile(sample.map((r) => r[i] ?? "")),
  );
  type Pair = {
    field: FieldDef;
    col: number;
    score: number;
    method: SuggestionMethod;
  };
  const pairs: Pair[] = [];
  for (const field of fields)
    sourceHeaders.forEach((header, col) => {
      const byName = nameScore(header, field);
      const byContent = contentScore(field.kind, profiles[col]);
      let score = byName.score;
      let method = byName.method;
      if (byContent > 0) {
        if (byName.score >= 0.7)
          score = Math.min(1, byName.score * 0.8 + byContent * 0.2);
        else if (byContent > byName.score) {
          score = byContent * 0.85;
          method = "content";
        }
      }
      if (score >= minScore) pairs.push({ field, col, score, method });
    });
  pairs.sort((a, b) => b.score - a.score || a.col - b.col);
  const usedFields = new Set<string>();
  const usedCols = new Set<number>();
  const chosen = new Map<string, Suggestion>();
  for (const p of pairs) {
    if (usedFields.has(p.field.key) || usedCols.has(p.col)) continue;
    usedFields.add(p.field.key);
    usedCols.add(p.col);
    chosen.set(p.field.key, {
      target: p.field.key,
      source: sourceHeaders[p.col],
      score: Number(p.score.toFixed(3)),
      method: p.method,
      confidence: confidenceOf(p.score),
    });
  }
  return fields.map(
    (f) =>
      chosen.get(f.key) ?? {
        target: f.key,
        source: "",
        score: 0,
        method: "fuzzy",
        confidence: "low" as const,
      },
  );
}
/** Сопоставление заголовков двух произвольных таблиц (перенос «любая → любая»). */
export function suggestColumnPairs(
  sourceHeaders: string[],
  sample: string[][],
  targetHeaders: string[],
): Suggestion[] {
  return suggestMapping(
    sourceHeaders,
    sample,
    targetHeaders.map((h) => ({ key: h, label: h, kind: undefined })),
  );
}

// ============================================================================
// 2. Сопоставление строк (товаров): штрихкод → артикул → название
// ============================================================================
export type CatalogItem = {
  id: string;
  sku: string;
  barcode?: string;
  name: string;
  /** Артикулы этого товара у поставщиков (для сопоставления прайсов). */
  aliases?: string[];
};
export type MatchMethod = "barcode" | "sku" | "alias" | "name";
export type MatchCandidate = {
  id: string;
  score: number;
  method: MatchMethod;
  /** Что совпало. */
  reasons: string[];
  /** Что настораживает: другой объём, другие числа, нескольких кандидатов. */
  conflicts: string[];
};
export type MatchStatus =
  "exact" | "suggested" | "review" | "ambiguous" | "none";
export type MatchResult = {
  status: MatchStatus;
  best?: MatchCandidate;
  candidates: MatchCandidate[];
};
export type RowIdentity = { sku?: string; barcode?: string; name?: string };

/**
 * ПОЛИТИКА УВЕРЕННОСТИ. Решает, что делать с найденным кандидатом. Нечёткое совпадение
 * НИКОГДА не применяется автоматически: «suggested» показывается с галочкой «проверить»,
 * «review» требует ручного выбора, «none» — новый товар.
 *
 * @param score  оценка лучшего кандидата 0..1
 * @param conflicts  найденные противоречия (объём, числа в названии…)
 * @param margin  разрыв между лучшим и вторым кандидатом (1 — второго нет)
 */
export function classifyFuzzy(
  score: number,
  conflicts: string[],
  margin: number,
): "suggested" | "review" | "none" {
  // Некорректная оценка не является свидетельством сходства; неизвестный разрыв
  // допускает только ручную проверку, но никогда предварительный выбор.
  if (!Number.isFinite(score) || score < 0 || score > 1) return "none";
  // "suggested" — предварительно отмечено для подтверждения; "review" — только ручной выбор.
  if (
    score >= 0.93 &&
    conflicts.length === 0 &&
    Number.isFinite(margin) &&
    margin >= 0.06 &&
    margin <= 1
  )
    return "suggested";
  if (score >= 0.78) return "review";
  return "none";
}

type Entry = {
  item: CatalogItem;
  key: NameKey;
  joined: string;
  skuKey: string;
  barcode: string | null;
};
export class Matcher {
  private byBarcode = new Map<string, Entry[]>();
  private bySku = new Map<string, Entry[]>();
  private byAlias = new Map<string, Entry[]>();
  private byToken = new Map<string, Entry[]>();
  private entries: Entry[];
  constructor(catalog: CatalogItem[]) {
    this.entries = catalog.map((item) => {
      const key = nameKey(item.name);
      return {
        item,
        key,
        joined: [...key.tokens].sort().join(" "),
        skuKey: normalizeKey(item.sku),
        barcode: item.barcode ? normalizeBarcode(item.barcode) : null,
      };
    });
    const push = (map: Map<string, Entry[]>, k: string, e: Entry) => {
      if (!k) return;
      const list = map.get(k);
      if (list) list.push(e);
      else map.set(k, [e]);
    };
    for (const e of this.entries) {
      push(this.byBarcode, e.barcode ?? "", e);
      push(this.bySku, e.skuKey, e);
      for (const a of e.item.aliases ?? [])
        push(this.byAlias, normalizeKey(a), e);
      for (const t of new Set(e.key.tokens))
        if (t.length >= 3) push(this.byToken, t, e);
    }
  }
  match(row: RowIdentity, limit = 5): MatchResult {
    limit = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 5;
    const barcode = row.barcode ? normalizeBarcode(row.barcode) : null;
    if (barcode) {
      const hits = this.byBarcode.get(barcode);
      if (hits?.length === 1)
        return exact(hits[0], "barcode", 1, `Штрихкод ${row.barcode} совпал`);
      if (hits && hits.length > 1)
        return {
          status: "ambiguous",
          candidates: hits
            .slice(0, limit)
            .map((h) =>
              cand(h, "barcode", 1, [
                "Штрихкод",
                "Один штрихкод у нескольких товаров",
              ]),
            ),
        };
    }
    const sku = row.sku ? normalizeKey(row.sku) : "";
    if (sku) {
      const hits = this.bySku.get(sku);
      if (hits?.length === 1)
        return exact(hits[0], "sku", 0.99, `Артикул ${row.sku} совпал`);
      if (hits && hits.length > 1)
        return {
          status: "ambiguous",
          candidates: hits
            .slice(0, limit)
            .map((h) =>
              cand(h, "sku", 0.99, [
                "Артикул",
                "Один артикул у нескольких товаров",
              ]),
            ),
        };
      const alias = this.byAlias.get(sku);
      if (alias?.length === 1)
        return exact(
          alias[0],
          "alias",
          0.97,
          `Артикул поставщика ${row.sku} известен`,
        );
      if (alias && alias.length > 1)
        return {
          status: "ambiguous",
          candidates: alias
            .slice(0, limit)
            .map((h) =>
              cand(h, "alias", 0.97, [
                "Артикул поставщика известен нескольким товарам",
              ]),
            ),
        };
    }
    // Нечёткий поиск по названию (кандидаты — по общим словам, чтобы не перебирать весь каталог).
    const name = row.name?.trim();
    if (!name) return { status: "none", candidates: [] };
    const key = nameKey(name);
    if (!key.tokens.length) return { status: "none", candidates: [] };
    const pool = new Map<Entry, number>();
    for (const t of new Set(key.tokens)) {
      if (t.length < 3) continue;
      const list = this.byToken.get(t);
      if (!list || list.length > 2000) continue; // слишком частое слово не помогает выбрать
      for (const e of list) pool.set(e, (pool.get(e) ?? 0) + 1);
    }
    const scored: MatchCandidate[] = [];
    // порядок слов не влияет на оценку: «Lipton чай чёрный» = «Чай чёрный Lipton»
    const joined = [...key.tokens].sort().join(" ");
    for (const [e] of [...pool].sort((a, b) => b[1] - a[1]).slice(0, 60)) {
      const reasons: string[] = [];
      const conflicts: string[] = [];
      let score =
        0.55 * tokenSimilarity(key.tokens, e.key.tokens) +
        0.45 * jaroWinkler(joined, e.joined);
      if (key.quantities.join() !== e.key.quantities.join()) {
        score *= 0.5;
        conflicts.push(
          `Другой объём/вес: ${key.quantities.join(", ")} ≠ ${e.key.quantities.join(", ")}`,
        );
      } else if (
        key.quantities.length &&
        key.quantities.join() === e.key.quantities.join()
      )
        reasons.push(`Объём/вес ${key.quantities.join(", ")}`);
      if (key.numbers.join() !== e.key.numbers.join()) {
        score *= 0.75;
        conflicts.push(
          `Другие числа в названии: ${key.numbers.join(", ")} ≠ ${e.key.numbers.join(", ")}`,
        );
      }
      if (barcode && e.barcode && barcode !== e.barcode)
        conflicts.push("Другой штрихкод");
      if (sku && e.skuKey && sku !== e.skuKey) conflicts.push("Другой артикул");
      if (
        sku &&
        e.skuKey.length >= 5 &&
        sku.length >= 5 &&
        levenshtein(sku, e.skuKey, 1) <= 1
      ) {
        score = Math.min(1, score + 0.08);
        reasons.push("Артикул отличается не более чем на 1 символ");
      }
      reasons.push(`Названия похожи на ${Math.round(score * 100)}%`);
      scored.push({
        id: e.item.id,
        score: Number(score.toFixed(3)),
        method: "name",
        reasons,
        conflicts,
      });
    }
    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, limit);
    if (!top.length) return { status: "none", candidates: [] };
    // Лимит ограничивает отображение, а не проверку альтернатив.
    const margin = scored.length > 1 ? scored[0].score - scored[1].score : 1;
    if (margin < 0.06 && scored[1].score >= 0.78)
      top[0].conflicts.push("Есть почти такой же кандидат: выберите вручную");
    const status = classifyFuzzy(top[0].score, top[0].conflicts, margin);
    if (status === "none")
      // Похожие, но не совпавшие товары (например, другой объём) показываются для сведения.
      return { status: "none", candidates: top.filter((c) => c.score >= 0.4) };
    return { status, best: top[0], candidates: top };
  }
}
function cand(
  e: Entry,
  method: MatchMethod,
  score: number,
  reasons: string[],
): MatchCandidate {
  return { id: e.item.id, score, method, reasons, conflicts: [] };
}
function exact(
  e: Entry,
  method: MatchMethod,
  score: number,
  reason: string,
): MatchResult {
  const c = cand(e, method, score, [reason]);
  return { status: "exact", best: c, candidates: [c] };
}
