import type { LeafStrategy, Metric } from "../../shared/smart-move.js";
import { allocate } from "../trading/planner.js";

// Распределение количества одного артикула между получателями. Всё целочисленно и
// детерминированно: одинаковые входные данные и правила дают одинаковый результат.

export type Cand = {
  /** Ключ магазина и порядок «при равенстве». */
  store: string;
  name: string;
  tie: string;
  /** Ёмкость в единицах шага (упаковки). */
  cap: number;
  /** Показатели: ключ → значение; null — данных нет. */
  values: Map<string, number | null>;
  flags: Set<string>;
};
export type Fill = "sequential" | "spread";
export type LeafResult = {
  /** Получатели в порядке стратегии и количество каждому (единицы шага). */
  ordered: Cand[];
  units: number[];
  kind: "sequential" | "spread" | "proportional" | "equal";
};

export const metricKey = (m: Metric) =>
  typeof m === "string" ? m : "field:" + m.field;
export const NO_LIMIT = Number.MAX_SAFE_INTEGER;

const compareTie = (a: Cand, b: Cand) =>
  a.tie < b.tie ? -1 : a.tie > b.tie ? 1 : a.store < b.store ? -1 : a.store > b.store ? 1 : 0;

/** Сравнение по показателю: известные значения раньше неизвестных при любом направлении. */
function byMetric(
  a: number | null,
  b: number | null,
  dir: "asc" | "desc",
): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  if (a === b) return 0;
  return (a < b ? -1 : 1) * (dir === "asc" ? 1 : -1);
}

export function orderRanked(
  cands: Cand[],
  keys: { metric: Metric; dir: "asc" | "desc" }[],
): Cand[] {
  return [...cands].sort((a, b) => {
    for (const k of keys) {
      const id = metricKey(k.metric);
      const c = byMetric(a.values.get(id) ?? null, b.values.get(id) ?? null, k.dir);
      if (c) return c;
    }
    return compareTie(a, b);
  });
}

/** Оценка 0..1 по нескольким показателям: min–max нормализация среди получателей артикула. */
export function blendScores(
  cands: Cand[],
  parts: { metric: Metric; dir: "asc" | "desc"; weight: number }[],
): Map<Cand, number> {
  const total = parts.reduce((n, p) => n + p.weight, 0);
  const result = new Map<Cand, number>(cands.map((c) => [c, 0]));
  for (const p of parts) {
    const id = metricKey(p.metric);
    const known = cands
      .map((c) => c.values.get(id) ?? null)
      .filter((v): v is number => v !== null);
    const min = Math.min(...known),
      max = Math.max(...known);
    for (const c of cands) {
      const v = c.values.get(id) ?? null;
      // Неизвестное значение получает худшую оценку по этому показателю.
      const norm =
        v === null || !known.length
          ? 0
          : max === min
            ? 0.5
            : p.dir === "desc"
              ? (v - min) / (max - min)
              : (max - v) / (max - min);
      result.set(c, (result.get(c) ?? 0) + (norm * p.weight) / total);
    }
  }
  // Округление убирает «шум» двойной точности: порядок не зависит от последнего знака.
  for (const [c, v] of result) result.set(c, Math.round(v * 1e9) / 1e9);
  return result;
}

/**
 * Делёж без превышения ёмкости; доли меньше минимальной партии снимаются, а освободившееся
 * количество перераспределяется между остальными. Худшим считается меньший вес, затем последний в порядке.
 */
export function weightedUnits(
  total: number,
  caps: number[],
  weights: number[],
  minUnits: number,
): number[] {
  const active = caps.map(() => true);
  for (let guard = 0; guard <= caps.length; guard++) {
    const effective = caps.map((cap, i) => (active[i] ? Math.min(cap, total) : 0));
    const units = allocate(total, effective, weights);
    const bad = units
      .map((v, i) => ({ v, i }))
      .filter(({ v }) => v > 0 && v < minUnits);
    if (!bad.length) return units;
    bad.sort((a, b) => weights[a.i] - weights[b.i] || b.i - a.i);
    active[bad[0].i] = false;
  }
  return caps.map(() => 0);
}

/** Последовательное заполнение: лучший по порядку получает до своей ёмкости, затем следующий. */
export function sequentialUnits(
  total: number,
  caps: number[],
  minUnits: number,
): number[] {
  let remaining = total;
  return caps.map((cap) => {
    const q = Math.min(remaining, cap);
    if (q <= 0 || q < minUnits) return 0;
    remaining -= q;
    return q;
  });
}

const metricValue = (c: Cand, m: Metric) => c.values.get(metricKey(m)) ?? null;
/** Исходный вес: отрицательное и неизвестное — 0. Масштаб общий для всех получателей. */
export function weightOf(c: Cand, m: Metric): number {
  const v = metricValue(c, m);
  if (v === null || !Number.isFinite(v) || v <= 0) return 0;
  return v;
}

/** Порядок получателей по базовой стратегии: его же используют отбор «первые N» и объяснения. */
export function orderLeaf(cands: Cand[], leaf: LeafStrategy): Cand[] {
  switch (leaf.kind) {
    case "equal":
      return [...cands].sort(compareTie);
    case "proportional":
      return [...cands].sort(
        (a, b) => weightOf(b, leaf.metric) - weightOf(a, leaf.metric) || compareTie(a, b),
      );
    case "ranked":
      return orderRanked(cands, leaf.keys);
    case "blend": {
      const score = blendScores(cands, leaf.parts);
      return [...cands].sort((a, b) => score.get(b)! - score.get(a)! || compareTie(a, b));
    }
  }
}

/** Базовая стратегия на подготовленных получателях (ёмкости уже посчитаны). */
export function runLeaf(
  total: number,
  cands: Cand[],
  leaf: LeafStrategy,
  minUnits: number,
  finite: boolean,
): LeafResult {
  const ordered = orderLeaf(cands, leaf);
  if (leaf.kind === "equal")
    return {
      ordered,
      units: weightedUnits(total, ordered.map((c) => c.cap), ordered.map(() => 1), minUnits),
      kind: "spread",
    };
  if (leaf.kind === "proportional") {
    const weights = ordered.map((c) => weightOf(c, leaf.metric));
    const largest = weights.reduce((max, v) => Math.max(max, v), 0);
    // A common normalization preserves integer/fractional ratios and avoids
    // per-recipient clipping of large metrics. allocate uses integer BigInt math.
    const scaled = weights.map(v => largest ? Math.round((v / largest) * 1e12) : 0);
    return {
      ordered,
      units: weightedUnits(
        total,
        ordered.map((c) => c.cap),
        scaled,
        minUnits,
      ),
      kind: "proportional",
    };
  }
  const mode: Fill =
    leaf.fill === "sequential" ? "sequential" : leaf.fill === "spread" ? "spread" : finite ? "sequential" : "spread";
  const caps = ordered.map((c) => c.cap);
  return {
    ordered,
    units:
      mode === "sequential"
        ? sequentialUnits(total, caps, minUnits)
        : weightedUnits(total, caps, ordered.map(() => 1), minUnits),
    kind: mode,
  };
}
