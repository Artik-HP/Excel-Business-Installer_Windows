// Стоимость новых запросов итогов в снимке (documentTotal, transitTotal, auditTotal) на базе из 100 000 продаж (она осталась от замеров O1).
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
const dir = path.join(os.tmpdir(), "sf-metrics-bench-100000");
if (!fs.existsSync(path.join(dir, "storeflow.sqlite"))) { console.log("нет базы замеров O1:", dir); process.exit(2); }
const { Service } = await import("../../../../src/core/service.ts");
const svc = new Service(dir);
const time = (label: string, fn: () => unknown, n = 5) => {
  fn(); // прогрев
  const t: number[] = [];
  for (let i = 0; i < n; i++) { const s = performance.now(); fn(); t.push(performance.now() - s); }
  console.log(label.padEnd(58), "медиана", t.sort((a, b) => a - b)[Math.floor(n / 2)].toFixed(1), "мс");
};
const docs = svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM documents")!.n;
console.log("документов в базе:", docs);
time("snapshot целиком (метрики из кэша)", () => svc.snapshot({}));
time("COUNT документов за всё время", () => svc.db.one("SELECT COUNT(*) n FROM documents WHERE (? IS NULL OR store=? OR target=?) AND created>=? AND created<=?", null, null, null, "0000", "9999"));
const store = svc.db.one<{ id: string }>("SELECT id FROM stores LIMIT 1")!.id;
time("COUNT документов по одной точке за всё время", () => svc.db.one("SELECT COUNT(*) n FROM documents WHERE (? IS NULL OR store=? OR target=?) AND created>=? AND created<=?", store, store, store, "0000", "9999"));
time("COUNT перемещений в пути", () => svc.db.one("SELECT COUNT(*) n FROM documents WHERE kind='transfer' AND status='transit' AND (? IS NULL OR store=? OR target=?)", null, null, null));
time("COUNT журнала", () => svc.db.one("SELECT COUNT(*) n FROM audit"));
time("snapshot по точке", () => svc.snapshot({ store }));
svc.workflow.dispose(); svc.db.close();
