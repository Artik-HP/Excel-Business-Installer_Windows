import type { Intent } from "../../shared/assistant.js";
import type { CondOp, RuleNode } from "../../shared/rules.js";
import type { SmartMoveSpecInput, StrategyInput } from "../../shared/smart-move.js";
import { ledgerColumns } from "../smart-move/ledger-source.js";
import { scaled } from "../numbers.js";
import type { ParseContext, ParseNote } from "./parser.js";
import { findDuration, hasStem, normalize, tokenize } from "./words.js";

// Локальный разбор фраз про умные перемещения без модели (русский, украинский, английский).
// Распознаётся только то, что читается однозначно: магазины, условия по столбцам, правило
// распределения, количества. Всё остальное — отказ с подсказкой, а не догадка. Результат — то же
// задание, что строит конструктор и модель; его проверяет схема и показывает предпросмотр.

export type SmartParse = { intent: Intent | null; notes: ParseNote[] };

const MOVE = ["перемест", "перемісти", "перекин", "распредел", "розподіл", "перераспредел", "перерозподіл", "разнес", "рознес", "перенес", "переніс", "move", "distribut", "redistribut", "transfer"];
const TABLE_WORDS = ["файл", "excel", "эксел", "ексел", "таблиц", "csv", "xlsx", "книг", "sheet", "spreadsheet", "file", "table"];
const UNDO = ["отмен", "скасу", "откат", "відкат", "верни", "поверн", "revert", "undo", "rollback"];
// «операц» намеренно нет: «отмени операцию» может относиться к продаже или приходу, а не к перемещению
const TRANSFER_NOUN = ["перемещ", "переміщ", "transfer", "move", "distribution", "розподіл", "распредел"];
const WHY = ["почему", "чому", "why", "зачем", "обоснуй", "поясни", "объясни", "explain"];
const CHOSE = ["выбр", "обра", "вибр", "chose", "choose", "chosen", "select", "pick", "магазин", "store", "эти", "ці", "these"];
const DECLINE = ["снизил", "упал", "упали", "уменьш", "просел", "просіл", "зменш", "впал", "знизил", "decreas", "drop", "declin", "fell", "падени", "снижени", "зниженн"];
const SALES = ["продаж", "продан", "sales", "реализ", "реаліз"];
const GENERIC = ["магазин", "склад", "точк", "store", "shop", "warehouse", "філі", "филиал"];
const ALL = ["все", "всем", "всех", "всеми", "усі", "всі", "всім", "всіх", "усім", "усіх", "all", "every"];
const OTHERS = ["остальн", "друг", "інш", "other", "rest", "remaining", "решт"];
const CONNECT = ["и", "та", "і", "й", "and", "или", "або", "or"];
const ARTICLES = ["the", "a", "an"];
const NOT_STORE = [
  "тех", "тих", "товар", "позиц", "остатк", "них", "которых", "яких", "этих", "цих", "любых", "штук", "шт", "день", "дней", "дня", "течение",
  "порядке", "порядку", "размере", "первую", "качестве", "том", "этом", "каждом", "кожному", "каждый", "процентах", "долях", "равных",
  "пропорции", "рамках", "пределах", "конце", "начале", "случае", "нужном", "любой", "любом", "виде", "each", "pieces", "units", "order", "total",
];
const LOW = ["низк", "нізьк", "нижч", "найнижч", "минимальн", "мінімальн", "наименьш", "найменш", "меньш", "менш", "слаб", "lowest", "least", "min", "low", "slowest", "worst"];
const HIGH = ["высок", "висок", "максимальн", "наибольш", "найбільш", "больш", "більш", "лучш", "найкращ", "highest", "most", "max", "high", "best", "fastest", "ходов"];

type FieldKey = { canonical: string; key: string; pattern: RegExp };
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Столбец по слову: основа без последних букв («остат» → «остатком»), составные названия целиком. */
const FIELDS: FieldKey[] = ledgerColumns
  .flatMap((c) => [c.name, ...c.aliases].map((n) => ({ canonical: c.name, key: normalize(n) })))
  .filter((f, i, all) => all.findIndex((x) => x.key === f.key && x.canonical === f.canonical) === i)
  .sort((a, b) => b.key.length - a.key.length)
  .map((f) => {
    const single = !f.key.includes(" ") && /^[\p{L}]+$/u.test(f.key);
    const stem = single && f.key.length >= 6 ? f.key.slice(0, f.key.length - 2) : f.key;
    return { ...f, pattern: new RegExp(`(?<![\\p{L}\\p{N}])${escape(stem)}[\\p{L}]*`, "gu") };
  });

const units = (s: string) => scaled(s.replace(",", "."), 3);
const near = (a: number, b: number, n: number) => Math.abs(a - b) <= n;
const startsWith = (w: string, list: string[]) => list.some((s) => w.startsWith(s));

const sameWord = (q: string, w: string) => {
  if (q === w) return true;
  if (w.length < 4 || q.length < 4) return false;
  let c = 0;
  while (c < q.length && c < w.length && q[c] === w[c]) c++;
  return c >= w.length - 1 && Math.abs(q.length - w.length) <= 2;
};

/** Магазины в окне слов: по названию целиком (с учётом склонения), «все», «другие», неизвестные номера. */
function storesIn(words: string[], ctx: ParseContext) {
  const result = { ids: [] as string[], unknown: [] as string[], ambiguous: false, all: false, others: false };
  result.all = words.some((w) => startsWith(w, ALL)) && !words.some((w) => /^\d+$/.test(w));
  result.others = words.some((w) => startsWith(w, OTHERS));
  const byName = new Map<string, string[]>();
  for (const s of ctx.stores) {
    const nameWords = tokenize(s.name);
    if (!nameWords.length || nameWords.every((w) => startsWith(w, GENERIC))) continue;
    if (!nameWords.every((w) => words.some((q) => sameWord(q, w)))) continue;
    const key = normalize(s.name);
    byName.set(key, [...(byName.get(key) ?? []), s.id]);
  }
  for (const ids of byName.values()) {
    if (ids.length > 1) result.ambiguous = true;
    else result.ids.push(ids[0]);
  }
  // «stores 1, 3»: родовое слово любого языка равнозначно «магазин» в названиях вида «Магазин 3»
  const hasNoun = words.some((w) => startsWith(w, GENERIC));
  const covered = new Set(result.ids.flatMap((id) => tokenize(ctx.stores.find((s) => s.id === id)!.name)));
  for (const n of words.filter((w) => /^\d+$/.test(w))) {
    if (covered.has(n)) continue;
    const generic = hasNoun
      ? ctx.stores.filter((s) => {
          const nameWords = tokenize(s.name);
          return nameWords.length === 2 && startsWith(nameWords[0], GENERIC) && nameWords[1] === n;
        })
      : [];
    if (generic.length === 1 && !result.ids.includes(generic[0].id)) result.ids.push(generic[0].id);
    else if (generic.length > 1) result.ambiguous = true;
    else result.unknown.push(n);
  }
  return result;
}

type Window = { words: string[]; start: number; end: number };
/**
 * Слова после маркера, пока они похожи на перечень магазинов: названия, «все», «другие», родовое слово
 * («магазины») и числа после него («1, 3 и 4»). Число не может начинать перечень и не относится к
 * «остальным магазинам»: «по 3 штуки» и «по остальным магазинам: 70%» магазинами не считаются.
 */
function windowAfter(tokens: string[], at: number, ctx: ParseContext): Window {
  const storeWords = [...new Set(ctx.stores.flatMap((s) => tokenize(s.name)))];
  const words: string[] = [];
  let i = at + 1;
  while (i < tokens.length && ARTICLES.includes(tokens[i]) && !words.length) i++;
  const start = i;
  // что допустимо следом: число — после родового слова, числа или союза, стоящего после числа
  let numberOk = false;
  let qualified = false;
  for (; i < tokens.length; i++) {
    const w = tokens[i];
    const isNumber = /^\d+$/.test(w);
    const generic = startsWith(w, GENERIC);
    const ok = isNumber
      ? numberOk
      : CONNECT.includes(w) ||
        generic ||
        startsWith(w, ALL) ||
        startsWith(w, OTHERS) ||
        storeWords.some((x) => !/^\d+$/.test(x) && sameWord(w, x));
    if (!ok) break;
    // «остальные магазины», «все магазины» — не перечень номеров: следующее число к ним не относится
    if (startsWith(w, ALL) || startsWith(w, OTHERS)) qualified = true;
    if (isNumber) numberOk = true;
    else if (generic) numberOk = !qualified;
    else if (!CONNECT.includes(w)) numberOk = false;
    words.push(w);
  }
  // висящий союз в конце окна («… 3 и перемести») к перечню не относится
  while (words.length && CONNECT.includes(words[words.length - 1])) words.pop();
  return { words, start, end: start + words.length };
}

export function parseSmartIntent(text: string, ctx: ParseContext): SmartParse | null {
  const raw = normalize(text);
  const tokens = tokenize(raw);
  if (!tokens.length) return null;
  const notes: ParseNote[] = [];
  const unclear = (detail: string): SmartParse => {
    notes.push({ kind: "smartUnclear", detail });
    return { intent: null, notes };
  };

  if (hasStem(tokens, UNDO) && hasStem(tokens, TRANSFER_NOUN) && !hasStem(tokens, TABLE_WORDS))
    return { intent: { name: "undoSmartMove" }, notes };
  // «почему упали продажи в магазине 2» — вопрос про продажи, а не про выбор магазинов в перемещении
  const sellingDecline = hasStem(tokens, DECLINE) && hasStem(tokens, SALES);
  if (!sellingDecline && hasStem(tokens, WHY) && hasStem(tokens, CHOSE))
    return { intent: { name: "explainSmartMove" }, notes };
  if (sellingDecline) {
    const d = findDuration(tokens);
    const days = Math.min(Math.max(d?.days ?? 30, 1), 3650);
    for (let i = 0; i < tokens.length; i++) {
      if (!["в", "у", "по", "in", "at", "для", "for"].includes(tokens[i])) continue;
      const win = windowAfter(tokens, i, ctx);
      if (!win.words.length) continue;
      const found = storesIn(win.words, ctx);
      if (found.ambiguous) return unclearStore(notes, "ambiguous");
      if (found.unknown.length) return unclearStore(notes, "unknown", found.unknown.join(", "));
      if (found.ids.length === 1) return { intent: { name: "salesDecline", days, store: found.ids[0] }, notes };
    }
    return { intent: { name: "salesDecline", days }, notes };
  }

  if (!hasStem(tokens, MOVE) || hasStem(tokens, TABLE_WORDS)) return null;
  const verb = tokens.findIndex((w) => startsWith(w, MOVE));

  // 1. магазины: «из …» — источники, «в/по/между …» после глагола — получатели, «в магазинах …» до глагола — отбор источников
  const sources: string[] = [],
    targets: string[] = [];
  let sourceAll = false,
    targetOthers = false,
    targetAll = false,
    sourceSeen = false,
    targetSeen = false;
  const used = new Array<boolean>(tokens.length).fill(false);
  const mark = (win: Window) => {
    for (let k = win.start; k < win.end; k++) used[k] = true;
  };
  for (let i = 0; i < tokens.length; i++) {
    const w = tokens[i];
    const isFrom = ["из", "з", "із", "from", "со"].includes(w);
    const isIn = ["в", "во", "у", "на", "in", "at"].includes(w);
    const isTo = ["в", "во", "на", "до", "по", "между", "між", "поміж", "to", "into", "among", "between", "across"].includes(w);
    if (!isFrom && !isIn && !isTo) continue;
    const win = windowAfter(tokens, i, ctx);
    if (!win.words.length) {
      const next = tokens[win.start];
      if (next === undefined || startsWith(next, NOT_STORE)) continue;
      // после «из» неизвестное слово — вероятно, незнакомый магазин; после «в/на» — только если оно названо с заглавной или в кавычках
      const original = text.split(/\s+/).find((x) => normalize(x).replace(/[^\p{L}\p{N}]/gu, "") === next) ?? next;
      const quote = [...text.matchAll(/[«"“„]([^«»"”“„]{1,150})[»"”]/gu)].find((m) => normalize(m[1]).startsWith(next));
      const proper = Boolean(quote) || /^[A-ZА-ЯІЇЄҐ]/u.test(original.replace(/^[^\p{L}]+/u, ""));
      if (isFrom || proper) return unclearStore(notes, "unknown", quote ? quote[1].trim() : original.replace(/[«»"“”„,.;]/g, ""));
      continue;
    }
    // «в 2 магазина с самыми низкими продажами» — это число получателей, а не «магазин 2»
    if (/^\d+$/.test(win.words[0]) && win.words[1] && startsWith(win.words[1], GENERIC) && tokens[win.end]?.match(/^(?:с|з|with)$/)) continue;
    const found = storesIn(win.words, ctx);
    if (found.ambiguous) return unclearStore(notes, "ambiguous");
    if (found.unknown.length) return unclearStore(notes, "unknown", found.unknown.join(", "));
    const noun = win.words.some((x) => startsWith(x, GENERIC));
    if (!found.ids.length && !found.all && !found.others && !noun) continue;
    const role: "source" | "target" = isFrom ? "source" : i < verb ? "source" : isTo ? "target" : "source";
    mark(win);
    if (role === "source") {
      sourceSeen = true;
      sourceAll ||= found.all;
      sources.push(...found.ids);
    } else {
      targetSeen = true;
      targetOthers ||= found.others;
      targetAll ||= found.all;
      targets.push(...found.ids);
    }
    i = win.end - 1;
  }
  if (sourceSeen && !sources.length && !sourceAll) return unclear(text.slice(0, 80));
  if (targetSeen && !targets.length && !targetAll && !targetOthers) return unclear(text.slice(0, 80));

  // 2. условия по столбцам и категории
  const conditions = parseConditions(raw, ctx, notes);
  if (conditions === "bad") return { intent: null, notes };
  // 3. правило распределения
  const strategy = parseStrategy(raw, tokens, notes);
  if (strategy === "bad") return { intent: null, notes };
  // 4. количества, ограничения и период
  const limits = parseLimits(raw);
  if (limits === "bad") return unclear(text.slice(0, 80));
  const dur = /(?:^|\s)(?:за|for|last|последн[\p{L}\p{N}_]*|останн[\p{L}\p{N}_]*)\s/u.test(raw) ? findDuration(tokens) : null;
  if (dur) {
    const before = tokens[dur.end - 1];
    if (before && /^\d+$/.test(before)) used[dur.end - 1] = true;
    const prev = tokens[dur.end - 2];
    if (prev && /^\d+$/.test(prev) && dur.end - 2 >= 0) used[dur.end - 2] = true;
  }

  // Число, которое не удалось отнести ни к магазинам, ни к условию, ни к ограничению, — повод не угадывать.
  const consumed = new Set<string>([...limits.numbers, ...(conditions?.numbers ?? []), ...(strategy?.numbers ?? [])]);
  const leftover = tokens.filter((w, k) => /^\d+$/.test(w) && !used[k] && !consumed.has(w));
  if (leftover.length) return unclear(leftover.join(" "));

  const scope = (ids: string[], all: boolean): NonNullable<SmartMoveSpecInput["sources"]> =>
    all || !ids.length ? { mode: "all" } : { mode: "only", stores: [...new Set(ids)] };
  if (!sourceSeen && !targetSeen && !conditions && !strategy && !limits.any) return null;
  const spec: SmartMoveSpecInput = {
    sources: scope(sources, sourceAll),
    targets: targetOthers && !targets.length ? { mode: "all" } : scope(targets, targetAll),
    ...(conditions ? { filter: conditions.rule } : {}),
    ...(dur ? { period: { days: Math.min(Math.max(dur.days, 1), 3650) } } : {}),
    quantity: limits.quantity,
    constraints: limits.constraints,
    strategy: strategy?.strategy ?? { preset: "equal" },
    storeParams: {},
  };
  return { intent: { name: "smartMove", spec: spec as never }, notes };
}

function unclearStore(notes: ParseNote[], kind: "unknown" | "ambiguous", name = ""): SmartParse {
  notes.push(kind === "ambiguous" ? { kind: "storeAmbiguous" } : { kind: "storeUnknown", name });
  return { intent: null, notes };
}

// ---------- условия по столбцам ----------
type Parsed = { rule: RuleNode; numbers: string[] } | null;
const COLUMN_WORD = String.raw`(?:столб[\p{L}\p{N}_]*|колон[\p{L}\p{N}_]*|яче[\p{L}\p{N}_]*|cell|column|стовп[\p{L}\p{N}_]*|клітин[\p{L}\p{N}_]*)`;
const EMPTY_AFTER = new RegExp(String.raw`^(?:\s*${COLUMN_WORD})*\s*(?:пуст[\p{L}\p{N}_]*|порожн[\p{L}\p{N}_]*|empty|blank)`, "u");
const NOT_EMPTY_AFTER = new RegExp(String.raw`^(?:\s*${COLUMN_WORD})*\s*(?:не\s+пуст[\p{L}\p{N}_]*|не\s+порожн[\p{L}\p{N}_]*|заполнен[\p{L}\p{N}_]*|заповнен[\p{L}\p{N}_]*|есть|є|not\s+empty|filled)`, "u");
const EMPTY_BEFORE = new RegExp(String.raw`(?:пуст[\p{L}\p{N}_]*|порожн[\p{L}\p{N}_]*|empty|blank)\s+(?:${COLUMN_WORD}\s+)*$`, "u");
const NOT_EMPTY_BEFORE = new RegExp(String.raw`(?:не\s+пуст[\p{L}\p{N}_]*|не\s+порожн[\p{L}\p{N}_]*|заполненн[\p{L}\p{N}_]*|заповнен[\p{L}\p{N}_]*|not\s+empty|filled)\s+(?:${COLUMN_WORD}\s+)*$`, "u");
const NUM = String.raw`(-?\d+(?:[.,]\d+)?)`;
const OPS: [RegExp, CondOp][] = [
  [new RegExp(String.raw`^\s*(?:не\s+меньше|не\s+менее|не\s+менш[\p{L}\p{N}_]*|не\s+ниже|>=|≥|at\s+least|от)\s*${NUM}`, "u"), "gte"],
  [new RegExp(String.raw`^\s*(?:не\s+больше|не\s+более|не\s+більш[\p{L}\p{N}_]*|не\s+выше|<=|≤|at\s+most|up\s+to|до)\s*${NUM}`, "u"), "lte"],
  [new RegExp(String.raw`^\s*(?:меньше|менее|менш[\p{L}\p{N}_]*|ниже|нижч[\p{L}\p{N}_]*|<|less\s+than|below|under|fewer\s+than)\s*${NUM}`, "u"), "lt"],
  [new RegExp(String.raw`^\s*(?:больше|более|більш[\p{L}\p{N}_]*|выше|вищ[\p{L}\p{N}_]*|>|more\s+than|above|over|greater\s+than|превышает)\s*${NUM}`, "u"), "gt"],
  [new RegExp(String.raw`^\s*(?:не\s+(?:рав(?:ен|на|но|ны|н[\p{L}\p{N}_]*))|!=|≠|not\s+equal[\p{L}\p{N}_]*)\s*${NUM}`, "u"), "ne"],
  [new RegExp(String.raw`^\s*(?:(?:рав(?:ен|на|но|ны|н[\p{L}\p{N}_]*))|дорівню[\p{L}\p{N}_]*|==|=|is|equals?)\s*${NUM}`, "u"), "eq"],
];

function parseConditions(raw: string, ctx: ParseContext, notes: ParseNote[]): Parsed | "bad" {
  const found: { at: number; rule: RuleNode; numbers: string[] }[] = [];
  const taken: [number, number][] = [];
  for (const f of FIELDS) {
    f.pattern.lastIndex = 0;
    for (let m = f.pattern.exec(raw); m; m = f.pattern.exec(raw)) {
      const at = m.index,
        end = at + m[0].length;
      if (taken.some(([a, b]) => at < b && end > a)) continue;
      const tail = raw.slice(end, end + 70);
      const head = raw.slice(Math.max(0, at - 40), at);
      let rule: RuleNode | null = null;
      const numbers: string[] = [];
      if (NOT_EMPTY_AFTER.test(tail) || NOT_EMPTY_BEFORE.test(head)) rule = { type: "cond", field: f.canonical, op: "notEmpty" };
      else if (EMPTY_AFTER.test(tail) || EMPTY_BEFORE.test(head)) rule = { type: "cond", field: f.canonical, op: "empty" };
      else {
        for (const [re, op] of OPS) {
          const hit = re.exec(tail);
          if (hit) {
            rule = { type: "cond", field: f.canonical, op, value: hit[1].replace(",", ".") };
            numbers.push(...hit[1].replace("-", "").split(/[.,]/));
            break;
          }
        }
        if (!rule && /^(?:\s*(?:(?:рав(?:ен|на|но|ны|н[\p{L}\p{N}_]*))|=|is))?\s*(?:нул[\p{L}\p{N}_]+|ноль|zero)/u.test(tail)) rule = { type: "cond", field: f.canonical, op: "eq", value: "0" };
        else if (!rule && /^\s*(?:отрицательн[\p{L}\p{N}_]*|negative|від'ємн[\p{L}\p{N}_]*)/u.test(tail)) rule = { type: "cond", field: f.canonical, op: "lt", value: "0" };
        else if (!rule && /(?:нулев[\p{L}\p{N}_]+|нульов[\p{L}\p{N}_]+|zero)\s+$/u.test(head)) rule = { type: "cond", field: f.canonical, op: "eq", value: "0" };
      }
      if (!rule) continue;
      taken.push([at, end]);
      found.push({ at, rule, numbers });
    }
  }
  // категория: «категории Чай», «category "Tea"» — только из справочника, чтобы текст не стал условием
  const wanted = [...raw.matchAll(/(?:категори[\p{L}\p{N}_]*|category|група|группа)\s+[«"“]?([\p{L}\p{N}][\p{L}\p{N} \-]{0,60})/gu)];
  for (const m of wanted) {
    const phrase = m[1].trim();
    const hit = ctx.categories.find((c) => {
      const words = tokenize(c);
      return words.length > 0 && normalize(phrase).startsWith(normalize(c)) && words.length > 0;
    });
    if (!hit) {
      notes.push({ kind: "smartUnclear", detail: phrase.split(" ")[0] });
      return "bad";
    }
    found.push({ at: m.index!, rule: { type: "cond", field: "Категория", op: "eq", value: hit }, numbers: [] });
  }
  found.sort((a, b) => a.at - b.at);
  if (!found.length) return null;
  const connectors: string[] = [];
  for (let k = 1; k < found.length; k++)
    connectors.push(/(?:^|\s)(?:или|або|or)(?:\s|$)/u.test(raw.slice(found[k - 1].at, found[k].at)) ? "or" : "and");
  if (new Set(connectors).size > 1) {
    notes.push({ kind: "smartUnclear", detail: "и / или" });
    return "bad";
  }
  const rules = found.map((c) => c.rule);
  const rule: RuleNode =
    rules.length === 1 ? rules[0] : { type: "group", op: (connectors[0] ?? "and") as "and" | "or", rules };
  return { rule, numbers: found.flatMap((c) => c.numbers) };
}

// ---------- правило распределения ----------
type StrategyParse = { strategy: StrategyInput; numbers: string[] } | null;
function leafByWords(words: string[]): StrategyInput | null | "needTarget" {
  const has = (list: string[]) => words.some((w) => startsWith(w, list));
  const salesAt = words.findIndex((w) => startsWith(w, SALES));
  const stockAt = words.findIndex((w) => startsWith(w, ["остатк", "остаток", "залишк", "запас", "stock"]));
  const lowNear = (at: number) => at >= 0 && words.some((w, k) => startsWith(w, LOW) && near(k, at, 5));
  const highNear = (at: number) => at >= 0 && words.some((w, k) => startsWith(w, HIGH) && near(k, at, 5));
  if (words.some((w) => w.startsWith("пропорц") || w === "proportional" || w === "proportionally") && salesAt >= 0) return { preset: "proportionalSales" };
  if (has(["поровну", "порівну", "равномерно", "рівномірно", "одинаково", "evenly", "equally"])) return { preset: "equal" };
  if (has(["оборачиваем", "оборотн", "turnover"])) return { preset: "turnover" };
  if (has(["прогноз", "forecast", "demand"])) return { preset: "forecastDemand" };
  if (has(["дефицит", "нехват", "недостач", "shortfall", "deficit"])) return "needTarget";
  if (lowNear(salesAt)) return { preset: "lowestSales" };
  if (highNear(salesAt)) return { preset: "highestSales" };
  if (lowNear(stockAt)) return { preset: "lowestStock" };
  return null;
}
function parseStrategy(raw: string, tokens: string[], notes: ParseNote[]): StrategyParse | "bad" {
  // составная: «70% по минимальным остаткам, остальные 30% пропорционально продажам»
  const pct = [...raw.matchAll(/(\d{1,2})\s*%/g)];
  if (pct.length >= 2) {
    const parts: { share: number; strategy: StrategyInput }[] = [];
    for (let k = 0; k < pct.length; k++) {
      const clause = raw.slice(pct[k].index! + pct[k][0].length, pct[k + 1]?.index ?? raw.length);
      const leaf = leafByWords(tokenize(clause));
      if (!leaf || leaf === "needTarget") {
        notes.push({ kind: "smartUnclear", detail: pct[k][0] });
        return "bad";
      }
      parts.push({ share: Number(pct[k][1]), strategy: leaf });
    }
    if (parts.reduce((n, p) => n + p.share, 0) !== 100) {
      notes.push({ kind: "smartUnclear", detail: parts.map((p) => p.share + "%").join(" + ") });
      return "bad";
    }
    return { strategy: { kind: "split", parts } as StrategyInput, numbers: parts.map((p) => String(p.share)) };
  }
  const leaf = leafByWords(tokens);
  if (leaf === "needTarget") {
    notes.push({ kind: "smartUnclear", detail: "deficit" });
    return "bad";
  }
  return leaf ? { strategy: leaf, numbers: [] } : null;
}

// ---------- количества и ограничения ----------
type Limits = {
  quantity: NonNullable<SmartMoveSpecInput["quantity"]>;
  constraints: NonNullable<SmartMoveSpecInput["constraints"]>;
  numbers: string[];
  any: boolean;
};
function parseLimits(raw: string): Limits | "bad" {
  const constraints: NonNullable<SmartMoveSpecInput["constraints"]> = {};
  const numbers: string[] = [];
  let quantity: Limits["quantity"] = { mode: "all" };
  let any = false;
  const grab = (m: RegExpExecArray | null) => {
    if (!m) return undefined;
    any = true;
    numbers.push(...m[1].replace("-", "").split(/[.,]/));
    return m[1].replace(",", ".");
  };
  const unit = String.raw`(?:\s*(?:шт[\p{L}\p{N}_]*|единиц[\p{L}\p{N}_]*|одиниц[\p{L}\p{N}_]*|pcs|pieces|units|ед[\p{L}\p{N}_]*|кг|kg|л|l))?`;
  const keep =
    grab(new RegExp(String.raw`(?:остав[\p{L}\p{N}_]*|залиш[\p{L}\p{N}_]*|keep|leave|сохран[\p{L}\p{N}_]*|збере[\p{L}\p{N}_]*)\s+(?:минимум\s+|мінімум\s+|не\s+менее\s+|не\s+менше\s+|at\s+least\s+|min(?:imum)?\s+)?${NUM}${unit}`, "u").exec(raw)) ??
    grab(new RegExp(String.raw`(?:минимальн[\p{L}\p{N}_]+|мінімальн[\p{L}\p{N}_]+)\s+(?:запас|остаток|залишок)\s+${NUM}`, "u").exec(raw));
  if (keep) constraints.keepMin = units(keep);
  const fixed = grab(new RegExp(String.raw`(?:^|\s)по\s+${NUM}${unit}(?:\s+(?:каждо[\p{L}\p{N}_]+|кожн[\p{L}\p{N}_]+|each))?`, "u").exec(raw));
  if (fixed) quantity = { mode: "fixed", qty: units(fixed) };
  const percent = /(?<!\d)(\d{1,3})\s*%\s*(?:от\s+|від\s+|of\s+)?(?:остатк[\p{L}\p{N}_]*|залишк[\p{L}\p{N}_]*|stock|товар[\p{L}\p{N}_]*)/u.exec(raw);
  if (percent) {
    const p = Number(percent[1]);
    if (p < 1 || p > 100) return "bad";
    quantity = { mode: "percent", percent: p };
    numbers.push(percent[1]);
    any = true;
  }
  const target = grab(new RegExp(String.raw`(?:пополн[\p{L}\p{N}_]*|поповн[\p{L}\p{N}_]*|довед[\p{L}\p{N}_]*|довест[\p{L}\p{N}_]*|заполн[\p{L}\p{N}_]*|refill|fill|целев[\p{L}\p{N}_]+\s+запас[\p{L}\p{N}_]*|цільов[\p{L}\p{N}_]+\s+запас[\p{L}\p{N}_]*)\s*(?:до\s+|up\s+to\s+|уровня\s+|рівня\s+)?${NUM}`, "u").exec(raw));
  if (target) constraints.targetStock = units(target);
  const max = grab(new RegExp(String.raw`(?:не\s+более|не\s+больше|не\s+більш[\p{L}\p{N}_]*|максимум|at\s+most|max)\s+${NUM}${unit}\s+(?:в|у|на|in|at)\s+(?:каждом|кожному|каждой|получател[\p{L}\p{N}_]*|одержувач[\p{L}\p{N}_]*|each|магазин[\p{L}\p{N}_]*)`, "u").exec(raw));
  if (max) constraints.maxAtTarget = units(max);
  const batch = grab(new RegExp(String.raw`(?:минимальн[\p{L}\p{N}_]+\s+парти[\p{L}\p{N}_]*|мінімальн[\p{L}\p{N}_]+\s+парті[\p{L}\p{N}_]*|парти[\p{L}\p{N}_]+\s+не\s+меньше|min(?:imum)?\s+batch)\s*${NUM}`, "u").exec(raw));
  if (batch) constraints.minBatch = units(batch);
  const pack = grab(new RegExp(String.raw`(?:кратн[\p{L}\p{N}_]+|multiples?\s+of|упаковк[\p{L}\p{N}_]+\s+по|пакуван[\p{L}\p{N}_]+\s+по)\s*(?:на\s+)?${NUM}`, "u").exec(raw));
  if (pack) constraints.pack = units(pack);
  const top = new RegExp(String.raw`(?:только\s+|лише\s+|тільки\s+|не\s+более\s+|не\s+больше\s+|maximum\s+|at\s+most\s+)?(?:в\s+|у\s+|in\s+|to\s+|для\s+)?(\d{1,3})\s+(?:магазин[\p{L}\p{N}_]*|получател[\p{L}\p{N}_]*|одержувач[\p{L}\p{N}_]*|stores?|recipients?|точ[\p{L}\p{N}_]*)\s+(?:с\s+|з\s+|with\s+)`, "u").exec(raw);
  if (top) {
    constraints.maxRecipients = Number(top[1]);
    numbers.push(top[1]);
    any = true;
  }
  return { quantity, constraints, numbers, any };
}
