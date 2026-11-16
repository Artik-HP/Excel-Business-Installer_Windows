import type { Mapping } from "../../shared/contracts.js";
import { normalizeHeader } from "../numbers.js";

// Словарь заголовков, по которым ищется строка заголовка и предлагается сопоставление.
// Русские и украинские названия — основа; английские (проход 2, 19.10.2026) нужны, чтобы файл с английскими заголовками
// («Name», «Price», «Qty»…) сопоставлялся сам при английском интерфейсе. Это только подсказка: пользователь видит
// сопоставление и может изменить его; файлы выгрузок и их заголовки не затрагиваются.
export const aliases: Record<string, string[]> = {
  sku: ["sku", "артикул", "код", "item code", "product code", "article", "article number", "item number"],
  name: ["название", "наименование", "назва", "найменування", "name", "product name", "item name", "product", "title"],
  barcode: ["штрихкод", "штрих код", "barcode", "bar code", "ean", "upc", "gtin"],
  category: ["категория", "категорія", "category", "product category"],
  price: ["цена", "ціна", "розничная цена", "роздрібна ціна", "price", "retail price", "sale price", "selling price"],
  cost: ["закупочная цена", "закупівельна ціна", "себестоимость", "cost", "cost price", "purchase price", "unit cost", "buying price"],
  quantity: ["количество", "кількість", "остаток", "залишок", "quantity", "qty", "stock", "in stock", "on hand"],
  unit: ["единица", "одиниця", "единица измерения", "unit", "uom", "unit of measure"],
  supplier: ["поставщик", "постачальник", "supplier", "vendor"],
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
