import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { StoreCompareRow } from "../src/shared/analysis";
import { capabilityOf } from "../src/shared/permissions";
import { cleanup, emptyReceipt, network } from "./helpers/smart-ledger";

afterEach(cleanup);

describe("Store comparison report", () => {
  it("compares stock, reserves, goods in transit, low stock and net sales per store, read-only", async () => {
    const c = network();
    const before = JSON.stringify(c.svc.db.one("SELECT (SELECT COUNT(*) FROM documents) d,(SELECT COUNT(*) FROM audit) a"));
    const rows = await c.call<StoreCompareRow[]>("storeCompare", {});
    expect(JSON.stringify(c.svc.db.one("SELECT (SELECT COUNT(*) FROM documents) d,(SELECT COUNT(*) FROM audit) a"))).toBe(before);
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(rows.map((r) => r.name)).toEqual(["Магазин 1", "Магазин 2", "Магазин 3", "Магазин 4", "Магазин 5"]);
    expect(by["Магазин 1"]).toMatchObject({ positions: 2, stockQty: 17000 });
    expect(by["Магазин 2"]).toMatchObject({ positions: 1, stockQty: 12000, soldQty: 8000, revenue: 12000, profit: 4000 });
    expect(by["Магазин 5"]).toMatchObject({ stockQty: 7000, soldQty: 5000 });
    expect(by["Магазин 2"].turnoverDays).toBe(45);
    // в магазине 1 продан только SKU-2: срок для остальных расчётом не искажается
    expect(by["Магазин 1"].soldQty).toBe(1000);
  });

  it("subtracts returns, shows goods in transit and reports the period boundaries", async () => {
    const c = network();
    const sale = c.svc.db.one<{ id: string }>("SELECT d.id FROM documents d WHERE d.kind='sale' AND d.store=? ORDER BY d.created LIMIT 1", c.S[2].id)!;
    const line = c.l.lines(sale.id)[0];
    c.l.returnSale({ id: randomUUID(), sale: sale.id, lines: [{ line: line.id, qty: 2000 }] });
    const spec = emptyReceipt(c);
    const plan = await c.preview(spec);
    await c.post(plan, spec);
    const rows = await c.call<StoreCompareRow[]>("storeCompare", {});
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by["Магазин 2"].soldQty).toBe(6000);
    expect(by["Магазин 2"].revenue).toBe(9000);
    // SKU-1: по 10 каждому из двух получателей + по 1 штуке SKU-3 из магазина 3
    expect(by["Магазин 2"].incoming).toBe(11000);
    expect(by["Магазин 5"].incoming).toBe(11000);
    expect(by["Магазин 1"].stockQty).toBe(7000);
    // период без продаж: суммы нулевые, срок в днях не определён
    const empty = await c.call<StoreCompareRow[]>("storeCompare", { from: "2000-01-01T00:00:00.000Z", to: "2000-01-31T00:00:00.000Z" });
    expect(empty.every((r) => r.soldQty === 0 && r.revenue === 0 && r.turnoverDays === null)).toBe(true);
  });

  it("is a reports-level read", () => {
    expect(capabilityOf("storeCompare")).toBe("reports");
  });
});
