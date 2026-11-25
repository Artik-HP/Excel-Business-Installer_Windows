import { mulDiv } from "./numbers.js";
import type { ReorderLine, ReorderWarning } from "../shared/purchasing.js";

// Расчёт заказа поставщикам. Чистые функции без доступа к БД: вход — состояние запасов и
// предложения поставщиков, выход — строки «что и сколько заказать».
//
// Политика (s, S): когда позиция запаса падает до точки заказа, заказываем до целевого уровня.
//   позиция       = остаток − резервы + в пути + ожидается
//   скорость      = продано за период / дней периода
//   точка заказа  = max( скорость × срок поставки + страховой запас , минимальный остаток )
//   целевой уровень = максимальный запас, если задан, иначе точка заказа + скорость × дней покрытия
// Количество к заказу округляется вверх до кратности упаковке (и до целых штук для pcs) и
// поднимается до минимальной партии поставщика. Спрос — оценка (число с плавающей точкой),
// деньги и итоговые количества — целые.

export type SupplierOffer = {
  supplier: string;
  supplierName: string;
  /** Цена поставщика, копейки; 0 — не задана. */
  price: number;
  code: string;
  moq: number;
  pack: number;
  /** Срок поставки, дней; 0 — не задан. */
  leadDays: number;
  primary: boolean;
  minOrder: number;
  currency: string;
};
export type ReorderItem = {
  product: string;
  sku: string;
  name: string;
  unit: string;
  minimum: number;
  maximum: number;
  safety: number;
  pack: number;
  cost: number;
  onHand: number;
  reserved: number;
  incoming: number;
  expected: number;
  /** Продано за период расчёта минус возвраты, тысячные доли. */
  sold: number;
  offers: SupplierOffer[];
};
export type ReorderParams = {
  windowDays: number;
  coverDays: number;
  defaultLeadDays: number;
  supplierChoice: "primary" | "cheapest";
  /** Общий бюджет на закупку, копейки. */
  budget?: number;
};

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const lcm = (a: number, b: number) => (a / gcd(a, b)) * b;
const ceilTo = (value: number, step: number) =>
  step > 1 ? Math.ceil(value / step) * step : Math.ceil(value);
const floorTo = (value: number, step: number) =>
  step > 1 ? Math.floor(value / step) * step : Math.floor(value);

/** Выбор поставщика для товара по правилу «основной» или «самый дешёвый». */
export function chooseOffer(
  offers: SupplierOffer[],
  choice: "primary" | "cheapest",
): SupplierOffer | undefined {
  const cheapest = () =>
    offers
      .filter((o) => o.price > 0)
      .sort(
        (a, b) =>
          a.price - b.price ||
          Number(b.primary) - Number(a.primary) ||
          a.supplierName.localeCompare(b.supplierName),
      )[0];
  if (choice === "cheapest") {
    const best = cheapest();
    if (best) return best;
  }
  return offers.find((o) => o.primary) ?? cheapest() ?? offers[0];
}

/** Строка расчёта для одного товара; null — заказывать не нужно. */
export function reorderLine(
  item: ReorderItem,
  params: ReorderParams,
): ReorderLine | null {
  const position = item.onHand - item.reserved + item.incoming + item.expected;
  const sold = Math.max(item.sold, 0);
  const perDay = sold / params.windowDays;
  // Потребность за N дней считается одним делением целых: sold × N / окно. Так нет накопления
  // ошибки двоичной дроби (3800.0000000000005 → 3801) и результат стабилен.
  const demand = (days: number) => Math.ceil((sold * days) / params.windowDays);
  const offer = chooseOffer(item.offers, params.supplierChoice);
  const leadDays = offer?.leadDays || params.defaultLeadDays;
  const rop = Math.max(demand(leadDays) + item.safety, item.minimum);
  const target =
    item.maximum > 0
      ? Math.max(item.maximum, rop)
      : rop + demand(params.coverDays);
  if (!(position <= rop && target > position)) return null;

  const warnings: ReorderWarning[] = [];
  const need = target - position;
  // Шаг округления: кратность упаковке, для штучных — ещё и целые штуки.
  const pack = offer?.pack || item.pack;
  const step =
    item.unit === "pcs" ? (pack > 0 ? lcm(pack, 1000) : 1000) : pack || 1;
  let qty = ceilTo(need, step);
  const rounded = qty;
  if (pack > 0 && qty !== need) warnings.push("packRounded");
  const moq = offer?.moq ?? 0;
  if (moq > 0 && qty < moq) {
    qty = ceilTo(moq, step);
    warnings.push("moqRaised");
  }
  const price = offer?.price || item.cost;
  if (!price) warnings.push("noPrice");
  if (!offer) warnings.push("noSupplier");
  if (item.sold <= 0) warnings.push("noHistory");
  if (item.onHand - item.reserved < 0) warnings.push("negativeAvailable");
  return {
    product: item.product,
    sku: item.sku,
    name: item.name,
    unit: item.unit,
    onHand: item.onHand,
    reserved: item.reserved,
    incoming: item.incoming,
    expected: item.expected,
    position,
    sold: item.sold,
    avgDaily: perDay,
    daysCover: perDay > 0 ? Math.max(position, 0) / perDay : null,
    leadDays,
    safety: item.safety,
    rop,
    target,
    supplier: offer?.supplier ?? null,
    supplierName: offer?.supplierName ?? null,
    code: offer?.code ?? "",
    price,
    moq,
    pack,
    need,
    rounded,
    beforeBudget: qty,
    maximum: item.maximum,
    priceSource: offer?.price ? "offer" : "catalog",
    qty,
    amount: mulDiv(price, qty, 1000),
    reason: position <= 0 ? "outOfStock" : "belowRop",
    warnings,
  };
}

/** Порядок срочности: нет в наличии, затем по запасу в днях, затем по глубине провала. */
function urgency(a: ReorderLine, b: ReorderLine): number {
  if ((a.reason === "outOfStock") !== (b.reason === "outOfStock"))
    return a.reason === "outOfStock" ? -1 : 1;
  const ca = a.daysCover ?? Infinity;
  const cb = b.daysCover ?? Infinity;
  if (ca !== cb) return ca - cb;
  return (
    b.rop - b.position - (a.rop - a.position) || a.sku.localeCompare(b.sku)
  );
}

/**
 * Рассчитывает заказ по всем товарам. Результат отсортирован по срочности. Если задан бюджет,
 * строки с поставщиком выбираются жадно по срочности: не помещающаяся строка уменьшается до
 * кратного количества (не меньше минимальной партии) либо пропускается (`budgetSkipped`, qty = 0).
 * Строки без поставщика бюджет не расходуют.
 */
export function planReorder(
  items: ReorderItem[],
  params: ReorderParams,
): ReorderLine[] {
  const lines = items
    .map((item) => reorderLine(item, params))
    .filter((l): l is ReorderLine => l !== null)
    .sort(urgency);
  if (params.budget === undefined) return lines;
  let remaining = params.budget;
  const byProduct = new Map(items.map((i) => [i.product, i]));
  for (const line of lines) {
    if (line.supplier === null) continue;
    if (line.amount <= remaining) {
      remaining -= line.amount;
      continue;
    }
    const item = byProduct.get(line.product)!;
    const step =
      item.unit === "pcs"
        ? line.pack > 0
          ? lcm(line.pack, 1000)
          : 1000
        : line.pack || 1;
    let fit =
      line.price > 0
        ? floorTo(Math.floor((remaining * 1000) / line.price), step)
        : 0;
    if (line.moq > 0 && fit < line.moq) fit = 0;
    if (fit > 0 && fit < line.qty) {
      line.qty = fit;
      line.amount = mulDiv(line.price, fit, 1000);
      line.warnings.push("budgetCut");
      remaining -= line.amount;
    } else {
      line.qty = 0;
      line.amount = 0;
      line.warnings.push("budgetSkipped");
    }
  }
  return lines;
}
