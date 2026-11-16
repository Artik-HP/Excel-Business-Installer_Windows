// Роли столбцов умных перемещений и их названия в разных файлах (русский, украинский, английский).
// Только подсказка: пользователь видит сопоставление и меняет его вручную; имена файлов и заголовки не меняются.

export const smartRoles = [
  "store",
  "sku",
  "name",
  "category",
  "stock",
  "reserve",
  "incoming",
  "sales",
  "receipts",
  "minimum",
  "maximum",
  "pack",
  "priority",
  "weight",
] as const;
export type SmartRole = (typeof smartRoles)[number];

export const roleSynonyms: Record<SmartRole, string[]> = {
  store: ["магазин", "точка", "торговая точка", "торгова точка", "склад", "магазин/склад", "филиал", "філія", "store", "shop", "warehouse", "branch", "location"],
  sku: ["артикул", "sku", "код товара", "код товару", "код", "артикул товара", "article", "item code", "product code", "item number", "номенклатура.артикул"],
  name: ["название", "наименование", "товар", "назва", "найменування", "name", "product", "product name", "item name", "номенклатура.наименование", "номенклатура.найменування"],
  category: ["категория", "категорія", "группа", "група", "category", "group"],
  stock: ["остаток", "количество", "залишок", "кількість", "stock", "qty", "quantity", "on hand", "в наличии", "в наявності", "current stock"],
  reserve: ["резерв", "зарезервировано", "зарезервовано", "reserved", "reserve"],
  incoming: ["ожидается", "ожидаемые поступления", "очікується", "очікувані надходження", "заказано", "замовлено", "expected", "on order", "incoming"],
  sales: ["продажи", "продано", "реализация", "реализовано", "продажі", "продаж", "реалізація", "sales", "sold", "units sold"],
  receipts: ["приход", "поступление", "получено", "надходження", "отримано", "прихід", "receipts", "received", "arrivals"],
  minimum: ["минимум", "минимальный остаток", "мінімум", "мінімальний залишок", "minimum", "min"],
  maximum: ["максимум", "максимальный остаток", "максимальный запас", "максимальний залишок", "maximum", "max"],
  pack: ["упаковка", "кратность", "пакування", "кратність", "pack", "pack size", "multiple"],
  priority: ["приоритет", "пріоритет", "priority"],
  weight: ["вес", "вага", "процент", "відсоток", "доля", "частка", "weight", "percent", "share"],
};

const clean = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[\s ]+/g, " ")
    .trim();

export function roleOf(header: string): SmartRole | undefined {
  const h = clean(header);
  return smartRoles.find((r) => roleSynonyms[r].includes(h));
}

/** Однозначные совпадения: роль присваивается, только если подходит ровно один столбец. */
export function suggestRoles(headers: string[]): Partial<Record<SmartRole, string>> {
  const result: Partial<Record<SmartRole, string>> = {};
  for (const role of smartRoles) {
    const hits = headers.filter((h) => roleSynonyms[role].includes(clean(h)));
    if (hits.length === 1) result[role] = hits[0];
  }
  return result;
}

/** Подпись набора заголовков: одинаковые файлы (в любом порядке столбцов и регистре) дают одну подпись. */
export function headerSignature(headers: string[]): string {
  return [...new Set(headers.map(clean).filter(Boolean))].sort().join("\u0001");
}
