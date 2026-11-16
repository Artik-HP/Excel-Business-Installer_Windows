// Одноразовая правка src/core/pricelist.ts: parsePrice6 не склеивает несколько чисел в одну цену.
// Файл создан инструментом записи, чтобы обратные косые черты в регулярных выражениях не терялись.
const fs = require("node:fs");
const file = "src/core/pricelist.ts";
let s = fs.readFileSync(file, "utf8");
const start = s.indexOf("export function parsePrice6");
if (start < 0) throw new Error("parsePrice6 не найдена");
const end = s.indexOf("\n}\n", start);
const replacement = [
  "export function parsePrice6(raw: string): number {",
  '  if (/^\\s*-/.test(raw)) throw new Error("Отрицательная цена");',
  "  // Цена — одно число (пробелы между разрядами допускаются). «100-120», «12 шт 45,00» и «45,00 за 12 шт» нельзя",
  "  // свести к одной цене: раньше цифры склеивались («100-120» → 100120) и цена молча искажалась.",
  "  const numbers = raw.match(/\\d(?:[\\d.,\\s\\u00a0\\u202f]*\\d)?/g) ?? [];",
  "  if (numbers.length > 1)",
  '    throw new Error("В ячейке несколько чисел, цена неоднозначна: " + raw.trim().slice(0, 60));',
  '  const cleaned = raw.replace(/[^\\d.,\\s\\u00a0\\u202f]/g, "").trim();',
  '  if (!cleaned) throw new Error("Нет цены");',
  "  const value = scaled(cleaned, 6);",
  '  if (value === 0) throw new Error("Нулевая цена");',
  "  return value;",
].join("\n");
s = s.slice(0, start) + replacement + s.slice(end);
fs.writeFileSync(file, s);
console.log("ok");
