// Проба: разбор цены из прайс-листа поставщика. Диапазоны и «12 шт 45,00» не должны превращаться в одну огромную цену.
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { parsePrice6 } = await import(src + "core/pricelist.ts");
const samples = ["125,50 грн", "$12.50", "₴125", "1 234,56", "1 234,56 UAH", "12.5", "от 100", "100-120", "100 - 120", "10,5-12,5", "12 шт 45,00", "45,00 за 12 шт", "1,234.56", "0", "-5", "", "abc", "99.9%"];
for (const s of samples) {
  try { console.log(JSON.stringify(s).padEnd(20), "->", parsePrice6(s) / 1e6); }
  catch (e) { console.log(JSON.stringify(s).padEnd(20), "-> ОШИБКА:", (e as Error).message); }
}
