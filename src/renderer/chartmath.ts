// Расчёты для диаграмм без привязки к DOM: «красивая» шкала, ширина подписей оси, свёртка «прочего».
export type Point = { label: string; value: number };
export type Scale = { min: number; max: number; ticks: number[] };

/** Шаг из ряда 1, 2, 5 × 10ⁿ, при котором на диапазон приходится около `count` делений. */
export function niceStep(range: number, count: number): number {
  const raw = range / count;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * exp;
}

/**
 * Шкала оси значений; нуль всегда входит в неё. Значения — целые единицы учёта (копейки, тысячные
 * доли, штуки), поэтому шаг не меньше единицы: иначе подписи вроде «0,5 шт.» после округления
 * повторялись бы.
 */
export function niceScale(min: number, max: number, count = 4): Scale {
  const lo = Math.min(min, 0);
  let hi = Math.max(max, 0);
  if (hi === lo) hi = lo + 1;
  const step = Math.max(1, niceStep(hi - lo, count));
  const first = Math.floor(lo / step) * step;
  const last = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = first; v <= last + step / 2; v += step)
    ticks.push(Math.round(v));
  return { min: first, max: last, ticks };
}

/** Ширина поля под подписи оси значений (≈ 6,2 на знак при кегле 11) с запасом, чтобы они не обрезались. */
export function axisPad(labels: string[], min = 44, max = 150): number {
  const longest = labels.reduce((n, l) => Math.max(n, l.length), 0);
  return Math.min(max, Math.max(min, Math.ceil(longest * 6.2 + 12)));
}

/**
 * Оставляет `max − 1` крупнейших положительных значений, остальное сворачивает в одну строку
 * «прочее»: доли на кольце считаются от целого, а не от показанной части.
 */
export function topWithOther(
  items: Point[],
  max: number,
  other: string,
): Point[] {
  const sorted = items
    .filter((i) => i.value > 0)
    .sort((a, b) => b.value - a.value);
  if (sorted.length <= max) return sorted;
  const rest = sorted.slice(max - 1).reduce((sum, i) => sum + i.value, 0);
  return [...sorted.slice(0, max - 1), { label: other, value: rest }];
}
