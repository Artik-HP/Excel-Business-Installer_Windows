// Разбор слов запроса: токены, числительные (русский, украинский, английский), сроки и периоды.
// Без внешних словарей: формы слов покрываются основами и списком склонений самых частых чисел.

const APOSTROPHES = /[’ʼ'`´]/g;

/** Нижний регистр, «ё» → «е», без апострофов (п'ять → пять), один пробел между словами. */
export const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(APOSTROPHES, "")
    .replace(/\s+/g, " ")
    .trim();
export const tokenize = (text: string): string[] =>
  normalize(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/** Есть ли слово, начинающееся с одной из основ. */
export const hasStem = (tokens: string[], stems: string[]) =>
  tokens.some((t) => stems.some((s) => t.startsWith(s)));
/** Индекс первого слова, начинающегося с одной из основ; -1 — нет. */
export const indexOfStem = (tokens: string[], stems: string[], from = 0) => {
  for (let i = from; i < tokens.length; i++)
    if (stems.some((s) => tokens[i].startsWith(s))) return i;
  return -1;
};

// ---------- числительные ----------
const forms: [number, string][] = [
  [0, "ноль нуль нуля zero"],
  [1, "один одна одно одну одного одной одному одне one"],
  [2, "два две двух двум двумя дві двох two"],
  [3, "три трех трем тремя трьох three"],
  [4, "четыре четырех четырем чотири чотирьох four"],
  [5, "пять пяти пятью five"],
  [6, "шесть шести шість шести six"],
  [7, "семь семи сім seven"],
  [8, "восемь восьми вісім восьми eight"],
  [9, "девять девяти nine"],
  [10, "десять десяти ten"],
  [11, "одиннадцать одиннадцати одинадцять eleven"],
  [12, "двенадцать двенадцати дванадцять twelve"],
  [13, "тринадцать тринадцати тринадцять thirteen"],
  [14, "четырнадцать четырнадцати чотирнадцять fourteen"],
  [15, "пятнадцать пятнадцати пятнадцять fifteen"],
  [16, "шестнадцать шестнадцати шістнадцять sixteen"],
  [17, "семнадцать семнадцати сімнадцять seventeen"],
  [18, "восемнадцать восемнадцати вісімнадцять eighteen"],
  [19, "девятнадцать девятнадцати девятнадцять nineteen"],
  [20, "двадцать двадцати двадцять twenty"],
  [30, "тридцать тридцати тридцять thirty"],
  [40, "сорок сорока forty"],
  [50, "пятьдесят пятидесяти пятдесят пятдесяти fifty"],
  [60, "шестьдесят шестидесяти шістдесят шістдесяти sixty"],
  [70, "семьдесят семидесяти сімдесят сімдесяти seventy"],
  [80, "восемьдесят восьмидесяти вісімдесят вісімдесяти eighty"],
  [90, "девяносто девяноста девяносто ninety"],
  [100, "сто ста hundred"],
  [200, "двести двухсот двісті двохсот"],
  [300, "триста трехсот триста трьохсот"],
  [400, "четыреста четырехсот чотириста чотирьохсот"],
  [500, "пятьсот пятисот пятсот"],
  [600, "шестьсот шестисот шістсот"],
  [700, "семьсот семисот сімсот"],
  [800, "восемьсот восьмисот вісімсот"],
  [900, "девятьсот девятисот девятсот"],
];
const WORD_VALUE = new Map<string, number>();
for (const [value, list] of forms)
  for (const word of list.split(" ")) WORD_VALUE.set(word, value);
const THOUSAND = ["тысяч", "тисяч", "thousand"];

const rank = (v: number) => (v >= 100 ? 3 : v >= 20 ? 2 : 1);
const digits = /^\d{1,9}$/;

/**
 * Число, начинающееся со слова i: цифры («60») или числительное из нескольких слов
 * («двадцать пять», «сто двадцать», «пять тысяч»). Возвращает значение и число занятых слов.
 */
export function readNumber(
  tokens: string[],
  i: number,
): { value: number; length: number } | null {
  const first = tokens[i];
  if (first === undefined) return null;
  if (digits.test(first)) {
    let value = Number(first);
    let length = 1;
    if (THOUSAND.some((s) => tokens[i + 1]?.startsWith(s))) {
      value *= 1000;
      length = 2;
    }
    return { value, length };
  }
  let total = 0;
  let length = 0;
  let last = 4;
  for (let j = i; j < tokens.length; j++) {
    const v = WORD_VALUE.get(tokens[j]);
    if (v === undefined || rank(v) >= last) break;
    total += v;
    length++;
    last = rank(v);
    // «два» и «две» не складываются со следующими единицами: «две пять» — не число
    if (last === 1 && v >= 1) break;
  }
  if (!length) {
    // «тысяча» без числа — это 1000
    if (THOUSAND.some((s) => first.startsWith(s))) return { value: 1000, length: 1 };
    return null;
  }
  if (tokens[i + length] === "hundred" && total >= 1 && total <= 9) {
    total *= 100;
    length++;
  }
  if (THOUSAND.some((s) => tokens[i + length]?.startsWith(s))) {
    total *= 1000;
    length++;
  }
  return { value: total, length };
}
/** Первое число начиная со слова `from`. */
export function findNumber(
  tokens: string[],
  from = 0,
): { value: number; at: number; length: number } | null {
  for (let i = from; i < tokens.length; i++) {
    const n = readNumber(tokens, i);
    if (n) return { value: n.value, at: i, length: n.length };
  }
  return null;
}

// ---------- сроки и периоды ----------
export type Unit = "day" | "week" | "month" | "quarter" | "year";
export const UNIT_DAYS: Record<Unit, number> = {
  day: 1,
  week: 7,
  month: 30,
  quarter: 90,
  year: 365,
};
/** Слова целиком (короткие и неоднозначные) и основы (длинные, с любыми окончаниями). */
const exactUnits: Record<string, Unit> = {
  день: "day",
  дня: "day",
  дней: "day",
  дни: "day",
  днів: "day",
  дн: "day",
  day: "day",
  days: "day",
  нед: "week",
  мес: "month",
  год: "year",
  года: "year",
  годов: "year",
  году: "year",
  лет: "year",
  рік: "year",
  року: "year",
  роки: "year",
  років: "year",
};
const stemUnits: [string, Unit][] = [
  ["сутк", "day"],
  ["недел", "week"],
  ["тижн", "week"],
  ["тиждень", "week"],
  ["week", "week"],
  ["месяц", "month"],
  ["місяц", "month"],
  ["місяч", "month"],
  ["month", "month"],
  ["квартал", "quarter"],
  ["quarter", "quarter"],
  ["year", "year"],
];
export function unitOf(token: string): Unit | null {
  const exact = exactUnits[token];
  if (exact) return exact;
  for (const [stem, unit] of stemUnits) if (token.startsWith(stem)) return unit;
  return null;
}
const unitToken = unitOf;

/**
 * Срок «N единиц»: «60 дней», «две недели», «3 месяца»; одно слово («месяц», «неделю») — это 1.
 * `from` — с какого слова искать.
 */
export function findDuration(
  tokens: string[],
  from = 0,
): { days: number; end: number } | null {
  if (hasStem(tokens.slice(from), ["полгод", "півроку", "півріч"]))
    return { days: 182, end: tokens.length };
  for (let j = from; j < tokens.length; j++) {
    const unit = unitToken(tokens[j]);
    if (!unit) continue;
    // число должно заканчиваться прямо перед единицей
    for (let k = Math.min(3, j - from); k >= 1; k--) {
      const n = readNumber(tokens, j - k);
      if (n && n.length === k) return { days: n.value * UNIT_DAYS[unit], end: j };
    }
    return { days: UNIT_DAYS[unit], end: j };
  }
  return null;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const dayOf = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
};

/**
 * Период отчёта: «сегодня», «вчера», «этот/прошлый месяц», «этот/прошлый год», «за N дней»,
 * «за месяц» (последние 30 дней, включая сегодня). Ничего не названо — последние 30 дней.
 */
export function parsePeriod(
  tokens: string[],
  now: Date,
): { from: string; to: string; label: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const THIS = ["этот", "этом", "этого", "эту", "текущ", "цей", "цього", "цьому", "поточн", "this", "current"];
  const LAST = ["прошл", "минул", "предыдущ", "попередн", "last", "previous"];
  const at = (stems: string[], units: string[]) => {
    for (let i = 0; i < tokens.length - 1; i++)
      if (
        stems.some((s) => tokens[i].startsWith(s)) &&
        units.some((u) => tokens[i + 1].startsWith(u))
      )
        return true;
    return false;
  };
  const MONTH = ["месяц", "місяц", "month"];
  const YEAR = ["год", "рік", "year"];
  if (hasStem(tokens, ["сегодня", "сьогодні", "today"]))
    return { from: dayOf(today), to: dayOf(today), label: "today" };
  if (hasStem(tokens, ["вчера", "вчора", "yesterday"])) {
    const y = addDays(today, -1);
    return { from: dayOf(y), to: dayOf(y), label: "yesterday" };
  }
  if (at(LAST, MONTH)) {
    const first = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const last = new Date(today.getFullYear(), today.getMonth(), 0);
    return { from: dayOf(first), to: dayOf(last), label: "lastMonth" };
  }
  if (at(THIS, MONTH))
    return {
      from: dayOf(new Date(today.getFullYear(), today.getMonth(), 1)),
      to: dayOf(today),
      label: "thisMonth",
    };
  if (at(LAST, YEAR))
    return {
      from: dayOf(new Date(today.getFullYear() - 1, 0, 1)),
      to: dayOf(new Date(today.getFullYear() - 1, 11, 31)),
      label: "lastYear",
    };
  if (at(THIS, YEAR))
    return {
      from: dayOf(new Date(today.getFullYear(), 0, 1)),
      to: dayOf(today),
      label: "thisYear",
    };
  const d = findDuration(tokens);
  const days = Math.min(Math.max(d?.days ?? 30, 1), 3650);
  return {
    from: dayOf(addDays(today, -(days - 1))),
    to: dayOf(today),
    label: d ? "days" : "default",
  };
}

// ---------- названия из справочников ----------
const sameWord = (query: string, name: string) => {
  if (query === name) return true;
  // склонение: «Альфе» ~ «Альфа» (общее начало, различие в одно-два последних символа)
  if (name.length < 4 || query.length < 4) return false;
  let common = 0;
  while (
    common < query.length &&
    common < name.length &&
    query[common] === name[common]
  )
    common++;
  return common >= name.length - 1 && Math.abs(query.length - name.length) <= 2;
};
/**
 * Название из справочника, упомянутое в запросе: все слова названия должны встретиться (с учётом
 * склонения). Выбирается самое длинное; если таких несколько одинаковой длины — ничего.
 */
export function matchName<T extends { name: string }>(
  tokens: string[],
  items: T[],
): { item: T | null; ambiguous: boolean } {
  let best: T | null = null;
  let bestLen = 0;
  let tie = false;
  for (const item of items) {
    const words = tokenize(item.name);
    if (!words.length || words.join("").length < 3) continue;
    if (!words.every((w) => tokens.some((q) => sameWord(q, w)))) continue;
    const len = words.join("").length;
    if (len > bestLen) {
      best = item;
      bestLen = len;
      tie = false;
    } else if (len === bestLen) tie = true;
  }
  return tie ? { item: null, ambiguous: true } : { item: best, ambiguous: false };
}
