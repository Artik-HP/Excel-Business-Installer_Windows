// Нормализация и меры сходства для сопоставления столбцов и товаров.
// Все функции чистые и детерминированные: один и тот же ввод — один и тот же результат.

/** Базовая свёртка текста: NFKC, нижний регистр, «ё»→«е», пробелы схлопнуты. */
export function fold(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[\s  ]+/g, " ")
    .trim();
}
/** Ключ для сравнения артикулов: без регистра и разделителей « -_./\», ведущие нули сохраняются. */
export function normalizeKey(value: string): string {
  return fold(value).replace(/[\s\-_./\\]+/g, "");
}
/** Штрихкод в каноническом виде GTIN-14 (цифры, дополнены нулями слева) — для сравнения UPC/EAN. */
export function normalizeBarcode(value: string): string | null {
  const digits = value.replace(/[\s-]/g, "");
  if (!/^\d{8,14}$/.test(digits)) return null;
  return digits.padStart(14, "0");
}
const STOP_WORDS = new Set([
  "для",
  "и",
  "в",
  "с",
  "на",
  "по",
  "из",
  "the",
  "of",
  "and",
  "шт",
  "уп",
  "упак",
]);
const UNIT_FACTORS: Record<string, [string, number]> = {
  мл: ["л", 0.001],
  ml: ["л", 0.001],
  л: ["л", 1],
  l: ["л", 1],
  г: ["кг", 0.001],
  гр: ["кг", 0.001],
  g: ["кг", 0.001],
  кг: ["кг", 1],
  kg: ["кг", 1],
  мм: ["м", 0.001],
  см: ["м", 0.01],
  м: ["м", 1],
  mm: ["м", 0.001],
  cm: ["м", 0.01],
  m: ["м", 1],
};
export type NameKey = {
  /** Слова без стоп-слов и единиц измерения. */
  tokens: string[];
  /** Числовые характеристики с единицами в базовых величинах: «0,5л» → «0.5л», «500мл» → «0.5л». */
  quantities: string[];
  /** Прочие числа (модель, размер, количество в упаковке). */
  numbers: string[];
};
/** Разбор названия товара на слова и измеримые характеристики. */
export function nameKey(value: string): NameKey {
  let text = fold(value).replace(/(\d),(\d)/g, "$1.$2");
  const quantities: string[] = [];
  text = text.replace(
    /(\d+(?:\.\d+)?)\s*(мл|ml|л|l|гр|г|g|кг|kg|мм|mm|см|cm|м|m)(?![\p{L}\p{N}])/gu,
    (_m, n: string, unit: string) => {
      const [base, factor] = UNIT_FACTORS[unit];
      const amount = Number((Number(n) * factor).toPrecision(12));
      quantities.push(`${amount}${base}`);
      return " ";
    },
  );
  const numbers: string[] = [];
  text = text.replace(/\d+(?:\.\d+)?/g, (n) => {
    numbers.push(String(Number(n)));
    return " ";
  });
  const tokens = text
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t && !STOP_WORDS.has(t));
  return { tokens, quantities: quantities.sort(), numbers: numbers.sort() };
}

export function levenshtein(a: string, b: string, limit = Infinity): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let min = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      cur.push(v);
      if (v < min) min = v;
    }
    if (min > limit) return limit + 1;
    prev = cur;
  }
  return prev[b.length];
}
/** Нормированное сходство 0..1 по Левенштейну. */
export function levenshteinSimilarity(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  return max === 0 ? 1 : 1 - levenshtein(a, b) / max;
}
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const window = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = new Array<boolean>(a.length).fill(false);
  const bm = new Array<boolean>(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const from = Math.max(0, i - window);
    const to = Math.min(b.length - 1, i + window);
    for (let j = from; j <= to; j++) {
      if (!bm[j] && a[i] === b[j]) {
        am[i] = bm[j] = true;
        matches++;
        break;
      }
    }
  }
  if (!matches) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!am[i]) continue;
    while (!bm[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }
  const t = transpositions / 2;
  const jaro =
    (matches / a.length + matches / b.length + (matches - t) / matches) / 3;
  let prefix = 0;
  while (prefix < Math.min(4, a.length, b.length) && a[prefix] === b[prefix])
    prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}
/** Сходство множеств слов (Dice) с допуском опечаток: слово засчитывается, если похоже ≥ 0.85. */
export function tokenSimilarity(a: string[], b: string[]): number {
  if (!a.length && !b.length) return 1;
  if (!a.length || !b.length) return 0;
  const used = new Array<boolean>(b.length).fill(false);
  let score = 0;
  for (const x of a) {
    let best = 0;
    let at = -1;
    for (let j = 0; j < b.length; j++) {
      if (used[j]) continue;
      // Сокращения («пак.» / «пакетиков», «мол» / «молоко»): общий префикс ≥ 3 букв считается совпадением.
      const prefix =
        Math.min(x.length, b[j].length) >= 3 &&
        (x.startsWith(b[j]) || b[j].startsWith(x));
      const s = x === b[j] ? 1 : prefix ? 0.9 : jaroWinkler(x, b[j]);
      if (s > best) {
        best = s;
        at = j;
      }
    }
    if (best >= 0.85 && at >= 0) {
      used[at] = true;
      score += best;
    }
  }
  return (2 * score) / (a.length + b.length);
}
