// Эталон из docs/TRADING.md: A=12 (резерв 2), B=1, C=0; источник A, получатели B|C, оставить 2 сверх резерва, цель 8, «пропорционально дефициту».
// Ожидается: 8 единиц, 4 в B и 4 в C; сумма до и после 13; итог A=4, B=5, C=4.
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { simulate } = await import(src + "core/trading/planner.ts");
const { tradeRecipeSchema } = await import(src + "shared/trading.ts");
const table = { id: "T", file: "ex.csv", sheet: "s", headers: ["SKU", "Store", "Stock", "Sales", "Reserve"], rows: [["007", "A", 12, 0, 2], ["007", "B", 1, 9, 0], ["007", "C", 0, 3, 0]], rowNumbers: [2, 3, 4], formulaCells: [], warnings: [] };
const recipe = tradeRecipeSchema.parse({ version: 1, mapping: { sku: "SKU", store: "Store", stock: "Stock", sales: "Sales", reserve: "Reserve" }, blankNumbers: "reject",
  rules: [{ name: "Пример", mode: "deficit", sources: ["A"], targets: ["B", "C"], minimum: 2, targetStock: 8, pack: 1 }] });
const { plan, proposed } = simulate([table as never], recipe, 1);
const route = plan.lines.map((l: { from: string; to: string; quantity: number }) => `${l.from}→${l.to}:${l.quantity}`);
const stocks = Object.fromEntries(proposed[0].rows.map((r: (string | number)[]) => [r[1], r[2]]));
const verdict = { маршруты: route, переместить: plan.quantity, до: plan.before, после: plan.after, остатки: stocks };
const expected = { маршруты: ["A→B:4", "A→C:4"], переместить: 8, до: 13, после: 13, остатки: { A: 4, B: 5, C: 4 } };
console.log(JSON.stringify({ получено: verdict, ожидалось: expected, совпало: JSON.stringify(verdict) === JSON.stringify(expected) }, null, 1));
