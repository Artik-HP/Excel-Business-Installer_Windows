// Масштаб планировщика перемещений: сеть из N магазинов и M артикулов (по строке на пару).
// Запуск: npx tsx audit-remediation-results/evidence/probes/trading-scale-probe.mts [магазинов] [артикулов]
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { simulate, analyze } = await import(src + "core/trading/planner.ts");
const { tradeRecipeSchema } = await import(src + "shared/trading.ts");
const stores = Number(process.argv[2] ?? 50);
const skus = Number(process.argv[3] ?? 2000);
let seed = 12345;
const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
const headers = ["SKU", "Store", "Stock", "Sales", "Reserve", "Category"];
const rows: (string | number)[][] = [];
for (let s = 0; s < skus; s++)
  for (let m = 0; m < stores; m++) {
    const central = m === 0;
    const stock = central ? 200 + Math.floor(rnd() * 400) : Math.floor(rnd() * 12);
    rows.push(["A" + String(s).padStart(5, "0"), "Магазин " + m, stock, Math.floor(rnd() * 30), central ? 0 : Math.min(stock, Math.floor(rnd() * 2)), s % 3 ? "Чай" : "Кофе"]);
  }
const table = { id: "T", file: "f.xlsx", sheet: "s", headers, rows: rows as never, rowNumbers: rows.map((_, i) => i + 2), formulaCells: [], warnings: [] };
const recipe = tradeRecipeSchema.parse({
  version: 1,
  mapping: { sku: "SKU", store: "Store", stock: "Stock", sales: "Sales", reserve: "Reserve", category: "Category" },
  rules: [
    { name: "Чай со склада", priority: 5, sources: ["Магазин 0"], mode: "sales", targetStock: 8, minimum: 20, sourceFilter: { type: "cond", field: "Category", op: "eq", value: "Чай" } },
    { name: "Кофе поровну", priority: 3, sources: ["Магазин 0"], mode: "equal", targetStock: 6, minimum: 20, sourceFilter: { type: "cond", field: "Category", op: "in", value: "Кофе|Какао" }, targetFilter: { type: "group", op: "and", rules: [{ type: "cond", field: "Stock", op: "lt", value: "5" }, { type: "cond", field: "Reserve", op: "empty", not: true }] } },
    { name: "Остальное по дефициту", priority: 1, targetStock: 4, minimum: 20 },
  ],
});
let t = performance.now();
const result = simulate([table as never], recipe, 1);
const planMs = performance.now() - t;
t = performance.now();
const analysis = analyze([table as never], recipe.mapping, 30, 30, "reject");
const analyzeMs = performance.now() - t;
console.log(JSON.stringify({ строк: rows.length, магазинов: stores, артикулов: skus, планМс: Math.round(planMs), маршрутов: result.plan.lines.length, перемещено: result.plan.quantity, балансДо: result.plan.before, балансПосле: result.plan.after, аналитикаМс: Math.round(analyzeMs), артикуловВАналитике: analysis.products.length }, null, 2));
if (result.plan.before !== result.plan.after) process.exit(1);
