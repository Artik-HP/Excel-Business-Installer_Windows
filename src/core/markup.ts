import { mulDiv } from "./numbers.js";
import type { Rounding } from "../shared/pricelist.js";

// Наценка и округление розничных цен. Чистые функции; деньги — целые копейки, проценты — сотые
// доли процента (25,00 % = 2500), поэтому расчёт точный, без чисел с плавающей точкой.

/** Ближайшая цена с заданным окончанием в копейках (…99, …90); при равенстве — большая. */
function ending(kopecks: number, tail: number): number {
  const base = Math.floor(kopecks / 100) * 100;
  const down = kopecks >= base + tail ? base + tail : base - 100 + tail;
  const up = kopecks <= base + tail ? base + tail : base + 100 + tail;
  if (down <= 0) return up;
  return kopecks - down < up - kopecks ? down : up;
}

/**
 * Округление розничной цены: до шага (половина — вверх) или до ближайшего окончания .99 / .90.
 * Положительная цена не округляется до нуля: меньше одного шага она поднимается до шага.
 */
export function roundPrice(kopecks: number, rounding: Rounding): number {
  if (kopecks <= 0) return 0;
  const nearest = (step: number) =>
    Math.max(step, Math.floor((kopecks + step / 2) / step) * step);
  switch (rounding) {
    case "none":
      return kopecks;
    case "0.10":
      return nearest(10);
    case "1":
      return nearest(100);
    case "5":
      return nearest(500);
    case "10":
      return nearest(1000);
    case "end99":
      return ending(kopecks, 99);
    case "end90":
      return ending(kopecks, 90);
  }
}

/** Розничная цена по закупочной: cost × (1 + наценка) с округлением. */
export function applyMarkup(
  cost: number,
  basisPoints: number,
  rounding: Rounding,
): number {
  if (cost <= 0) return 0;
  return roundPrice(mulDiv(cost, 10000 + basisPoints, 10000), rounding);
}

export type MarkupRule = {
  scope: "all" | "supplier" | "category" | "product";
  target: string;
  percent: number;
  rounding: Rounding;
};
/**
 * Правило для товара: самое конкретное побеждает — товар, затем категория, затем поставщик,
 * затем общее правило.
 */
export function resolveMarkup(
  rules: MarkupRule[],
  product: { id: string; category: string | null },
  supplier: string | null,
): MarkupRule | undefined {
  const find = (scope: MarkupRule["scope"], target: string) =>
    rules.find((r) => r.scope === scope && r.target === target);
  return (
    find("product", product.id) ??
    (product.category ? find("category", product.category) : undefined) ??
    (supplier ? find("supplier", supplier) : undefined) ??
    find("all", "")
  );
}
