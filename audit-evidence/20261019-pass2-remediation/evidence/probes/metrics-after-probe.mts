// O1 после оптимизации: замер на той же базе в 100 000 продаж (создаётся metrics-query-variants.mts) и сверка «топ-10» и
// «категорий» с прежними запросами (они сохранены здесь как эталон, равная выручка упорядочивается по названию, как в программе).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const SALES = Number(process.env.SALES ?? 100_000);
const dir = path.join(os.tmpdir(), `sf-metrics-bench-${SALES}`);
if (!fs.existsSync(path.join(dir, "storeflow.sqlite"))) throw new Error("Сначала запустите metrics-query-variants.mts: он создаёт базу " + dir);
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const svc = new Service(dir);
const time = <T>(label: string, fn: () => T): T => {
  const s = performance.now();
  const value = fn();
  console.log(`${label.padEnd(60)} ${String(Math.round(performance.now() - s)).padStart(6)} мс`);
  return value;
};
const first = time("первый расчёт «за всё время»", () => svc.analytics.metrics({}));
time("повторный снимок без записи (кэш)", () => svc.analytics.metrics({}));
svc.db.run("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", "probe", String(Date.now()));
time("первый расчёт после любой записи", () => svc.analytics.metrics({}));
const store = svc.db.one<{ id: string }>("SELECT id FROM stores ORDER BY name LIMIT 1")!.id;
const one = time("одна точка, за всё время", () => svc.analytics.metrics({ store }));
time("период: последние 30 дней", () => svc.analytics.metrics({ from: new Date(Date.now() - 30 * 864e5).toISOString() }));

// эталон: прежние запросы
const where = "(? IS NULL OR d.store=?) AND d.created>=? AND d.created<=? AND d.kind IN ('sale','return')";
const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
function reference(p: (string | null)[]) {
  const top = svc.db
    .all<{ name: string; qty: number; revenue: number }>(`SELECT p.name,SUM(CASE WHEN d.kind='sale' THEN l.qty ELSE -l.qty END) qty,SUM(CASE WHEN d.kind='sale' THEN l.amount ELSE -l.amount END) revenue FROM lines l JOIN documents d ON d.id=l.document JOIN products p ON p.id=l.product WHERE ${where} GROUP BY p.id`, ...p)
    .sort((a, b) => b.revenue - a.revenue || byName(a, b))
    .slice(0, 10);
  const categories = svc.db
    .all<{ name: string; revenue: number }>(`SELECT COALESCE(p.category,'—') name,SUM(CASE WHEN d.kind='sale' THEN l.amount ELSE -l.amount END) revenue FROM lines l JOIN documents d ON d.id=l.document JOIN products p ON p.id=l.product WHERE ${where} GROUP BY p.category`, ...p)
    .sort((a, b) => b.revenue - a.revenue || byName(a, b));
  return { top, categories };
}
let diffs = 0;
const all = reference([null, null, "0000", "9999"]);
const oneRef = reference([store, store, "0000", "9999"]);
const check = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) diffs++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
};
check("топ-10 за всё время совпадает с прежним запросом (100 000 продаж)", first.top, all.top);
check("категории за всё время совпадают с прежним запросом", first.categories, all.categories);
check("топ-10 по одной точке совпадает с прежним запросом", one.top, oneRef.top);
check("категории по одной точке совпадают с прежним запросом", one.categories, oneRef.categories);
console.log(`\nИТОГ: ${diffs === 0 ? "PASS — результат прежний, расчёт быстрее" : "FAIL"}`);
svc.workflow.dispose();
svc.db.close();
process.exit(diffs ? 1 : 0);
