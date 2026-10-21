// O1: показатели главного экрана на большой синтетической базе. Раздельно измеряются: первый расчёт, повторный снимок из кэша,
// первый расчёт после записи, периоды/точка, а также каждый запрос расчёта отдельно (с планом выполнения), чтобы найти узкое место.
// Учётные инварианты здесь не проверяются: документы и позиции добавляются прямым SQL ради скорости (база одноразовая, временная).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
const SALES = Number(process.env.SALES ?? 100_000);
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-metrics-"));
const svc = new Service(dir);
const ms = (t: number) => Math.round(performance.now() - t);
const stores = ["А", "Б", "В", "Г", "Д"].map((name) => svc.ledger.saveStore({ name, address: "", contact: "", active: true }));
const categories = Array.from({ length: 30 }, (_, i) => "Категория " + i);
const products: string[] = [];
let t = performance.now();
for (let i = 0; i < 5000; i++)
  products.push(svc.ledger.saveProduct({ sku: "P-" + i, name: "Товар " + i, category: categories[i % 30], unit: "pcs", cost: 5000, price: 9000, minimum: 1000 }).id);
console.log(`товары 5 000: ${ms(t)} мс`);
t = performance.now();
const start = Date.parse("2023-11-01T08:00:00Z");
svc.db.transaction(() => {
  for (let i = 0; i < SALES; i++) {
    const id = randomUUID();
    const created = new Date(start + i * 940_000).toISOString(); // примерно три года
    const lines = 1 + (i % 3);
    const total = lines * 9000;
    svc.db.run("INSERT INTO documents(id,kind,store,target,status,created,total,cost,discount,note,reference,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", id, i % 40 === 0 ? "return" : "sale", stores[i % 5].id, null, "posted", created, total, lines * 5000, 0, "", null, id);
    for (let l = 0; l < lines; l++) svc.db.run("INSERT INTO lines(id,document,product,qty,amount,cost,discount,source) VALUES(?,?,?,?,?,?,?,?)", randomUUID(), id, products[(i * 7 + l * 13) % 5000], 1000, 9000, 5000, 0, null);
  }
});
console.log(`продажи ${SALES.toLocaleString("ru")} и ~${Math.round(SALES * 2).toLocaleString("ru")} позиций: ${ms(t)} мс`);
const q = (label: string, fn: () => unknown) => {
  const s = performance.now();
  fn();
  const d = ms(s);
  console.log(`${label.padEnd(66)} ${String(d).padStart(6)} мс`);
  return d;
};
console.log("\n— показатели главного экрана —");
const first = q("первый расчёт «за всё время» (после загрузки базы)", () => svc.analytics.metrics({}));
const cached = q("повторный снимок без записи (из кэша)", () => svc.analytics.metrics({}));
svc.db.run("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", "probe", String(Date.now()));
const afterWrite = q("первый расчёт после любой записи", () => svc.analytics.metrics({}));
q("период: последние 30 дней", () => svc.analytics.metrics({ from: new Date(Date.now() - 30 * 864e5).toISOString() }));
q("одна точка, за всё время", () => svc.analytics.metrics({ store: stores[0].id }));
q("тот же запрос повторно (кэш)", () => svc.analytics.metrics({ store: stores[0].id }));

console.log("\n— каждый запрос расчёта отдельно (за всё время) —");
const where = "(? IS NULL OR d.store=?) AND d.created>=? AND d.created<=? AND d.kind IN ('sale','return')";
const params = [null, null, "0000", "9999"];
const queries: [string, string, (string | number | null)[]][] = [
  ["итоги по документам", `SELECT COALESCE(SUM(CASE WHEN kind='sale' THEN total ELSE -total END),0) revenue,COUNT(CASE WHEN kind='sale' THEN 1 END) sales FROM documents d WHERE ${where}`, params],
  ["остатки", "SELECT COALESCE(SUM(qty),0) inventory,COALESCE(SUM(value),0) v FROM balances WHERE (? IS NULL OR store=?)", [null, null]],
  ["низкие остатки (товары × точки)", "SELECT COUNT(*) n FROM products p CROSS JOIN stores s LEFT JOIN balances b ON b.product=p.id AND b.store=s.id WHERE p.active=1 AND s.active=1 AND (? IS NULL OR s.id=?) AND COALESCE(b.qty,0)<=p.minimum", [null, null]],
  ["по дням (date(created,'localtime') GROUP BY)", `SELECT date(d.created,'localtime') day,SUM(CASE WHEN kind='sale' THEN total ELSE -total END) revenue FROM documents d WHERE ${where} GROUP BY day ORDER BY day`, params],
  ["по точкам", `SELECT s.name,SUM(CASE WHEN d.kind='sale' THEN d.total ELSE -d.total END) revenue FROM documents d JOIN stores s ON s.id=d.store WHERE ${where} GROUP BY s.id ORDER BY revenue DESC`, params],
  ["топ-10 товаров (позиции × документы × товары)", `SELECT p.name,SUM(CASE WHEN d.kind='sale' THEN l.qty ELSE -l.qty END) qty FROM lines l JOIN documents d ON d.id=l.document JOIN products p ON p.id=l.product WHERE ${where} GROUP BY p.id ORDER BY 2 DESC LIMIT 10`, params],
  ["категории (позиции × документы × товары)", `SELECT COALESCE(p.category,'—') name,SUM(CASE WHEN d.kind='sale' THEN l.amount ELSE -l.amount END) revenue FROM lines l JOIN documents d ON d.id=l.document JOIN products p ON p.id=l.product WHERE ${where} GROUP BY p.category ORDER BY revenue DESC`, params],
];
let slowest = ["", 0] as [string, number];
for (const [label, sql, p] of queries) {
  const d = q(label, () => svc.db.all(sql, ...p));
  if (d > slowest[1]) slowest = [label, d];
  const plan = svc.db.all<{ detail: string }>("EXPLAIN QUERY PLAN " + sql, ...p).map((r) => r.detail).join(" | ");
  console.log("      план: " + plan.slice(0, 220));
}
console.log(`\nИТОГ: первый расчёт ${first} мс; из кэша ${cached} мс; первый расчёт после записи ${afterWrite} мс; самый медленный запрос — «${slowest[0]}» (${slowest[1]} мс)`);
svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
