import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "../src/core/database";
import { Ledger } from "../src/core/ledger";
import { Analytics } from "../src/core/analytics";
import { Service } from "../src/core/service";

// Аудит перемещений между точками (19.10): атомарность, повтор, сохранение количества и стоимости,
// резерв, неактивная точка-получатель, видимость груза «в пути».
const open: Database[] = [];
const services: Service[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const db of open.splice(0)) {
    try {
      db.close();
    } catch {
      /* already closed */
    }
  }
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
function setup() {
  const db = new Database(":memory:");
  open.push(db);
  const l = new Ledger(db);
  const store = (name: string) => l.saveStore({ name, address: "", contact: "", active: true });
  const A = store("Склад");
  const B = store("Магазин 1");
  const C = store("Магазин 2");
  const tea = l.saveProduct({ sku: "P-1", name: "Чай", cost: 3333, price: 5000 });
  const coffee = l.saveProduct({ sku: "P-2", name: "Кофе", cost: 7001, price: 9000 });
  const sugar = l.saveProduct({ sku: "P-3", name: "Сахар", cost: 600, price: 1000, unit: "kg" });
  l.post({
    id: randomUUID(),
    kind: "receipt",
    store: A.id,
    lines: [
      { product: tea.id, qty: 100_000, price: 3333 },
      { product: coffee.id, qty: 7_000, price: 7001 },
      { product: sugar.id, qty: 25_500, price: 600 },
    ],
  });
  return { db, l, A, B, C, tea, coffee, sugar };
}
const totals = (db: Database) => ({
  stock: db.one<{ q: number; v: number }>("SELECT COALESCE(SUM(qty),0) q,COALESCE(SUM(value),0) v FROM balances")!,
  transit: db.one<{ q: number; v: number }>(
    "SELECT COALESCE(SUM(l.qty),0) q,COALESCE(SUM(l.cost),0) v FROM documents d JOIN lines l ON l.document=d.id WHERE d.kind='transfer' AND d.status='transit'",
  )!,
});
const whole = (db: Database) => {
  const t = totals(db);
  return { q: t.stock.q + t.transit.q, v: t.stock.v + t.transit.v };
};

describe("перемещение между точками: атомарность и повтор", () => {
  it("документ с несколькими позициями не проводится частично, если на одну не хватает остатка", () => {
    const { db, l, A, B, tea, coffee } = setup();
    const docs = db.one<{ n: number }>("SELECT COUNT(*) n FROM documents")!.n;
    const before = JSON.stringify(l.balances());
    expect(() =>
      l.post({
        id: randomUUID(),
        kind: "transfer",
        store: A.id,
        target: B.id,
        lines: [
          { product: tea.id, qty: 10_000 },
          { product: coffee.id, qty: 8_000 },
        ],
      }),
    ).toThrow(/Недостаточно товара: Кофе/);
    expect(db.one<{ n: number }>("SELECT COUNT(*) n FROM documents")!.n).toBe(docs);
    expect(JSON.stringify(l.balances())).toBe(before);
    expect(totals(db).transit.q).toBe(0);
  });

  it("повтор того же документа возвращает его же, а тот же номер с другими данными отклоняется", () => {
    const { db, l, A, B, tea } = setup();
    const id = randomUUID();
    const input = { id, kind: "transfer" as const, store: A.id, target: B.id, lines: [{ product: tea.id, qty: 5_000 }] };
    const first = l.post(input);
    const stock = totals(db);
    const again = l.post(input);
    expect(again.id).toBe(first.id);
    expect(totals(db)).toEqual(stock);
    expect(db.one<{ n: number }>("SELECT COUNT(*) n FROM documents WHERE kind='transfer'")!.n).toBe(1);
    expect(() => l.post({ ...input, lines: [{ product: tea.id, qty: 1_000 }] })).toThrow(
      /Идентификатор операции уже использован/,
    );
    expect(totals(db)).toEqual(stock);
  });

  it("получение повторяется безопасно: товар зачисляется один раз", () => {
    const { db, l, A, B, tea } = setup();
    const doc = l.post({ id: randomUUID(), kind: "transfer", store: A.id, target: B.id, lines: [{ product: tea.id, qty: 5_000 }] });
    l.receiveTransfer(doc.id);
    l.receiveTransfer(doc.id);
    expect(l.balance(B.id, tea.id).qty).toBe(5_000);
    expect(l.balance(A.id, tea.id).qty).toBe(95_000);
    expect(db.one<{ n: number }>("SELECT COUNT(*) n FROM movements WHERE document=? AND store=?", doc.id, B.id)!.n).toBe(1);
  });

  it("отклоняются: та же точка, нет получателя, дубль позиции, ноль, дробное штучное, больше остатка", () => {
    const { l, A, B, tea } = setup();
    const base = { kind: "transfer" as const, store: A.id };
    const line = { product: tea.id, qty: 1_000 };
    expect(() => l.post({ ...base, id: randomUUID(), target: A.id, lines: [line] })).toThrow(/должны отличаться/);
    expect(() => l.post({ ...base, id: randomUUID(), lines: [line] })).toThrow(/должны отличаться/);
    expect(() => l.post({ ...base, id: randomUUID(), target: B.id, lines: [line, line] })).toThrow(/повторяющиеся товары/);
    expect(() => l.post({ ...base, id: randomUUID(), target: B.id, lines: [{ product: tea.id, qty: 0 }] })).toThrow(/положительным/);
    expect(() => l.post({ ...base, id: randomUUID(), target: B.id, lines: [{ product: tea.id, qty: 1_500 }] })).toThrow(/целого количества/);
    expect(() => l.post({ ...base, id: randomUUID(), target: B.id, lines: [{ product: tea.id, qty: 1_000_000 }] })).toThrow(/Недостаточно товара/);
    expect(l.balance(A.id, tea.id).qty).toBe(100_000);
  });

  it("зарезервированное нельзя переместить, свободную часть — можно", () => {
    const { l, A, C, tea } = setup();
    l.reserve({ store: A.id, product: tea.id, qty: 93_000, customer: "Клиент", note: "" });
    expect(() =>
      l.post({ id: randomUUID(), kind: "transfer", store: A.id, target: C.id, lines: [{ product: tea.id, qty: 10_000 }] }),
    ).toThrow(/в резерве/);
    expect(() =>
      l.post({ id: randomUUID(), kind: "transfer", store: A.id, target: C.id, lines: [{ product: tea.id, qty: 7_000 }] }),
    ).not.toThrow();
  });
});

describe("перемещение между точками: количество и стоимость не теряются", () => {
  it("остатки плюс груз в пути равны исходному количеству и стоимости на каждом шаге", () => {
    const { db, l, A, B, C, tea, coffee, sugar } = setup();
    const start = whole(db);
    const ids: string[] = [];
    // дробные доли копеек: себестоимость переносится по средневзвешенной, остаток забирает последний перенос
    const steps: [string, string, [string, number][]][] = [
      [A.id, B.id, [[tea.id, 33_000], [coffee.id, 3_000], [sugar.id, 10_250]]],
      [A.id, C.id, [[tea.id, 33_000], [sugar.id, 3_333]]],
      [A.id, B.id, [[tea.id, 1_000], [coffee.id, 1_000]]],
      [A.id, C.id, [[tea.id, 33_000], [coffee.id, 3_000], [sugar.id, 11_917]]],
    ];
    for (const [from, to, lines] of steps) {
      const doc = l.post({
        id: randomUUID(),
        kind: "transfer",
        store: from,
        target: to,
        lines: lines.map(([product, qty]) => ({ product, qty })),
      });
      ids.push(doc.id);
      expect(whole(db)).toEqual(start);
    }
    // склад опустел, ничего «зависшего» в нулевых строках со стоимостью
    for (const p of [tea, coffee, sugar]) expect(l.balance(A.id, p.id)).toEqual({ qty: 0, value: 0 });
    for (const id of ids) {
      l.receiveTransfer(id);
      expect(whole(db)).toEqual(start);
    }
    expect(totals(db).transit.q).toBe(0);
    expect(totals(db).stock).toEqual({ q: start.q, v: start.v });
    expect(db.one<{ n: number }>("SELECT COUNT(*) n FROM balances WHERE qty=0 AND value<>0")!.n).toBe(0);
  });

  it("получатель получает ровно отправленное, стоимость идёт вместе с товаром", () => {
    const { l, A, B, tea } = setup();
    const before = l.balance(A.id, tea.id);
    const doc = l.post({ id: randomUUID(), kind: "transfer", store: A.id, target: B.id, lines: [{ product: tea.id, qty: 7_000 }] });
    const sentCost = before.value - l.balance(A.id, tea.id).value;
    l.receiveTransfer(doc.id);
    expect(l.balance(B.id, tea.id)).toEqual({ qty: 7_000, value: sentCost });
  });
});

describe("перемещение и отключение точек", () => {
  it("точку с грузом в пути нельзя отключить; после получения — можно", () => {
    const { l, A, B, tea } = setup();
    const doc = l.post({ id: randomUUID(), kind: "transfer", store: A.id, target: B.id, lines: [{ product: tea.id, qty: 1_000 }] });
    expect(() => l.saveStore({ id: B.id, name: B.name, address: "", contact: "", active: false })).toThrow(
      /в её адрес идут перемещения/,
    );
    expect(l.saveStore({ id: B.id, name: B.name, address: "", contact: "", active: true }).active).toBeTruthy();
    l.receiveTransfer(doc.id);
    expect(() => l.saveStore({ id: B.id, name: B.name, address: "", contact: "", active: false })).not.toThrow();
  });

  it("отправителя с грузом в пути отключить можно: получение от этого не зависит", () => {
    const { l, A, B, tea } = setup();
    const doc = l.post({ id: randomUUID(), kind: "transfer", store: A.id, target: B.id, lines: [{ product: tea.id, qty: 1_000 }] });
    l.saveStore({ id: A.id, name: A.name, address: "", contact: "", active: false });
    expect(l.receiveTransfer(doc.id).status).toBe("received");
  });

  it("если получатель всё же отключён (старая база), получение объясняет причину и груз остаётся в пути", () => {
    const { db, l, A, B, tea } = setup();
    const doc = l.post({ id: randomUUID(), kind: "transfer", store: A.id, target: B.id, lines: [{ product: tea.id, qty: 1_000 }] });
    db.run("UPDATE stores SET active=0 WHERE id=?", B.id);
    expect(() => l.receiveTransfer(doc.id)).toThrow(/отключена.*«в пути» и не потерян/);
    expect(l.document(doc.id).status).toBe("transit");
    expect(totals(db).transit.q).toBe(1_000);
    db.run("UPDATE stores SET active=1 WHERE id=?", B.id);
    expect(l.receiveTransfer(doc.id).status).toBe("received");
  });

  it("отправка в отключённую точку и из неё отклоняется", () => {
    const { db, l, A, B, tea } = setup();
    db.run("UPDATE stores SET active=0 WHERE id=?", B.id);
    expect(() =>
      l.post({ id: randomUUID(), kind: "transfer", store: A.id, target: B.id, lines: [{ product: tea.id, qty: 1_000 }] }),
    ).toThrow(/активный магазин/);
    expect(() =>
      l.post({ id: randomUUID(), kind: "transfer", store: B.id, target: A.id, lines: [{ product: tea.id, qty: 1_000 }] }),
    ).toThrow(/активный магазин/);
  });
});

describe("отчёт «Перемещения»", () => {
  it("содержит точку-получателя, а у выбранной точки показывает и отправленное, и ожидаемое ею", () => {
    const { db, l, A, B, C, tea, coffee } = setup();
    const analytics = new Analytics(db);
    l.post({
      id: randomUUID(),
      kind: "transfer",
      store: A.id,
      target: B.id,
      lines: [{ product: tea.id, qty: 5_000 }, { product: coffee.id, qty: 1_000 }],
    });
    const all = analytics.report("transfers", {});
    expect(all.headers.at(-1)).toBe("Получатель");
    expect(all.rows.map((r) => r.at(-1))).toEqual(["Магазин 1", "Магазин 1"]);
    // отправитель, получатель и посторонняя точка
    expect(analytics.report("transfers", { store: A.id }).rows).toHaveLength(2);
    expect(analytics.report("transfers", { store: B.id }).rows).toHaveLength(2);
    expect(analytics.report("transfers", { store: C.id }).rows).toHaveLength(0);
    // другие отчёты по документам не получили лишнего столбца
    expect(analytics.report("receipts", {}).headers).not.toContain("Получатель");
  });
});

describe("перемещение в пути остаётся видимым", () => {
  it("снимок показывает все открытые перемещения, самые давние первыми, сколько бы их ни было", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-transit-many-"));
    dirs.push(dir);
    const svc = new Service(dir);
    services.push(svc);
    const l = svc.ledger;
    const A = l.saveStore({ name: "Склад", address: "", contact: "", active: true });
    const B = l.saveStore({ name: "Магазин", address: "", contact: "", active: true });
    const p = l.saveProduct({ sku: "T-1", name: "Товар", cost: 100, price: 200 });
    l.post({ id: randomUUID(), kind: "receipt", store: A.id, lines: [{ product: p.id, qty: 1_000_000 }] });
    const ids: string[] = [];
    for (let i = 0; i < 520; i++) {
      const doc = l.post({
        id: randomUUID(),
        kind: "transfer",
        store: A.id,
        target: B.id,
        lines: [{ product: p.id, qty: 1_000 }],
        created: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
      });
      ids.push(doc.id);
    }
    const shown = svc.snapshot({}).documents.filter((d) => d.kind === "transfer" && d.status === "transit");
    expect(shown.length).toBe(520);
    expect(new Set(shown.map((d) => d.id))).toEqual(new Set(ids));
  });
});
