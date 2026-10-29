import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";

const services: Service[] = [],
  dirs: string[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-lots-plan-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const a = svc.ledger.saveStore({ name: "A", address: "", contact: "", active: true });
  const b = svc.ledger.saveStore({ name: "B", address: "", contact: "", active: true });
  const p = svc.ledger.saveProduct({ sku: "P", name: "Товар", cost: 100, price: 200 });
  return { svc, a, b, p };
}

describe("lot selection stays proportional to the product, not to the whole store", () => {
  it("looks lots up by product first and by (store, lot) key second", () => {
    const { svc, a, p } = setup();
    const seen: string[] = [];
    const original = svc.db.all.bind(svc.db);
    svc.db.all = ((sql: string, ...params: unknown[]) => {
      if (/FROM lots l .*JOIN lot_balances b/.test(sql)) seen.push(sql);
      return (original as (s: string, ...p: unknown[]) => unknown)(sql, ...params);
    }) as typeof svc.db.all;
    svc.ledger.post({ id: randomUUID(), kind: "receipt", store: a.id, lines: [{ product: p.id, qty: 5000 }] });
    svc.ledger.post({ id: randomUUID(), kind: "sale", store: a.id, lines: [{ product: p.id, qty: 1000 }] });
    expect(seen.length).toBeGreaterThan(0);
    const plan = (svc.db.db.prepare("EXPLAIN QUERY PLAN " + seen[0]).all("p", "s") as { detail: string }[]).map((r) => r.detail).join(" | ");
    // первым читается индекс партий по товару; остаток в магазине — точный поиск по первичному ключу
    expect(plan).toMatch(/SEARCH l USING INDEX \S+ \(product=\?\)/);
    expect(plan).toMatch(/SEARCH b USING INDEX \S+ \(store=\? AND lot=\?\)/);
    expect(plan).not.toMatch(/SCAN/);
  });

  it("still takes the earliest expiry first (FEFO) and the oldest first (FIFO)", () => {
    const { svc, a, p } = setup();
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const receipt = (code: string, expiry: string, qty: number) =>
      svc.ledger.post({ id: randomUUID(), kind: "receipt", store: a.id, lines: [{ product: p.id, qty, batch: { code, expiry, serials: [] } }] });
    receipt("late", day(90), 3000);
    receipt("soon", day(10), 3000);
    svc.ledger.post({ id: randomUUID(), kind: "sale", store: a.id, lotPolicy: "fefo", lines: [{ product: p.id, qty: 2000 }] });
    const left = (code: string) =>
      svc.db.one<{ q: number }>("SELECT COALESCE(SUM(b.qty),0) q FROM lot_balances b JOIN lots l ON l.id=b.lot WHERE l.code=? AND b.store=?", code, a.id)!.q;
    expect(left("soon")).toBe(1000);
    expect(left("late")).toBe(3000);
    svc.ledger.post({ id: randomUUID(), kind: "sale", store: a.id, lotPolicy: "fifo", lines: [{ product: p.id, qty: 3000 }] });
    // FIFO: сначала принятая раньше партия «late» (3000), остаток «soon» нетронут
    expect(left("late")).toBe(0);
    expect(left("soon")).toBe(1000);
  });
});
