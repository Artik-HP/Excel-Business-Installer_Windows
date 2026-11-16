// Время ответа главных запросов окна на «взрослой» базе: 5 000 товаров, 3 точки, 100 000 продаж, 300 000 строк.
// База временная; рабочая не затрагивается. Запуск: npx tsx audit-evidence/20261018-claude-audit/scale-probe.mts [продаж]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const SALES = Number(process.argv[2] ?? 100_000);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-scale-"));
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}, file?: string): Promise<any> => svc.execute(a as never, i, file) as Promise<any>;
const stores: string[] = [];
for (const name of ["Центр", "Север", "Юг"]) stores.push((await x("storeSave", { name })).id);
const cats = ["Чай", "Кофе", "Сладости", "Посуда", "Бытовая химия", "Канцелярия", "Игрушки", "Текстиль"];
const t0 = Date.now();
const products: { id: string; price: number }[] = [];
svc.db.transaction(() => {
  for (const c of cats) svc.db.run("INSERT INTO categories(name) VALUES(?)", c);
  for (let i = 0; i < 5000; i++) {
    const id = randomUUID();
    const price = 5000 + ((i * 37) % 95000);
    svc.db.run(
      "INSERT INTO products(id,sku,barcode,name,category,brand,description,unit,cost,price,minimum,supplier,active,tax,created,updated,wholesale,manufacturer,maximum,safety,pack,shelfDays,location,image) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      id, "SKU-" + String(i).padStart(5, "0"), "4820" + String(i).padStart(9, "0"), "Товар " + i, cats[i % cats.length], "", "", "pcs",
      Math.round(price * 0.6), price, 5000, null, 1, 0, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z", 0, "", 0, 0, 0, 0, "", "",
    );
    products.push({ id, price });
  }
})
// открывающий приход: один документ и движение на каждую пару точка/товар
svc.db.transaction(() => {
  svc.db.run("INSERT INTO documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", "opening", "receipt", stores[0], null, "posted", "2025-08-01T00:00:00.000Z", 0, 0, 0, "", null, "opening");
  for (const p of products) for (const st of stores) svc.db.run("INSERT INTO movements(document,store,product,qty,value) VALUES(?,?,?,?,?)", "opening", st, p.id, 1_000_000, 1000 * Math.round(p.price * 0.6));
});
console.log(`товаров и остатков создано за ${((Date.now() - t0) / 1000).toFixed(1)} с`);
const t1 = Date.now();
svc.db.transaction(() => {
  const start = Date.UTC(2025, 8, 1);
  for (let n = 0; n < SALES; n++) {
    const id = randomUUID();
    const store = stores[n % 3];
    const created = new Date(start + Math.floor((n / SALES) * 410 * 86_400_000) + (n % 86400) * 1000).toISOString();
    let total = 0;
    let cost = 0;
    const lines: [string, number, number, number][] = [];
    for (let k = 0; k < 3; k++) {
      const p = products[(n * 7 + k * 1301) % products.length];
      const qty = 1000 * (1 + ((n + k) % 3));
      const amount = Math.round((p.price * qty) / 1000);
      const c = Math.round(amount * 0.6);
      total += amount;
      cost += c;
      lines.push([p.id, qty, amount, c]);
    }
    svc.db.run("INSERT INTO documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", id, n % 25 === 24 ? "return" : "sale", store, null, "posted", created, total, cost, 0, "", null, id);
    for (const [product, qty, amount, c] of lines) {
      svc.db.run("INSERT INTO lines VALUES(?,?,?,?,?,?,?,?)", randomUUID(), id, product, qty, amount, c, 0, null);
      const sign = n % 25 === 24 ? 1 : -1;
      svc.db.run("INSERT INTO movements(document,store,product,qty,value) VALUES(?,?,?,?,?)", id, store, product, sign * qty, sign * c);
    }
  }
});
svc.db.run("INSERT INTO balances(store,product,qty,value) SELECT store,product,SUM(qty),SUM(value) FROM movements GROUP BY store,product");
// партии: как миграция «Начальный остаток» — по одной партии на товар, остатки по точкам
svc.db.run("INSERT INTO lots(id,product,code,received) SELECT 'opening:'||product,product,'Начальный остаток','0001-01-01T00:00:00Z' FROM balances WHERE qty>0 GROUP BY product");
svc.db.run("INSERT INTO lot_balances(store,lot,qty) SELECT store,'opening:'||product,qty FROM balances WHERE qty>0");
svc.db.run("INSERT INTO lot_movements(document,line,lot,store,qty,created) SELECT NULL,NULL,'opening:'||product,store,qty,'0001-01-01T00:00:00Z' FROM balances WHERE qty>0");
console.log(`${SALES} документов и ${SALES * 3} строк создано за ${((Date.now() - t1) / 1000).toFixed(1)} с; размер базы ${(fs.statSync(path.join(dir, "storeflow.sqlite")).size / 1048576).toFixed(0)} МиБ`);
const period = { from: "2026-09-01T00:00:00.000Z", to: "2026-10-18T23:59:59.999Z" };
const measure = async (label: string, fn: () => Promise<unknown>, limitMs = 1500) => {
  const started = Date.now();
  await fn();
  const ms = Date.now() - started;
  console.log(`${ms > limitMs ? "МЕДЛЕННО" : "ok      "} ${String(ms).padStart(6)} мс  ${label}`);
  return ms;
};
let slow = 0;
const track = async (label: string, fn: () => Promise<unknown>, limit?: number) => ((await measure(label, fn, limit)) > (limit ?? 1500) ? slow++ : 0);
await track("snapshot (экран «Главная», всё время)", () => x("snapshot", {}));
await track("snapshot за 30 дней", () => x("snapshot", period));
await track("snapshot с поиском «Товар 12»", () => x("snapshot", { search: "Товар 12" }));
await track("snapshot, страница 20", () => x("snapshot", { page: 20 }));
await track("kpiCompare", () => x("kpiCompare", period));
await track("abcXyz (месяцы)", () => x("abcXyz", {}), 4000);
await track("abcXyz (недели)", () => x("abcXyz", { bucket: "week", ...period }), 4000);
await track("turnover", () => x("turnover", {}), 4000);
await track("deadStock", () => x("deadStock", {}), 4000);
await track("lowMargin", () => x("lowMargin", {}), 4000);
await track("heatmap", () => x("heatmap", {}));
await track("financial", () => x("financial", {}), 3000);
await track("availability (все)", () => x("availability", {}), 3000);
await track("stockMovements (страница)", () => x("stockMovements", { limit: 100, offset: 0 }));
await track("reportRun продажи по товарам", () => x("reportRun", { definition: { dataset: "sales", groupBy: ["product"], measures: ["qty", "revenue", "profit"] } }), 4000);
await track("reportRun продажи по дням", () => x("reportRun", { definition: { dataset: "sales", groupBy: ["day"], measures: ["revenue", "profit"] } }));
await track("purchasePlan", () => x("purchasePlan", { store: stores[0], windowDays: 30, coverDays: 14, supplierChoice: "primary" }), 6000);
await track("assistantPlan «что заканчивается»", () => x("assistantPlan", { query: "что заканчивается" }));
await track("export stock (CSV)", () => x("export", { report: "stock" }, path.join(dir, "stock.csv")), 6000);
await track("export sales (XLSX)", () => x("export", { report: "sales", ...period }, path.join(dir, "sales.xlsx")), 20000);
await track("integrityCheck", () => x("integrityCheck", {}), 8000);
await track("backup", () => x("backup", {}, path.join(dir, "копия.sqlite")), 8000);
if (process.env.PROFILE) {
  const where = "(? IS NULL OR d.store=?) AND d.created>=? AND d.created<=? AND d.kind IN ('sale','return')";
  const args = [null, null, "0000", "9999"];
  const queries: [string, string][] = [
    ["итоги (revenue/cost/…)", `SELECT COALESCE(SUM(CASE WHEN kind='sale' THEN total ELSE -total END),0) revenue,COUNT(CASE WHEN kind='sale' THEN 1 END) sales FROM documents d WHERE ${where}`],
    ["daily", `SELECT date(d.created,'localtime') day,SUM(CASE WHEN kind='sale' THEN total ELSE -total END) revenue FROM documents d WHERE ${where} GROUP BY day ORDER BY day`],
    ["byStore", `SELECT s.name,SUM(CASE WHEN d.kind='sale' THEN d.total ELSE -d.total END) revenue FROM documents d JOIN stores s ON s.id=d.store WHERE ${where} GROUP BY s.id ORDER BY revenue DESC`],
    ["top", `SELECT p.name,SUM(CASE WHEN d.kind='sale' THEN l.qty ELSE -l.qty END) qty,SUM(CASE WHEN d.kind='sale' THEN l.amount ELSE -l.amount END) revenue FROM lines l JOIN documents d ON d.id=l.document JOIN products p ON p.id=l.product WHERE ${where} GROUP BY p.id ORDER BY revenue DESC LIMIT 10`],
    ["categories", `SELECT COALESCE(p.category,'—') name,SUM(CASE WHEN d.kind='sale' THEN l.amount ELSE -l.amount END) revenue FROM lines l JOIN documents d ON d.id=l.document JOIN products p ON p.id=l.product WHERE ${where} GROUP BY p.category ORDER BY revenue DESC`],
  ];
  for (const [label, sql] of queries) {
    const t = Date.now();
    svc.db.all(sql, ...args);
    console.log(`${String(Date.now() - t).padStart(6)} мс  ${label}`);
    if (process.env.PLAN) console.log(svc.db.all("EXPLAIN QUERY PLAN " + sql, ...args).map((r: any) => "        " + r.detail).join("\n"));
  }
}
svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(slow ? `\nмедленных запросов: ${slow}` : "\nвсе запросы уложились в пределы");
process.exit(slow ? 1 : 0);
