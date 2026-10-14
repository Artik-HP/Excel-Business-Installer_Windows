import type { Mapping } from "../../shared/contracts.js";
import { normalizeHeader } from "../numbers.js";

// Словарь заголовков, по которым ищется строка заголовка и предлагается сопоставление.
export const aliases: Record<string, string[]> = {
  sku: ["sku", "артикул", "код"],
  name: ["название", "наименование", "назва", "найменування"],
  barcode: ["штрихкод", "штрих код"],
  category: ["категория", "категорія"],
  price: ["цена", "ціна", "розничная цена", "роздрібна ціна"],
  cost: ["закупочная цена", "закупівельна ціна", "себестоимость"],
  quantity: ["количество", "кількість", "остаток", "залишок"],
  unit: ["единица", "одиниця", "единица измерения"],
  supplier: ["поставщик", "постачальник"],
  date: ["дата", "date"],
};
export function autoMapping(headers: string[]): Mapping {
  return Object.fromEntries(
    Object.entries(aliases).map(([key, names]) => [
      key,
      headers.find((h) => names.includes(normalizeHeader(h))) ?? "",
    ]),
  );
}
