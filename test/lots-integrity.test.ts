import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Database } from "../src/core/database";
import { Service } from "../src/core/service";

// Проверка целостности сверяет партии: остаток партии = сумма её движений,
// сумма партий товара = остаток товара в точке.
const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) s.db.close();
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-lots-int-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const store = svc.ledger.saveStore({
    name: "Точка",
    address: "",
    contact: "",
    active: true,
  });
  const other = svc.ledger.saveStore({
    name: "Склад",
    address: "",
    contact: "",
    active: true,
  });
  const product = svc.ledger.saveProduct({ sku: "INT-1", name: "Товар" });
  svc.ledger.post({
    id: randomUUID(),
    kind: "receipt",
    store: store.id,
    lines: [{ product: product.id, qty: 5000, price: 100 }],
  });
  return { svc, store, other, product };
}
const issues = (svc: Service) => Database.diagnose(svc.db.file, true).issues;

describe("Lot integrity diagnosis", () => {
  it("accepts a database after receipt, sale and an open transfer", () => {
    const { svc, store, other, product } = setup();
    svc.ledger.post({
      id: randomUUID(),
      kind: "sale",
      store: store.id,
      lines: [{ product: product.id, qty: 1000 }],
    });
    svc.ledger.post({
      id: randomUUID(),
      kind: "transfer",
      store: store.id,
      target: other.id,
      lines: [{ product: product.id, qty: 2000 }],
    });
    expect(issues(svc)).toEqual([]);
  });

  it("detects a lot balance that differs from its movements", () => {
    const { svc } = setup();
    svc.db.run("UPDATE lot_balances SET qty=qty+1000");
    expect(issues(svc).length).toBeGreaterThan(0);
  });

  it("detects lot balances that differ from the product balance even when movements agree", () => {
    const { svc } = setup();
    svc.db.run("UPDATE balances SET qty=qty+1000");
    expect(issues(svc).some((i) => i.includes("партий"))).toBe(true);
  });

  it("detects a lot movement without a balance row", () => {
    const { svc } = setup();
    const lot = svc.db.one<{ lot: string; store: string }>(
      "SELECT lot,store FROM lot_balances LIMIT 1",
    )!;
    svc.db.run(
      "INSERT INTO lot_movements(document,line,lot,store,qty,source,created) VALUES(NULL,NULL,?,?,?,NULL,?)",
      lot.lot,
      lot.store,
      1000,
      new Date().toISOString(),
    );
    expect(issues(svc).length).toBeGreaterThan(0);
  });
});
