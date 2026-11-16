// Воспроизведение: перемещение «в пути» должно оставаться видимым для подтверждения получения,
// сколько бы документов ни было проведено после него и какой бы период ни выбран на экране.
// Запуск: npx tsx audit-evidence/20261018-claude-audit/transit-visibility-probe.mts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-transit-"));
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
let failed = 0;
const check = (title: string, cond: boolean, detail = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${title}${detail ? " — " + detail : ""}`);
  if (!cond) failed++;
};
try {
  const a = await x("storeSave", { name: "Склад А" });
  const b = await x("storeSave", { name: "Магазин Б" });
  const p = await x("productSave", { sku: "T-1", name: "Товар", price: 1000, cost: 500 });
  await x("post", { id: randomUUID(), kind: "receipt", store: a.id, lines: [{ product: p.id, qty: 1000 * 500 }], created: "2026-09-01T09:00:00.000Z" });
  const transferId = randomUUID();
  await x("post", { id: transferId, kind: "transfer", store: a.id, target: b.id, lines: [{ product: p.id, qty: 10_000 }], created: "2026-09-02T09:00:00.000Z" });
  const early = await x("snapshot", {});
  check("сразу после отправки перемещение видно", early.documents.some((d: { id: string }) => d.id === transferId));
  for (let i = 0; i < 205; i++)
    await x("post", { id: randomUUID(), kind: "sale", store: a.id, lines: [{ product: p.id, qty: 1000 }], created: new Date(Date.UTC(2026, 9, 1, 8, 0, 0) + i * 60_000).toISOString() });
  const late = await x("snapshot", {});
  check("после 205 новых документов перемещение «в пути» по-прежнему в снимке", late.documents.some((d: { id: string }) => d.id === transferId), `документов в снимке: ${late.documents.length}`);
  check("в снимке 200 последних документов и одно ожидающее перемещение", late.documents.length === 201, `документов: ${late.documents.length}`);
  check("порядок — от новых к старым", late.documents.every((d: { created: string }, i: number, all: { created: string }[]) => i === 0 || all[i - 1].created >= d.created));
  const narrow = await x("snapshot", { from: "2026-10-01T00:00:00.000Z", to: "2026-10-31T23:59:59.999Z" });
  check("при выбранном периоде (октябрь) перемещение «в пути» из сентября остаётся видимым", narrow.documents.some((d: { id: string }) => d.id === transferId));
  const store = await x("snapshot", { store: b.id });
  check("фильтр по магазину-получателю тоже показывает ожидающее перемещение", store.documents.some((d: { id: string }) => d.id === transferId));
  const other = await x("storeSave", { name: "Чужой" });
  const unrelated = await x("snapshot", { store: other.id });
  check("посторонний магазин ожидающее перемещение не видит", !unrelated.documents.some((d: { id: string }) => d.id === transferId));
  const recvDoc = await x("receiveTransfer", { id: transferId });
  check("получение работает", recvDoc.status === "received");
  const after = await x("snapshot", {});
  check("после получения в снимке снова ровно 200 последних документов", after.documents.length === 200, `документов: ${after.documents.length}`);
} finally {
  svc.workflow.dispose();
  svc.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `\nПРОВАЛЕНО проверок: ${failed}` : "\nвсе проверки пройдены");
process.exit(failed ? 1 : 0);
