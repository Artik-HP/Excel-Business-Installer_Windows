import { afterEach, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { Database } from "../src/core/database";
import { Ledger } from "../src/core/ledger";
const opened: Database[] = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});
function setup() {
  const db = new Database(":memory:");
  opened.push(db);
  const ledger = new Ledger(db);
  const store = ledger.saveStore({
    name: "Shop",
    address: "",
    contact: "",
    active: true,
  });
  const target = ledger.saveStore({
    name: "Warehouse",
    address: "",
    contact: "",
    active: true,
  });
  const product = ledger.saveProduct({
    sku: "SKU",
    name: "Tea",
    cost: 1000,
    price: 2000,
  });
  return { db, ledger, store, target, product };
}
const filter = { days: 30, expiring: false, limit: 500 };
it("selects FEFO / FIFO physically and preserves weighted-average costs and idempotency", () => {
  for (const policy of ["fifo", "fefo"] as const) {
    const { ledger, store, product } = setup();
    ledger.post({
      id: randomUUID(),
      kind: "receipt",
      store: store.id,
      lines: [
        {
          product: product.id,
          qty: 2000,
          price: 1000,
          batch: { code: "First", expiry: "2099-12-31" },
        },
      ],
    });
    ledger.post({
      id: randomUUID(),
      kind: "receipt",
      store: store.id,
      lines: [
        {
          product: product.id,
          qty: 2000,
          price: 3000,
          batch: { code: "Soon", expiry: "2098-01-01" },
        },
      ],
    });
    const input = {
      id: randomUUID(),
      kind: "sale" as const,
      store: store.id,
      lotPolicy: policy,
      lines: [{ product: product.id, qty: 1000 }],
    };
    const sale = ledger.post(input);
    ledger.post(input);
    expect(sale.cost).toBe(2000);
    expect(ledger.balance(store.id, product.id)).toEqual({
      qty: 3000,
      value: 6000,
    });
    const lots = ledger.lots.balances({ ...filter, store: store.id });
    expect(
      lots.find((l) => l.code === (policy === "fifo" ? "First" : "Soon"))?.qty,
    ).toBe(1000);
  }
});
it("blocks expired sales atomically, while permitting writeoff with traceable expiry", () => {
  const { ledger, store, product, db } = setup();
  ledger.post({
    id: randomUUID(),
    kind: "receipt",
    store: store.id,
    lines: [
      {
        product: product.id,
        qty: 2000,
        batch: { code: "Expired", expiry: "2000-01-01" },
      },
    ],
  });
  const count = () =>
    db.one<{ n: number }>("SELECT COUNT(*) n FROM documents")!.n;
  const before = count();
  expect(() =>
    ledger.post({
      id: randomUUID(),
      kind: "sale",
      store: store.id,
      lines: [{ product: product.id, qty: 1000 }],
    }),
  ).toThrow("партий");
  expect(count()).toBe(before);
  expect(ledger.balance(store.id, product.id).qty).toBe(2000);
  expect(ledger.lots.balances({ ...filter, expiring: true })[0].expired).toBe(
    true,
  );
  ledger.post({
    id: randomUUID(),
    kind: "writeoff",
    store: store.id,
    lines: [{ product: product.id, qty: 1000 }],
  });
  expect(ledger.balance(store.id, product.id).qty).toBe(1000);
});
it("returns exact original batches and original costs after a change of average cost", () => {
  const { ledger, store, product } = setup();
  ledger.post({
    id: randomUUID(),
    kind: "receipt",
    store: store.id,
    lines: [
      { product: product.id, qty: 2000, price: 101, batch: { code: "A" } },
    ],
  });
  const sale = ledger.post({
    id: randomUUID(),
    kind: "sale",
    store: store.id,
    lines: [{ product: product.id, qty: 2000 }],
  });
  ledger.post({
    id: randomUUID(),
    kind: "receipt",
    store: store.id,
    lines: [
      { product: product.id, qty: 1000, price: 999, batch: { code: "B" } },
    ],
  });
  for (let i = 0; i < 2; i++)
    ledger.returnSale({
      id: randomUUID(),
      sale: sale.id,
      lines: [{ line: ledger.lines(sale.id)[0].id, qty: 1000 }],
    });
  expect(ledger.balance(store.id, product.id)).toEqual({
    qty: 3000,
    value: 1201,
  });
  expect(ledger.lots.balances(filter).find((l) => l.code === "A")?.qty).toBe(
    2000,
  );
});
it("tracks serials through transit, receipt and return, refusing duplicate serials", () => {
  const { ledger, store, target, product, db } = setup();
  ledger.post({
    id: randomUUID(),
    kind: "receipt",
    store: store.id,
    lines: [
      {
        product: product.id,
        qty: 2000,
        batch: { code: "Serials", serials: ["S1", "S2"] },
      },
    ],
  });
  expect(() =>
    ledger.post({
      id: randomUUID(),
      kind: "receipt",
      store: store.id,
      lines: [
        {
          product: product.id,
          qty: 1000,
          batch: { code: "Other", serials: ["S1"] },
        },
      ],
    }),
  ).toThrow("Серийный номер");
  const transfer = ledger.post({
    id: randomUUID(),
    kind: "transfer",
    store: store.id,
    target: target.id,
    lines: [{ product: product.id, qty: 1000, batch: { serials: ["S2"] } }],
  });
  expect(
    ledger.lots.balances(filter).find((l) => l.serial === "S2"),
  ).toBeUndefined();
  ledger.receiveTransfer(transfer.id);
  ledger.receiveTransfer(transfer.id);
  expect(
    ledger.lots.balances(filter).find((l) => l.serial === "S2")?.store,
  ).toBe(target.id);
  const sale = ledger.post({
    id: randomUUID(),
    kind: "sale",
    store: target.id,
    lines: [{ product: product.id, qty: 1000, batch: { serials: ["S2"] } }],
  });
  ledger.returnSale({
    id: randomUUID(),
    sale: sale.id,
    lines: [{ line: ledger.lines(sale.id)[0].id, qty: 1000 }],
  });
  const returned = ledger.lots.balances(filter).find((l) => l.serial === "S2")!;
  expect(returned.qty).toBe(1000);
  expect(ledger.lots.movements(returned.id, 200)).toHaveLength(5);
  expect(() => db.run("DELETE FROM lot_movements")).toThrow("неизменяемы");
});
it("rolls back an entire multi-line receipt if a later serial is invalid", () => {
  const { ledger, store, product, db } = setup();
  const second = ledger.saveProduct({ sku: "B", name: "B" });
  expect(() =>
    ledger.post({
      id: randomUUID(),
      kind: "receipt",
      store: store.id,
      lines: [
        { product: product.id, qty: 1000, batch: { code: "Valid" } },
        { product: second.id, qty: 2000, batch: { serials: ["S1"] } },
      ],
    }),
  ).toThrow("Число");
  expect(ledger.balance(store.id, product.id).qty).toBe(0);
  expect(db.one<{ n: number }>("SELECT COUNT(*) n FROM lots")!.n).toBe(0);
});
