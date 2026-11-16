import type { Intent } from "../../shared/assistant.js";
import { parseSmartIntent } from "./smart-parse.js";
import {
  findDuration,
  findNumber,
  hasStem,
  indexOfStem,
  matchName,
  normalize,
  parsePeriod,
  tokenize,
} from "./words.js";

// Локальный разбор запроса правилами (русский, украинский, английский): ключевые основы слов,
// числа, сроки и названия из справочников. Результат — только «намерение»; он проверяется схемой
// `intentSchema` так же, как ответ внешней модели.
export type ParseContext = {
  now: Date;
  stores: { id: string; name: string }[];
  suppliers: { id: string; name: string }[];
  categories: string[];
};
/** Замечания, которые показываются вместе с планом (ключи переводятся в index.ts). */
export type ParseNote =
  | { kind: "storeAmbiguous" }
  | { kind: "supplierAmbiguous" }
  | { kind: "daysClamped"; days: number }
  | { kind: "storeUnknown"; name: string }
  | { kind: "supplierUnknown"; name: string }
  | { kind: "modelBad" }
  | { kind: "smartUnclear"; detail: string };
export type ParseResult = { intent: Intent | null; notes: ParseNote[] };

/** Запись требует единственного совпадения: одинаковые названия нельзя разрешать первым id. */
export function resolveTransferStore(name: string, ctx: ParseContext, notes: ParseNote[]): string | undefined {
  const exact = ctx.stores.filter(s => normalize(s.name) === normalize(name));
  if (exact.length === 1) return exact[0].id;
  const match = exact.length ? { item: null, ambiguous: true } : matchName(tokenize(name), ctx.stores);
  if (match.ambiguous) notes.push({ kind: "storeAmbiguous" });
  else if (!match.item) notes.push({ kind: "storeUnknown", name });
  return match.item?.id;
}

const S = {
  low: [
    "остат", "остал", "залиш", "заканчива", "закінчу", "дефицит", "нехват",
    "недостат", "мало", "низк", "нізьк", "low", "left", "remain", "shortage", "runni", "nearly",
  ],
  lessThan: ["меньш", "менш", "менее", "ниже", "нижч", "less", "fewer", "below", "under"],
  upTo: ["максимум", "most", "upto"],
  sold: ["продава", "продал", "продаж", "прода", "sold", "sale", "sell"],
  negation: ["не", "ні", "not", "no", "without", "без", "never", "никогда", "ніколи"],
  deadWords: ["неликвид", "залежал", "залежав", "непрода", "unsold"],
  report: ["отчет", "звіт", "report"],
  sales: ["продаж", "выруч", "виручк", "sales", "revenue", "оборот"],
  top: ["топ", "лучш", "найкращ", "best", "top", "популярн", "ходов"],
  profit: ["прибыл", "прибут", "profit", "марж", "margin"],
  quantity: ["колич", "кільк", "штук", "шт", "qty", "units", "quantity", "pieces"],
  order: ["заказ", "замовл", "order", "закуп", "purchase", "reorder", "пополн", "поповн"],
  doOrder: [
    "рассчит", "расчет", "посчит", "сформир", "составь", "составит", "создай", "подготов",
    "заказат", "розрах", "порах", "сформуй", "створи", "підготуй", "замовит", "calculate",
    "compute", "prepare", "create", "draft", "plan", "need", "should", "нужно", "треба",
    "потреб",
  ],
  cost: ["закупк", "закупоч", "закупівел", "себестоим", "собівартіст", "cost", "purchase"],
  rise: [
    "вырос", "выраст", "подорож", "дорож", "повыш", "повиш", "увелич", "рост", "зрос", "зріс",
    "збільш", "increas", "rose", "risen", "grew", "grown", "higher", "raise", "up",
  ],
  value: ["стоимост", "вартіст", "value", "worth", "сколько", "скільки", "how"],
  stock: ["склад", "остатк", "запас", "товар", "залишк", "stock", "inventory", "warehouse", "goods"],
  summary: ["сводк", "итог", "підсумк", "показател", "kpi", "summary", "overview", "дела", "справи"],
  merge: [
    "объедин", "обєдн", "слей", "слить", "соедин", "склей", "злий", "злит", "merge",
    "combine", "join",
  ],
  file: [
    "файл", "excel", "эксел", "ексел", "таблиц", "csv", "xlsx", "книг", "file", "sheet",
    "spreadsheet", "table",
  ],
  compare: ["сравн", "порівн", "compare", "comparison", "diff"],
  price: ["прайс", "price"],
  transfer: [
    "перенес", "перемест", "скопир", "перекин", "переніс", "перемісти", "скопіюй",
    "transfer", "move", "copy",
  ],
  product: ["товар", "категор", "позиц", "product", "item", "category", "goods"],
  table: ["таблиц", "table", "файл", "file", "excel", "эксел", "ексел", "csv", "xlsx"],
};

const has = (tokens: string[], key: keyof typeof S) => hasStem(tokens, S[key]);
/** «не продавались», «без продаж», «did not sell», «no sales»: отрицание рядом с продажей. */
function negatedSale(tokens: string[]): boolean {
  for (let i = 0; i < tokens.length; i++)
    if (S.negation.includes(tokens[i]))
      for (let j = i + 1; j <= i + 3 && j < tokens.length; j++)
        if (S.sold.some((s) => tokens[j].startsWith(s))) return true;
  return false;
}
/** «не больше / не более / не выше / at most / up to» и знак ≤: порог включается. */
function inclusiveLimit(tokens: string[], raw: string): boolean {
  if (raw.includes("<=") || raw.includes("≤")) return true;
  for (let i = 0; i < tokens.length - 1; i++)
    if (
      ["не", "ні", "not", "no"].includes(tokens[i]) &&
      ["больше", "более", "выше", "більше", "більш", "вище", "more", "greater", "higher"].some(
        (w) => tokens[i + 1].startsWith(w),
      )
    )
      return true;
  if (hasStem(tokens, S.upTo)) return true;
  // «до пяти», «up to five»
  for (let i = 0; i < tokens.length - 1; i++)
    if (tokens[i] === "до" && findNumber(tokens, i + 1)?.at === i + 1) return true;
  for (let i = 0; i < tokens.length - 2; i++)
    if (tokens[i] === "up" && tokens[i + 1] === "to") return true;
  return false;
}

export function parseIntent(text: string, ctx: ParseContext): ParseResult {
  const raw = normalize(text);
  const tokens = tokenize(raw);
  const notes: ParseNote[] = [];
  const done = (intent: Intent | null): ParseResult => ({ intent, notes });
  if (!tokens.length) return done(null);

  const store = () => {
    const m = matchName(tokens, ctx.stores);
    if (m.ambiguous) notes.push({ kind: "storeAmbiguous" });
    return m.item?.id;
  };
  const supplier = () => {
    const m = matchName(tokens, ctx.suppliers);
    if (m.ambiguous) notes.push({ kind: "supplierAmbiguous" });
    return m.item?.id;
  };
  const clampDays = (days: number) => {
    const clamped = Math.min(Math.max(days, 1), 3650);
    if (clamped !== days) notes.push({ kind: "daysClamped", days: clamped });
    return clamped;
  };

  const moveAll = /^(?:перемести|переместить|перемісти|move)\s+(?:все товары|усі товари|всі товари|all products)\s+(?:из|з|from)\s+[«"“]([^«»"”“]{1,150})[»"”]\s+(?:в|до|to)\s+[«"“]([^«»"”“]{1,150})[»"”][.!]?$/i.exec(text.trim());
  if (moveAll) {
    const from=resolveTransferStore(moveAll[1],ctx,notes),to=resolveTransferStore(moveAll[2],ctx,notes);
    return done(from && to ? {name:"stockTransfer",store:from,target:to,selection:{kind:"all"}}:null);
  }

  // Умные перемещения 5.0: условия, несколько магазинов, правило распределения, отмена и объяснение.
  const smart = parseSmartIntent(text, ctx);
  if (smart) return { intent: smart.intent, notes: [...notes, ...smart.notes] };

  // Явный поиск в кавычках: артикул сохраняется буквально, включая ведущие нули.
  const productQuery =
    /^(?:найди|найти|покажи|знайди|знайти|find|show)\s+(?:товар(?:ы|и)?|артикул|sku|product(?:s)?)\s+[«"“]([^«»"”“]{1,150})[»"”]/i.exec(
      text.trim(),
    );
  if (productQuery?.[1].trim()) {
    const match = matchName(
      tokenize(text.trim().slice(productQuery[0].length)),
      ctx.stores,
    );
    if (match.ambiguous) notes.push({ kind: "storeAmbiguous" });
    return done({
      name: "findProduct",
      query: productQuery[1].trim(),
      store: match.item?.id,
    });
  }

  // ---- операции с файлами: ведут в нужный раздел ----
  if (has(tokens, "merge") && has(tokens, "file")) {
    const n = findNumber(tokens);
    const count = n && n.value >= 2 && n.value <= 50 ? n.value : undefined;
    return done({ name: "mergeFiles", count });
  }
  if (has(tokens, "compare") && has(tokens, "price"))
    return done({ name: "comparePricelists" });
  if (has(tokens, "transfer") && has(tokens, "product") && has(tokens, "table")) {
    const quoted = /[«"“„]([^«»"”“„]{1,150})[»"”]/.exec(text)?.[1]?.trim();
    const known = ctx.categories.find((c) => {
      const w = tokenize(c);
      return w.length > 0 && w.every((x) => tokens.includes(x));
    });
    return done({ name: "transferByCategory", category: quoted || known });
  }

  // ---- выросла закупочная цена (раньше расчёта заказа: «закупочная» начинается как «закупка») ----
  if (has(tokens, "cost") && has(tokens, "rise")) {
    const d = findDuration(tokens);
    return done({
      name: "costIncrease",
      days: clampDays(d?.days ?? 30),
      supplier: supplier(),
    });
  }

  // ---- закупка: «рассчитай заказ поставщику на две недели» ----
  if (has(tokens, "order") && has(tokens, "doOrder")) {
    const d = findDuration(tokens);
    return done({
      name: "reorder",
      coverDays: Math.min(Math.max(d?.days ?? 14, 1), 365),
      store: store(),
      supplier: supplier(),
    });
  }

  // ---- не продавались N дней ----
  if (negatedSale(tokens) || has(tokens, "deadWords") || (hasStem(tokens, ["нулев", "нульов", "zero"]) && has(tokens, "sales"))) {
    const d = findDuration(tokens);
    return done({ name: "deadStock", days: clampDays(d?.days ?? 90), store: store() });
  }

  // ---- топ товаров ----
  if (has(tokens, "top") && (has(tokens, "product") || has(tokens, "sales"))) {
    const at = indexOfStem(tokens, S.top);
    const n = findNumber(tokens, Math.max(at - 1, 0));
    const period = parsePeriod(tokens, ctx.now);
    return done({
      name: "topProducts",
      range: { from: period.from, to: period.to },
      metric: has(tokens, "profit") ? "profit" : has(tokens, "quantity") ? "qty" : "revenue",
      limit: n && n.value >= 1 && n.value <= 100 ? n.value : 10,
      store: store(),
    });
  }

  // ---- отчёт по продажам ----
  if (has(tokens, "sales")) {
    const period = parsePeriod(tokens, ctx.now);
    return done({
      name: "salesReport",
      range: { from: period.from, to: period.to },
      store: store(),
    });
  }

  // ---- остатки меньше порога ----
  if (
    has(tokens, "low") ||
    hasStem(tokens, ["остат", "залишк", "stock", "inventory", "запас", "наличи", "наявн"])
  ) {
    const cmp = indexOfStem(tokens, S.lessThan);
    const inclusive = inclusiveLimit(tokens, raw);
    const n =
      cmp >= 0
        ? findNumber(tokens, cmp + 1)
        : inclusive
          ? findNumber(tokens)
          : null;
    const generic = hasStem(tokens, [
      "заканчива", "закінчу", "дефицит", "нехват", "недостат", "низк", "нізьк",
      "low", "shortage", "runni", "nearly",
    ]);
    if (n) return done({ name: "lowStock", threshold: n.value, inclusive, store: store() });
    if (generic || cmp >= 0 || inclusive)
      return done({ name: "lowStock", threshold: null, inclusive: true, store: store() });
  }

  // ---- стоимость склада ----
  if (has(tokens, "value") && has(tokens, "stock"))
    return done({ name: "stockValue", store: store() });

  // ---- сводка ----
  if (has(tokens, "summary")) {
    const period = parsePeriod(tokens, ctx.now);
    return done({
      name: "summary",
      range: { from: period.from, to: period.to },
      store: store(),
    });
  }
  // ---- «создай отчёт за год» без уточнения: общая сводка за названный период ----
  if (has(tokens, "report")) {
    const period = parsePeriod(tokens, ctx.now);
    return done({
      name: "summary",
      range: { from: period.from, to: period.to },
      store: store(),
    });
  }
  return done(null);
}
