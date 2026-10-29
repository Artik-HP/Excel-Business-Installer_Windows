import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";
import { actions, type Action, type Document } from "../src/shared/contracts";
import { capabilityOf } from "../src/shared/permissions";
import type {
  BulkTransferInput,
  BulkTransferPreview,
  BulkTransferPage,
} from "../src/shared/bulk-transfer";
const services: Service[] = [],
  dirs: string[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-bulk-stock-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const l = svc.ledger;
  const from = l.saveStore({
    name: "Центр",
    address: "",
    contact: "",
    active: true,
  });
  const to = l.saveStore({
    name: "Южный",
    address: "",
    contact: "",
    active: true,
  });
  const third = l.saveStore({
    name: "Склад",
    address: "",
    contact: "",
    active: true,
    kind: "warehouse",
  });
  const tea = l.saveProduct({
    sku: "0001",
    name: "Чай чорний",
    category: "Чай",
    cost: 1234,
    price: 2500,
  });
  const coffee = l.saveProduct({
    sku: "C%_2",
    name: "Кофе",
    category: "Кофе",
    cost: 2000,
    price: 3000,
  });
  const receipt = (
    store: string,
    product: string,
    qty: number,
    price?: number,
  ) =>
    l.post({
      id: randomUUID(),
      kind: "receipt",
      store,
      lines: [{ product, qty, price }],
    });
  receipt(from.id, tea.id, 10000);
  receipt(from.id, coffee.id, 8000);
  receipt(third.id, tea.id, 3000);
  const call = <T>(action: Action, input: unknown) =>
    svc.execute(action, input) as Promise<T>;
  const input: BulkTransferInput = {
    store: from.id,
    target: to.id,
    lotPolicy: "fefo",
    note: "Тест",
    lines: [
      { product: tea.id, qty: 3000 },
      { product: coffee.id, qty: 2000 },
    ],
  };
  const preview = () => call<BulkTransferPreview>("bulkTransferPreview", input);
  const send = (p: BulkTransferPreview, id = randomUUID()) =>
    call<Document>("bulkTransferPost", {
      ...p.input,
      id,
      hash: p.hash,
      confirm: true,
    });
  const snapshot = () =>
    JSON.stringify(
      ["documents", "movements", "lot_movements", "audit"].map((t) =>
        svc.db.one(`SELECT COUNT(*) n FROM ${t}`),
      ),
    );
  return {
    svc,
    l,
    from,
    to,
    third,
    tea,
    coffee,
    receipt,
    call,
    input,
    preview,
    send,
    snapshot,
  };
}
describe("Bulk inventory transfer", () => {
  it("never guesses an AI transfer source or target when store names are ambiguous", () => {
    const c = setup();
    c.l.saveStore({ name: "центр", address: "", contact: "", active: true });
    const before = c.snapshot();
    const query = "Перемести все товары из «Центр» в «Южный»";
    for (const modelAnswer of [
      undefined,
      JSON.stringify({
        name: "stockTransfer",
        from: "Центр",
        to: "Южный",
        selection: { kind: "all" },
      }),
      JSON.stringify({
        name: "stockTransfer",
        from: "Южный",
        to: "Центр",
        selection: { kind: "all" },
      }),
    ]) {
      const plan = c.svc.assistant.plan({ query, modelAnswer });
      expect(plan).toMatchObject({ intent: null, steps: [], preview: null });
      expect(plan.warnings.join(" ")).toMatch(/несколь|неоднознач/i);
      expect(c.snapshot()).toBe(before);
    }
  });
  it("rejects an oversized all selection instead of silently transferring a partial catalog", async () => {
    const c = setup();
    c.svc.db
      .run(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<501)
      INSERT INTO products(id,sku,name,brand,description,unit,cost,price,minimum,active,tax,created,updated)
      SELECT printf('00000000-0000-4000-8000-%012d',i),'B-'||i,'Массовый товар '||i,p.brand,p.description,p.unit,p.cost,p.price,p.minimum,p.active,p.tax,p.created,p.updated FROM n CROSS JOIN products p WHERE p.sku='0001'`);
    c.svc.db.run(
      "INSERT INTO balances(store,product,qty,value) SELECT ?,id,1000,1000 FROM products WHERE sku LIKE 'B-%'",
      c.from.id,
    );
    const before = c.snapshot();
    await expect(
      c.call("bulkTransferSelect", {
        store: c.from.id,
        target: c.to.id,
        selection: { kind: "all" },
      }),
    ).rejects.toThrow("больше 500");
    expect(c.snapshot()).toBe(before);
    const page = await c.call<BulkTransferPage>("bulkTransferItems", {
      store: c.from.id,
      limit: 50,
      offset: 50,
    });
    expect(page.total).toBe(503);
    expect(page.rows).toHaveLength(50);
  });
  it("supports thousandths for weight goods and never treats in-transit goods as free stock", async () => {
    const c = setup();
    const weight = c.l.saveProduct({
      sku: "KG",
      name: "Весовой",
      unit: "kg",
      cost: 1234,
      price: 2500,
    });
    c.receipt(c.from.id, weight.id, 6250);
    const p = await c.call<BulkTransferPreview>("bulkTransferPreview", {
      ...c.input,
      lines: [{ product: weight.id, qty: 1250 }],
    });
    await c.send(p);
    expect(c.l.balance(c.from.id, weight.id).qty).toBe(5000);
    await expect(
      c.call("bulkTransferSelect", {
        store: c.to.id,
        target: c.third.id,
        selection: { kind: "skus", skus: ["KG"] },
      }),
    ).rejects.toThrow("Нет свободного");
  });
  it("previews without writes, dispatches one document atomically and receives it separately", async () => {
    const c = setup(),
      before = c.snapshot(),
      p = await c.preview();
    expect(c.snapshot()).toBe(before);
    expect(p.lines.map((l) => l.sending)).toEqual([3000, 2000]);
    expect(p.cost).toBe(7702);
    const doc = await c.send(p);
    expect(doc.status).toBe("transit");
    expect(c.l.balance(c.from.id, c.tea.id).qty).toBe(7000);
    expect(c.l.balance(c.to.id, c.tea.id).qty).toBe(0);
    expect(
      c.svc.db.all("SELECT * FROM lines WHERE document=?", doc.id),
    ).toHaveLength(2);
    await c.call("receiveTransfer", { id: doc.id });
    expect(c.l.balance(c.to.id, c.tea.id)).toEqual({ qty: 3000, value: 3702 });
    await c.call("receiveTransfer", { id: doc.id });
    expect(c.l.balance(c.to.id, c.tea.id).qty).toBe(3000);
  });
  it("supports another store/warehouse as source, literal SKU search and excludes reservations", async () => {
    const c = setup();
    c.l.reserve({
      store: c.from.id,
      product: c.tea.id,
      qty: 4000,
      customer: "A",
      note: "",
    });
    const page = await c.call<BulkTransferPage>("bulkTransferItems", {
      store: c.from.id,
      search: "ЧАЙ",
    });
    expect(page.rows[0].available).toBe(6000);
    expect(
      (
        await c.call<BulkTransferPage>("bulkTransferItems", {
          store: c.from.id,
          search: "%_",
        })
      ).rows.map((r) => r.sku),
    ).toEqual(["C%_2"]);
    const p = await c.call<BulkTransferPreview>("bulkTransferSelect", {
      store: c.third.id,
      target: c.from.id,
      selection: { kind: "all" },
    });
    expect(p.lines).toHaveLength(1);
    expect(p.lines[0].sending).toBe(3000);
    await c.send(p);
    expect(c.l.balance(c.third.id, c.tea.id).qty).toBe(0);
    const all = await c.call<BulkTransferPreview>("bulkTransferSelect", {
      store: c.from.id,
      target: c.to.id,
      selection: { kind: "category", category: "Чай" },
    });
    expect(all.lines[0].sending).toBe(6000);
  });
  it("rejects stale stock/reservations/catalog and keeps every row unchanged", async () => {
    for (const mutation of ["stock", "reserve", "catalog"]) {
      const c = setup(),
        p = await c.preview();
      if (mutation === "stock") c.receipt(c.from.id, c.tea.id, 1000);
      if (mutation === "reserve")
        c.l.reserve({
          store: c.from.id,
          product: c.tea.id,
          qty: 1000,
          customer: "",
          note: "",
        });
      if (mutation === "catalog")
        c.l.saveProduct({ ...c.tea, name: "Новое имя" });
      const before = c.snapshot();
      await expect(c.send(p)).rejects.toThrow("обновите предпросмотр");
      expect(c.snapshot()).toBe(before);
      expect(c.l.balance(c.from.id, c.coffee.id).qty).toBe(8000);
    }
  });
  it("retries a dispatched UUID idempotently, but rejects another payload with that UUID", async () => {
    const c = setup(),
      p = await c.preview(),
      id = randomUUID();
    const a = await c.send(p, id),
      before = c.snapshot();
    expect((await c.send(p, id)).id).toBe(a.id);
    expect(c.snapshot()).toBe(before);
    await expect(
      c.call("bulkTransferPost", {
        ...p.input,
        id,
        hash: p.hash,
        confirm: true,
        note: "Другое",
      }),
    ).rejects.toThrow("Идентификатор");
    expect(c.snapshot()).toBe(before);
  });
  it("rejects bad quantities, duplicate items, identical/archived stores and forged/absent confirmation", async () => {
    const c = setup();
    for (const input of [
      { ...c.input, target: c.from.id },
      { ...c.input, lines: [c.input.lines[0], c.input.lines[0]] },
      { ...c.input, lines: [{ product: c.tea.id, qty: 500 }] },
      { ...c.input, lines: [{ product: c.tea.id, qty: 11000 }] },
    ])
      await expect(c.call("bulkTransferPreview", input)).rejects.toThrow();
    const p = await c.preview();
    expect(
      actions.bulkTransferPost.safeParse({
        ...p.input,
        id: randomUUID(),
        hash: p.hash,
      }).success,
    ).toBe(false);
    await expect(
      c.call("bulkTransferPost", {
        ...p.input,
        id: randomUUID(),
        hash: "0".repeat(64),
        confirm: true,
      }),
    ).rejects.toThrow("обновите предпросмотр");
    c.l.saveStore({ ...c.to, active: false });
    await expect(c.preview()).rejects.toThrow("отключён");
  });
  it("rolls back all document and balance writes if lot allocation of a later line fails", async () => {
    const c = setup();
    c.svc.db.run(
      "UPDATE lot_balances SET qty=0 WHERE store=? AND lot IN (SELECT id FROM lots WHERE product=?)",
      c.from.id,
      c.coffee.id,
    );
    const p = await c.preview(),
      before = c.snapshot();
    await expect(c.send(p)).rejects.toThrow("партий");
    expect(c.snapshot()).toBe(before);
    expect(c.l.balance(c.from.id, c.tea.id).qty).toBe(10000);
  });
  it("enforces stock permission and never accepts more than 500 selected lines", async () => {
    const c = setup(),
      p = await c.preview();
    expect(capabilityOf("bulkTransferPost")).toBe("stock");
    await expect(
      c.svc.execute(
        "bulkTransferPost",
        { ...p.input, id: randomUUID(), hash: p.hash, confirm: true },
        undefined,
        undefined,
        undefined,
        ["read"],
      ),
    ).rejects.toThrow("прав");
    expect(
      actions.bulkTransferPreview.safeParse({
        ...c.input,
        lines: Array.from({ length: 501 }, () => c.input.lines[0]),
      }).success,
    ).toBe(false);
  });
  it("AI produces a real readonly preview and a confirmed stock action, never a direct write", () => {
    const c = setup(),
      before = c.snapshot();
    const plan = c.svc.assistant.plan({
      query: "Перемести все товары из «Центр» в «Южный»",
    });
    expect(plan.intent?.name).toBe("stockTransfer");
    expect(plan.preview!.rows).toHaveLength(2);
    expect(plan.steps[1].call?.action).toBe("bulkTransferPost");
    expect(c.snapshot()).toBe(before);
    const missing = c.svc.assistant.plan({
      query: "Перемести все товары из «Нет такого» в «Южный»",
    });
    expect(missing).toMatchObject({ intent: null, steps: [] });
    const external = c.svc.assistant.plan({
      query: "Перемести все товары",
      modelAnswer: JSON.stringify({
        name: "stockTransfer",
        from: "Нет такого",
        to: "Южный",
        selection: { kind: "all" },
      }),
    });
    expect(external).toMatchObject({ intent: null, steps: [] });
  });
});
