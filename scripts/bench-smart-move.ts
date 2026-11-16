// Замер производительности умных перемещений: npm run bench:smart [строки через запятую] [файл результатов]
// 1) таблицы: прежний planner.simulate (торговый модуль) и новый движок на одинаковых данных;
// 2) учёт: набор данных из SQLite, расчёт, проведение пачкой документов и отмена на настоящей базе.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { simulate } from "../src/core/trading/planner";
import { planSmartMove } from "../src/core/smart-move/engine";
import { buildTableDataset } from "../src/core/smart-move/table-source";
import { buildLedgerDataset } from "../src/core/smart-move/ledger-source";
import { postSmartMove, revertSmartMove } from "../src/core/smart-move/index";
import { smartMoveSpecSchema, type SmartMoveSpecInput } from "../src/shared/smart-move";
import type { TradeRecipe, TradeTable } from "../src/shared/trading";
import { Service } from "../src/core/service";

const sizes = (process.argv[2] ?? "10000,100000,400000").split(",").map(Number);
const out = process.argv[3] ?? "bench-smart-move-results.json";
const mb = (n: number) => Math.round(n / 1024 / 1024);
const results: Record<string, unknown>[] = [];
let peak = 0;
const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 50);

function time<T>(label: string, rows: number, extra: Record<string, unknown>, job: () => T): T | undefined {
  // синхронная работа блокирует таймер, поэтому память снимается до и после замера
  peak = process.memoryUsage().rss;
  const started = performance.now();
  let value: T | undefined;
  let error: string | undefined;
  try {
    value = job();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const seconds = (performance.now() - started) / 1000;
  peak = Math.max(peak, process.memoryUsage().rss);
  const row = { label, rows, seconds: Number(seconds.toFixed(2)), rowsPerSec: Math.round(rows / Math.max(seconds, 0.001)), rssMB: mb(peak), ...(error ? { error } : {}), ...extra };
  results.push(row);
  console.log(JSON.stringify(row));
  return value;
}

const stores = 25;
function workbook(rows: number): TradeTable {
  const skus = Math.ceil(rows / stores);
  const data: TradeTable["rows"] = [];
  for (let s = 0; s < skus; s++)
    for (let st = 0; st < stores && data.length < rows; st++)
      data.push(["Магазин " + (st + 1), "SKU" + String(s).padStart(6, "0"), "Товар " + s, (s * 7 + st * 5) % 23, (s + st * 3) % 11, null]);
  return {
    id: randomUUID(),
    file: "bench.xlsx",
    sheet: "Data",
    headers: ["Магазин", "Артикул", "Название", "Остаток", "Продажи", "Приход"],
    rows: data,
    rowNumbers: data.map((_, i) => i + 2),
    formulaCells: [],
    warnings: [],
  };
}

for (const rows of sizes) {
  const table = workbook(rows);
  const recipe: TradeRecipe = {
    version: 1,
    mapping: { sku: "Артикул", store: "Магазин", stock: "Остаток", sales: "Продажи", name: "Название" },
    rules: [{ name: "бенчмарк", priority: 0, sources: [], targets: [], mode: "sales", minimum: 0, targetStock: 5, pack: 1, fixed: 1, periodDays: 365, coverDays: 30, useDemand: false }],
    blankNumbers: "reject",
  };
  // прежний планировщик (торговый модуль) на тех же строках
  const old = time("old trade planner (simulate), sales mode", rows, {}, () => simulate([table], recipe, 0));
  console.log("  lines (old):", old?.plan.lines.length ?? "limit");

  const mapping = { storeFrom: "column" as const, store: "Магазин", sku: "Артикул", stock: "Остаток", sales: "Продажи", name: "Название" };
  const built = time("new: build dataset from table", rows, {}, () => buildTableDataset([table], mapping, { blank: "reject", lang: "ru" }))!;
  const spec = (extra: Partial<SmartMoveSpecInput>) => smartMoveSpecSchema.parse({ constraints: { targetStock: 5000 }, ...extra });
  const a = time("new engine: all sources, proportional sales", rows, {}, () => planSmartMove(built.dataset, spec({ strategy: { preset: "proportionalSales" } })));
  console.log("  lines (new):", a?.lines.length, "ok:", a?.ok);
  time("new engine: filter + lowest sales + targetStock", rows, {}, () =>
    planSmartMove(built.dataset, spec({ filter: { type: "group", op: "and", rules: [{ type: "cond", field: "Остаток", op: "gt", value: "10" }, { type: "cond", field: "Приход", op: "empty" }] }, strategy: { preset: "lowestSales" } })),
  );
  time("new engine: split 50/50 + minBatch + pack", rows, {}, () =>
    planSmartMove(built.dataset, spec({ constraints: { targetStock: 8000, minBatch: 2000, pack: 2000 }, strategy: { kind: "split", parts: [{ share: 50, strategy: { preset: "lowestStock" } }, { share: 50, strategy: { preset: "proportionalSales" } }] } })),
  );
}

// ----- учёт: настоящая база -----
const ledgerStores = 20,
  ledgerProducts = Number(process.env.BENCH_PRODUCTS ?? 5000);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-bench-smart-"));
const svc = new Service(dir);
const seedStarted = performance.now();
const storeIds = Array.from({ length: ledgerStores }, (_, i) => svc.ledger.saveStore({ name: "Магазин " + (i + 1), address: "", contact: "", active: true }).id);
const productIds: string[] = [];
svc.db.transaction(() => {
  for (let p = 0; p < ledgerProducts; p++)
    productIds.push(svc.ledger.saveProductInside({ sku: "SKU" + String(p).padStart(6, "0"), name: "Товар " + p, category: ["Чай", "Кофе", "Соки"][p % 3], cost: 1000 + (p % 50), price: 1500 + (p % 70) }).id);
});
const old = new Date(Date.now() - 200 * 86_400_000).toISOString();
svc.db.transaction(() => {
  for (let s = 0; s < ledgerStores; s++)
    for (let from = 0; from < ledgerProducts; from += 250)
      svc.ledger.postInside({
        id: randomUUID(),
        kind: "receipt",
        store: storeIds[s],
        note: "",
        discount: 0,
        created: old,
        lines: productIds.slice(from, from + 250).filter((_, i) => (i + s) % 4 !== 0).map((product, i) => ({ product, qty: ((i + s) % 23 + 1) * 1000, discount: 0 })),
      });
  for (let s = 0; s < ledgerStores; s++)
    for (let from = 0; from < ledgerProducts; from += 250)
      svc.ledger.postInside({
        id: randomUUID(),
        kind: "sale",
        store: storeIds[s],
        note: "",
        discount: 0,
        lines: productIds.slice(from, from + 250).filter((_, i) => (i + s) % 4 !== 0 && (i * 3 + s) % 5 === 0).map((product) => ({ product, qty: 1000, discount: 0 })),
      });
});
console.log(`seeded ${ledgerStores} stores × ${ledgerProducts} products in ${((performance.now() - seedStarted) / 1000).toFixed(1)} s`);
const balances = svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM balances")!.n;
const ledgerSpec = smartMoveSpecSchema.parse({
  sources: { mode: "only", stores: storeIds.slice(0, 5) },
  filter: { type: "cond", field: "Приход", op: "empty" },
  strategy: { preset: "lowestSales" },
  constraints: { targetStock: 30000 },
});
const dataset = time("ledger: build dataset (balances, sales, receipts)", balances, {}, () => buildLedgerDataset(svc, ledgerSpec))!;
const plan = time("ledger: plan (engine)", balances, {}, () => planSmartMove(dataset, ledgerSpec))!;
console.log("  ledger plan lines:", plan.lines.length, "problems:", plan.problems.length);
const run = time("ledger: post (atomic documents)", plan.lines.length, {}, () => postSmartMove(svc, { id: randomUUID(), spec: ledgerSpec, hash: plan.hash, origin: "manual" }))!;
console.log("  documents:", run.summary.documents);
time("ledger: revert", plan.lines.length, {}, () => revertSmartMove(svc, run.id));
svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
clearInterval(timer);
fs.writeFileSync(out, JSON.stringify({ node: process.version, platform: process.platform, cpus: os.cpus().length, results }, null, 2));
console.log("saved", out);
