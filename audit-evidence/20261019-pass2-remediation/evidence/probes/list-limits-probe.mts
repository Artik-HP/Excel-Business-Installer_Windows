// Границы выдачи списков (проход 2): что видит пользователь, когда записей больше предела.
// Продажи/возвраты и перемещения берутся из снимка (последние 200 документов периода + все «в пути» до 5 000), журнал изменений —
// последние 200 записей. Проверяется, ИЗВЕСТНО ли окну, что часть записей не показана (всего / показано) и можно ли их получить.
// Данные добавляются прямым SQL во временную базу ради скорости (учётные инварианты здесь не проверяются).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-limits-"));
const svc = new Service(dir);
const a = svc.ledger.saveStore({ name: "А", address: "", contact: "", active: true });
const b = svc.ledger.saveStore({ name: "Б", address: "", contact: "", active: true });
const doc = (kind: string, status: string, created: string, target: string | null = null) => {
  const id = randomUUID();
  svc.db.run("INSERT INTO documents(id,kind,store,target,status,created,total,cost,discount,note,reference,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", id, kind, a.id, target, status, created, 1000, 500, 0, "", null, id);
  return id;
};
const day = (i: number) => new Date(Date.UTC(2026, 9, 19, 0, 0, 0) + i * 60_000).toISOString();
svc.db.transaction(() => {
  for (let i = 0; i < 260; i++) doc(i % 25 === 0 ? "return" : "sale", "posted", day(i)); // 260 документов за один день
  for (let i = 0; i < 5020; i++) doc("transfer", "transit", new Date(Date.UTC(2025, 0, 1) + i * 60_000).toISOString(), b.id);
  for (let i = 0; i < 300; i++) svc.db.run("INSERT INTO audit(created,action,entity,details) VALUES(?,?,?,?)", day(i), "probe", randomUUID(), "{}");
});
const snap = svc.snapshot({ from: "2026-10-19T00:00:00.000Z", to: "2026-10-19T23:59:59.999Z" }) as unknown as Record<string, unknown> & { documents: { kind: string; status: string }[]; audit: unknown[] };
const sales = snap.documents.filter((d) => d.kind === "sale" || d.kind === "return").length;
const transit = snap.documents.filter((d) => d.kind === "transfer" && d.status === "transit").length;
let problems = 0;
const line = (label: string, ok: boolean, detail: string) => {
  if (!ok) problems++;
  console.log(`${ok ? "PASS" : "DIFF"}  ${label.padEnd(74)} ${detail}`);
};
console.log(`в базе: 260 продаж/возвратов за один день, 5 020 перемещений «в пути», 300 записей журнала\n`);
console.log(`окно получает: продаж/возвратов ${sales}, перемещений в пути ${transit}, записей журнала ${snap.audit.length}\n`);
line("известно, сколько документов периода всего (documentTotal)", typeof snap.documentTotal === "number", `documentTotal = ${String(snap.documentTotal)}`);
line("известно, сколько перемещений «в пути» всего (transitTotal)", typeof snap.transitTotal === "number", `transitTotal = ${String(snap.transitTotal)}`);
line("известно, сколько записей журнала всего (auditTotal)", typeof snap.auditTotal === "number", `auditTotal = ${String(snap.auditTotal)}`);
const more = svc.snapshot({ from: "2026-10-19T00:00:00.000Z", to: "2026-10-19T23:59:59.999Z", documentLimit: 500, auditLimit: 500 } as never) as unknown as { documents: unknown[]; audit: unknown[] };
line("можно запросить больше (documentLimit/auditLimit)", more.audit.length > 200, `журнал при auditLimit=500: ${more.audit.length}; документов: ${more.documents.length}`);
console.log(`\nИТОГ: ${problems === 0 ? "PASS" : "ДЕФЕКТ: расхождений " + problems + " — окно не знает о скрытых записях и не может их получить"}`);
svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
process.exit(problems ? 1 : 0);
