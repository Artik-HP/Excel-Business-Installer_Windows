// O1: варианты запросов «топ-10 товаров» и «категории» на синтетической базе в 100 000 продаж. Нужно найти вариант, который
// даёт ТОТ ЖЕ результат (сверка строка в строку) и работает быстрее. База создаётся один раз во временной папке и переиспользуется.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
const SALES = Number(process.env.SALES ?? 100_000);
const dir = path.join(os.tmpdir(), `sf-metrics-bench-${SALES}`);
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const fresh = !fs.existsSync(path.join(dir, "storeflow.sqlite"));
fs.mkdirSync(dir, { recursive: true });
const svc = new Service(dir);
if (fresh) {
  const stores = ["А", "Б", "В", "Г", "Д"].map((name) => svc.ledger.saveStore({ name, address: "", contact: "", active: true }));
  const categories = Array.from({ length: 30 }, (_, i) => "Категория " + i);
  const products: string[] = [];
  for (let i = 0; i < 5000; i++) products.push(svc.ledger.saveProduct({ sku: "P-" + i, name: "Товар " + i, category: categories[i % 30], unit: "pcs", cost: 5000, price: 9000, minimum: 1000 }).id);
  const start = Date.parse("2023-11-01T08:00:00Z");
  svc.db.transaction(() => {
    for (let i = 0; i < SALES; i++) {
      const id = randomUUID();
      const lines = 1 + (i % 3);
      svc.db.run("INSERT INTO documents(id,kind,store,target,status,created,total,cost,discount,note,reference,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", id, i % 40 === 0 ? "return" : "sale", stores[i % 5].id, null, "posted", new Date(start + i * 940_000).toISOString(), lines * 9000, lines * 5000, 0, "", null, id);
      for (let l = 0; l < lines; l++) svc.db.run("INSERT INTO lines(id,document,product,qty,amount,cost,discount,source) VALUES(?,?,?,?,?,?,?,?)", randomUUID(), id, products[(i * 7 + l * 13) % 5000], 1000 + (i % 5) * 1000, 9000 + (l % 4) * 250, 5000, 0, null);
    }
  });
  console.log("база создана: " + dir);
}
const where = "(? IS NULL OR d.store=?) AND d.created>=? AND d.created<=? AND d.kind IN ('sale','return')";
const params: (string | null)[] = [null, null, "0000", "9999"];
const time = (label: string, sql: string, p: (string | number | null)[] = params, runs = 3) => {
  let best = Infinity;
  let rows: unknown[] = [];
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    rows = svc.db.all(sql, ...p);
    best = Math.min(best, performance.now() - s);
  }
  console.log(`${label.padEnd(70)} ${String(Math.round(best)).padStart(6)} мс (лучший из ${runs})`);
  return rows;
};
const same = (a: unknown[], b: unknown[], label: string) => console.log(`  сверка «${label}»: ${JSON.stringify(a) === JSON.stringify(b) ? "ТОТ ЖЕ результат" : "РАЗЛИЧАЕТСЯ"}`);

console.log("\n== топ-10 товаров");
const top0 = time("V0 текущий (позиции × документы × товары, GROUP BY p.id)", `SELECT p.name,SUM(CASE WHEN d.kind='sale' THEN l.qty ELSE -l.qty END) qty,SUM(CASE WHEN d.kind='sale' THEN l.amount ELSE -l.amount END) revenue FROM lines l JOIN documents d ON d.id=l.document JOIN products p ON p.id=l.product WHERE ${where} GROUP BY p.id ORDER BY revenue DESC LIMIT 10`);
const per = `SELECT l.product product,SUM(CASE WHEN d.kind='sale' THEN l.qty ELSE -l.qty END) qty,SUM(CASE WHEN d.kind='sale' THEN l.amount ELSE -l.amount END) revenue FROM lines l JOIN documents d ON d.id=l.document WHERE ${where} GROUP BY l.product`;
const top1 = time("V1 свёртка по product, имена — только у лидеров", `SELECT p.name,per.qty,per.revenue FROM (${per}) per JOIN products p ON p.id=per.product ORDER BY per.revenue DESC LIMIT 10`);
same(top0, top1, "топ-10 V0 и V1 (при равной выручке порядок может отличаться)");
time("V2 то же, но строки lines — внешний цикл (CROSS JOIN)", `SELECT p.name,per.qty,per.revenue FROM (SELECT l.product product,SUM(CASE WHEN d.kind='sale' THEN l.qty ELSE -l.qty END) qty,SUM(CASE WHEN d.kind='sale' THEN l.amount ELSE -l.amount END) revenue FROM lines l CROSS JOIN documents d ON d.id=l.document WHERE ${where} GROUP BY l.product) per JOIN products p ON p.id=per.product ORDER BY per.revenue DESC LIMIT 10`);
time("V3 документы материализованы отдельным списком", `WITH docs AS MATERIALIZED (SELECT id,kind FROM documents d WHERE ${where}) SELECT p.name,per.qty,per.revenue FROM (SELECT l.product product,SUM(CASE WHEN docs.kind='sale' THEN l.qty ELSE -l.qty END) qty,SUM(CASE WHEN docs.kind='sale' THEN l.amount ELSE -l.amount END) revenue FROM lines l JOIN docs ON docs.id=l.document GROUP BY l.product) per JOIN products p ON p.id=per.product ORDER BY per.revenue DESC LIMIT 10`);

console.log("\n== категории");
const cat0 = time("V0 текущий (позиции × документы × товары, GROUP BY p.category)", `SELECT COALESCE(p.category,'—') name,SUM(CASE WHEN d.kind='sale' THEN l.amount ELSE -l.amount END) revenue FROM lines l JOIN documents d ON d.id=l.document JOIN products p ON p.id=l.product WHERE ${where} GROUP BY p.category ORDER BY revenue DESC`);
const cat1 = time("V1 из той же свёртки по product (5 000 строк вместо 200 000)", `SELECT COALESCE(p.category,'—') name,SUM(per.revenue) revenue FROM (${per}) per JOIN products p ON p.id=per.product GROUP BY p.category ORDER BY revenue DESC`);
same(cat0, cat1, "категории V0 и V1");

console.log("\n== обе выборки одним проходом (временная таблица свёртки)");
const s = performance.now();
svc.db.run("CREATE TEMP TABLE IF NOT EXISTS per_product(product TEXT PRIMARY KEY, qty INTEGER, revenue INTEGER)");
svc.db.run("DELETE FROM per_product");
svc.db.run(`INSERT INTO per_product ${per}`, ...params);
const t2 = svc.db.all("SELECT p.name,per.qty,per.revenue FROM per_product per JOIN products p ON p.id=per.product ORDER BY per.revenue DESC LIMIT 10");
const c2 = svc.db.all("SELECT COALESCE(p.category,'—') name,SUM(per.revenue) revenue FROM per_product per JOIN products p ON p.id=per.product GROUP BY p.category ORDER BY revenue DESC");
console.log(`V4 свёртка один раз + две лёгкие выборки                              ${String(Math.round(performance.now() - s)).padStart(6)} мс`);
same(top0, t2, "топ-10 V0 и V4");
same(cat0, c2, "категории V0 и V4");
svc.workflow.dispose();
svc.db.close();
