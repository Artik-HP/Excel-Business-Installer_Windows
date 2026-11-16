import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { scaled } = await import(src + "core/numbers.ts");
for (const s of ["125,50", "125.50 грн", "100-120", "12 шт 45,00", "1 234,56", "(15)", "-5", "1/2", "12,5.3"]) {
  try { console.log(JSON.stringify(s).padEnd(18), "->", scaled(s, 2)); } catch (e) { console.log(JSON.stringify(s).padEnd(18), "-> ОШИБКА:", (e as Error).message); }
}
