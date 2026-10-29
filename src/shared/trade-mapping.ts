import type { TradeMapping } from "./trading.js";
import type { TradeRecipe, TradePreview } from "./trading.js";

const aliases: Partial<Record<keyof TradeMapping, string[]>> = {
  sku: ["sku", "артикул", "код товара", "product code", "номенклатура.артикул"],
  store: ["магазин", "склад", "store", "warehouse", "філія", "branch", "точка", "торговая точка", "торгова точка", "магазин/склад"],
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
    "продано",
    "реализация",
    "реалізація",
    "реализовано",
    "sold",
    "sales",
    "отчет о розничных продажах",
    "звіт про роздрібні продажі",
  ],
  reserve: ["резерв", "reserved", "reserve"],
  incoming: ["ожидается", "ожидаемые поступления", "очікується", "очікувані надходження", "incoming", "expected receipts"],
  incomingReceived:["уже получено","вже отримано","received"],
  incomingDate:["дата поступления","дата надходження","due date"],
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

export function assertRecipeColumns(recipe: TradeRecipe, tables: Pick<TradePreview, "sheet" | "columns" | "headers">[]) {
  for (const table of tables) {
    for (const name of Object.values(recipe.mapping)) {
      if (name && !table.headers.includes(name)) throw new Error(`«${table.sheet}»: нет столбца «${name}». Проверьте сопоставление перед применением шаблона.`);
    }
    for (const expected of recipe.sourceColumns ?? []) {
      const actual = table.columns.find((c) => c.name === expected.name);
      if (actual && actual.type !== expected.type && actual.type !== "empty" && expected.type !== "empty") {
        throw new Error(`«${table.sheet}»: изменился тип «${expected.name}» (${expected.type} → ${actual.type}). Проверьте сопоставление.`);
      }
    }
  }
}
