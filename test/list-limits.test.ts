import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";
import { actions } from "../src/shared/contracts";
import { TRANSIT_LIST_LIMIT } from "../src/shared/limits";

// Проход 2, 19.10.2026: списки документов и журнала в снимке ограничены (200 последних), а окно не знало, что часть
// записей не показана, и не могло их получить: при 260 документах за день первые 60 (в том числе продажи, по которым нужен
// возврат) были недоступны. Теперь снимок сообщает итоги (`documentTotal`, `transitTotal`, `auditTotal`), а размер списков
// запрашивается (`documentLimit`, `auditLimit`).
const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const svc of services.splice(0)) {
    svc.workflow.dispose();
    svc.db.close();
  }
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function build(options: { sales?: number; receipts?: number; transit?: number; audit?: number; otherStore?: number }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-limits-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const a = svc.ledger.saveStore({ name: "А", address: "", contact: "", active: true });
  const b = svc.ledger.saveStore({ name: "Б", address: "", contact: "", active: true });
  const insert = (kind: string, store: string, status: string, created: string, target: string | null) => {
    const id = randomUUID();
    svc.db.run("INSERT INTO documents(id,kind,store,target,status,created,total,cost,discount,note,reference,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", id, kind, store, target, status, created, 1000, 500, 0, "", null, id);
    return id;
  };
  const day = (i: number) => new Date(Date.UTC(2026, 9, 19, 8, 0, 0) + i * 1000).toISOString();
  svc.db.transaction(() => {
    for (let i = 0; i < (options.sales ?? 0); i++) insert(i % 25 === 0 ? "return" : "sale", a.id, "posted", day(i), null);
    for (let i = 0; i < (options.otherStore ?? 0); i++) insert("sale", b.id, "posted", day(i), null);
    // приходы чередуются с продажами по времени: полсекунды после продажи с тем же номером
    for (let i = 0; i < (options.receipts ?? 0); i++) insert("receipt", a.id, "posted", new Date(Date.parse(day(i)) + 500).toISOString(), null);
    for (let i = 0; i < (options.transit ?? 0); i++) insert("transfer", a.id, "transit", new Date(Date.UTC(2025, 0, 1) + i * 60_000).toISOString(), b.id);
    for (let i = 0; i < (options.audit ?? 0); i++) svc.db.run("INSERT INTO audit(created,action,entity,details) VALUES(?,?,?,?)", day(i), "probe", randomUUID(), "{}");
  });
  return { svc, a, b };
}
const day = { from: "2026-10-19T00:00:00.000Z", to: "2026-10-19T23:59:59.999Z" };

describe("снимок сообщает, сколько записей не показано", () => {
  it("260 документов за день: по умолчанию 200, итог 260, больше — по запросу", () => {
    const { svc } = build({ sales: 260 });
    const first = svc.snapshot(day);
    expect(first.documents).toHaveLength(200);
    expect(first.documentTotal).toBe(260);
    // последние документы идут первыми: пропущены самые давние
    expect(first.documents[0].created > first.documents[199].created).toBe(true);
    const more = svc.snapshot({ ...day, documentLimit: 400 });
    expect(more.documents).toHaveLength(260);
    expect(more.documentTotal).toBe(260);
    // вся выдача содержит каждый документ ровно один раз
    expect(new Set(more.documents.map((d) => d.id)).size).toBe(260);
    // граница: ровно 200 документов — нечего скрывать
    const exact = build({ sales: 200 }).svc.snapshot(day);
    expect(exact.documents).toHaveLength(200);
    expect(exact.documentTotal).toBe(200);
  });

  it("продажи и возвраты считаются отдельно от остальных документов: подпись раздела «Продажи» не включает приходы", () => {
    // 150 продаж и 120 приходов вперемежку: из последних 200 документов продаж примерно 100, а всего их 150
    const { svc } = build({ sales: 150, receipts: 120 });
    const first = svc.snapshot(day);
    expect(first.documents).toHaveLength(200);
    expect(first.documentTotal).toBe(270);
    expect(first.salesTotal).toBe(150);
    const shownSales = first.documents.filter((d) => d.kind === "sale" || d.kind === "return").length;
    expect(shownSales).toBeLessThan(150); // часть продаж не показана — об этом и должна сказать подпись
    expect(shownSales).toBeGreaterThan(80);
    // последние документы: в выдачу входят самые новые, скрыты самые давние продажи
    const hiddenSales = svc.db
      .all<{ created: string }>("SELECT created FROM documents WHERE kind IN ('sale','return') ORDER BY created DESC")
      .slice(shownSales);
    const oldestShown = first.documents[first.documents.length - 1].created;
    for (const row of hiddenSales) expect(row.created < oldestShown).toBe(true);
    // «ещё» доводит до всех продаж
    const more = svc.snapshot({ ...day, documentLimit: 400 });
    expect(more.documents.filter((d) => d.kind === "sale" || d.kind === "return")).toHaveLength(150);
    expect(more.salesTotal).toBe(150);
    // если документов меньше предела, итоги берутся из самой выдачи
    const small = build({ sales: 7, receipts: 5 }).svc.snapshot(day);
    expect(small.documentTotal).toBe(12);
    expect(small.salesTotal).toBe(7);
  });

  it("итог документов считается по точке и периоду, а не по всей базе", () => {
    const { svc, a } = build({ sales: 30, otherStore: 50 });
    expect(svc.snapshot({ ...day, store: a.id }).documentTotal).toBe(30);
    expect(svc.snapshot(day).documentTotal).toBe(80);
    expect(svc.snapshot({ from: "2030-01-01T00:00:00.000Z" }).documentTotal).toBe(0);
  });

  it(`перемещений «в пути» больше ${TRANSIT_LIST_LIMIT}: отдаются самые давние, итог известен, остальные появятся после получения`, () => {
    const { svc } = build({ transit: TRANSIT_LIST_LIMIT + 20, sales: 10 });
    const snap = svc.snapshot(day);
    const transit = snap.documents.filter((d) => d.kind === "transfer" && d.status === "transit");
    expect(snap.transitTotal).toBe(TRANSIT_LIST_LIMIT + 20);
    expect(transit).toHaveLength(TRANSIT_LIST_LIMIT);
    // самые давние первыми: последнее по времени перемещение (20 штук) в список не попало
    const newest = svc.db.all<{ id: string }>("SELECT id FROM documents WHERE kind='transfer' AND status='transit' ORDER BY created DESC LIMIT 20").map((r) => r.id);
    for (const id of newest) expect(transit.some((d) => d.id === id)).toBe(false);
    // получение самого давнего освобождает место: следующее по давности появляется в списке
    const oldest = svc.db.one<{ id: string }>("SELECT id FROM documents WHERE kind='transfer' AND status='transit' ORDER BY created ASC LIMIT 1")!.id;
    svc.db.run("UPDATE documents SET status='received' WHERE id=?", oldest);
    const after = svc.snapshot(day);
    expect(after.transitTotal).toBe(TRANSIT_LIST_LIMIT + 19);
    expect(after.documents.filter((d) => d.kind === "transfer" && d.status === "transit")).toHaveLength(TRANSIT_LIST_LIMIT);
  });

  it("журнал: последние 200, итог и увеличение по запросу", () => {
    const { svc } = build({ audit: 300 });
    const first = svc.snapshot({});
    expect(first.audit).toHaveLength(200);
    expect(first.auditTotal).toBeGreaterThanOrEqual(300);
    const more = svc.snapshot({ auditLimit: 2000 });
    expect(more.audit).toHaveLength(first.auditTotal);
    // новые записи идут первыми
    expect(more.audit[0].id).toBeGreaterThan(more.audit[more.audit.length - 1].id);
  });

  it("запрашиваемые размеры ограничены схемой: от 50 до 2000", () => {
    for (const bad of [0, 49, 2001, 1.5, "200"])
      expect(actions.snapshot.safeParse({ documentLimit: bad }).success, String(bad)).toBe(false);
    for (const bad of [0, 49, 2001])
      expect(actions.snapshot.safeParse({ auditLimit: bad }).success, String(bad)).toBe(false);
    expect(actions.snapshot.parse({}).documentLimit).toBe(200);
    expect(actions.snapshot.parse({}).auditLimit).toBe(200);
    expect(actions.snapshot.parse({ documentLimit: 2000, auditLimit: 50 })).toMatchObject({ documentLimit: 2000, auditLimit: 50 });
  });
});
