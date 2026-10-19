import type { TradeMapping } from "./trading.js";

const aliases: Partial<Record<keyof TradeMapping, string[]>> = {
  sku: ["sku", "артикул", "код товара", "product code", "номенклатура.артикул"],
  store: ["магазин", "склад", "store", "warehouse", "філія", "branch"],
  name: [
    "название",
    "наименование",
    "назва",
    "найменування",
    "product name",
    "name",
    "номенклатура.найменування",
  ],
  stock: ["остаток", "залишок", "конец", "кінець", "stock", "current stock"],
  sales: [
    "продажи",
    "продажі",
    "sales",
    "отчет о розничных продажах",
    "звіт про роздрібні продажі",
  ],
  reserve: ["резерв", "reserved", "reserve"],
  minimum: [
    "минимум",
    "мінімум",
    "minimum",
    "минимальный остаток",
    "мінімальний залишок",
  ],
  maximum: [
    "максимум",
    "maximum",
    "максимальный остаток",
    "максимальний залишок",
  ],
  pack: ["упаковка", "пакування", "pack", "pack size"],
  priority: ["приоритет", "пріоритет", "priority"],
  weight: ["вес", "вага", "процент", "відсоток", "weight", "percent"],
};
/** Only an exact unambiguous alias is suggested. Users can choose any column manually. */
export function suggestTradeMapping(headers: string[]): Partial<TradeMapping> {
  const result: Partial<TradeMapping> = {};
  for (const [field, names] of Object.entries(aliases)) {
    const matches = headers.filter((h) =>
      names.includes(h.trim().toLowerCase()),
    );
    if (matches.length === 1) result[field as keyof TradeMapping] = matches[0];
  }
  return result;
}
