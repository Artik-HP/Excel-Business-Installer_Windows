import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { Database } from "../src/core/database";
import { Ledger } from "../src/core/ledger";
import { Analytics } from "../src/core/analytics";
import { actions } from "../src/shared/contracts";

// Аудит 18.10 (O1): показатели главного экрана пересчитывались при каждом снимке (каждое нажатие клавиши
// в поиске); теперь результат запоминается и сбрасывается при любой записи в базу.
const open: Database[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
  vi.restoreAllMocks();
});
function setup() {
  const db = new Database(":memory:");
  open.push(db);
  const l = new Ledger(db);
  const store = l.saveStore({ name: "Точка", address: "", contact: "", active: true });
  const other = l.saveStore({ name: "Вторая", address: "", contact: "", active: true });
  const p = l.saveProduct({ sku: "Ч-1", name: "Чай", cost: 1000, price: 2000 });
  l.post({ id: randomUUID(), kind: "receipt", store: store.id, lines: [{ product: p.id, qty: 100_000 }] });
  l.post({ id: randomUUID(), kind: "receipt", store: other.id, lines: [{ product: p.id, qty: 100_000 }] });
  return { db, l, a: new Analytics(db), store, other, p };
}
const sale = (l: Ledger, store: string, product: string, qty = 1_000) =>
  l.post({ id: randomUUID(), kind: "sale", store, lines: [{ product, qty }] });

describe("кэш показателей главного экрана", () => {
  it("повторный запрос без записей не обращается к таблицам и возвращает то же", () => {
    const { db, l, a, store, p } = setup();
    sale(l, store.id, p.id);
    const first = a.metrics({});
    const all = vi.spyOn(db, "all");
    const second = a.metrics({});
    expect(all.mock.calls.every((call) => String(call[0]).includes("total_changes"))).toBe(true);
    expect(second).toEqual(first);
    expect(first.revenue).toBe(2000);
  });

  it("любая запись сбрасывает кэш: новая продажа, возврат, перемещение, новый товар", () => {
    const { l, a, store, other, p } = setup();
    expect(a.metrics({}).sales).toBe(0);
    sale(l, store.id, p.id);
    expect(a.metrics({}).sales).toBe(1);
    const s2 = sale(l, other.id, p.id, 2_000);
    expect(a.metrics({}).revenue).toBe(6000);
    const line = l.lines(s2.id)[0];
    l.returnSale({ id: randomUUID(), sale: s2.id, lines: [{ line: line.id, qty: 1_000 }] });
    expect(a.metrics({}).returns).toBe(1);
    expect(a.metrics({}).revenue).toBe(4000);
    const before = a.metrics({}).products;
    l.saveProduct({ sku: "К-1", name: "Кофе", cost: 100, price: 300 });
    expect(a.metrics({}).products).toBe(before + 1);
    const stockBefore = a.metrics({}).inventory;
    l.post({ id: randomUUID(), kind: "receipt", store: store.id, lines: [{ product: p.id, qty: 5_000 }] });
    expect(a.metrics({}).inventory).toBe(stockBefore + 5_000);
  });

  it("разные периоды и магазины считаются отдельно", () => {
    const { l, a, store, other, p } = setup();
    sale(l, store.id, p.id);
    sale(l, other.id, p.id, 3_000);
    expect(a.metrics({}).revenue).toBe(8000);
    expect(a.metrics({ store: store.id }).revenue).toBe(2000);
    expect(a.metrics({ store: other.id }).revenue).toBe(6000);
    expect(a.metrics({ from: "2999-01-01T00:00:00.000Z" }).revenue).toBe(0);
    expect(a.metrics({}).revenue).toBe(8000);
  });

  it("изменение возвращённого объекта не портит кэш", () => {
    const { l, a, store, p } = setup();
    sale(l, store.id, p.id);
    const first = a.metrics({});
    first.revenue = -1;
    first.daily.length = 0;
    const again = a.metrics({});
    expect(again.revenue).toBe(2000);
    expect(again.daily.length).toBe(1);
  });

  it("откат транзакции не оставляет устаревших показателей", () => {
    const { db, l, a, store, p } = setup();
    expect(a.metrics({}).sales).toBe(0);
    expect(() =>
      db.transaction(() => {
        l.postInside(actions.post.parse({ id: randomUUID(), kind: "sale", store: store.id, lines: [{ product: p.id, qty: 1_000 }] }));
        throw new Error("откат");
      }),
    ).toThrow("откат");
    expect(a.metrics({}).sales).toBe(0);
    expect(a.metrics({}).inventory).toBe(200_000);
  });

  // Проход 2, 19.10.2026: «топ-10» и «категории» берут названия и категории товаров при расчёте — правка карточки
  // и смена суток должны обновлять показатели без какой-либо продажи.
  it("правка названия и категории товара сразу видна в «топ-10» и «категориях»", () => {
    const { l, a, store, p } = setup();
    sale(l, store.id, p.id, 3_000);
    expect(a.metrics({}).top).toEqual([{ name: "Чай", qty: 3_000, revenue: 6_000 }]);
    expect(a.metrics({}).categories).toEqual([{ name: "—", revenue: 6_000 }]);
    l.saveProduct({ id: p.id, sku: "Ч-1", name: "Чай чёрный", category: "Чай", cost: 1000, price: 2000 });
    expect(a.metrics({}).top).toEqual([{ name: "Чай чёрный", qty: 3_000, revenue: 6_000 }]);
    expect(a.metrics({}).categories).toEqual([{ name: "Чай", revenue: 6_000 }]);
  });

  it("смена суток сбрасывает кэш: «выручка сегодня» не остаётся вчерашней, хотя записей не было", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 2, 1, 12, 0, 0));
      const { db, a, store } = setup();
      const created = new Date(2026, 2, 1, 10, 0, 0).toISOString();
      const id = randomUUID();
      db.run("INSERT INTO documents(id,kind,store,target,status,created,total,cost,discount,note,reference,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", id, "sale", store.id, null, "posted", created, 7_000, 0, 0, "", null, id);
      expect(a.metrics({}).today).toBe(7_000);
      vi.setSystemTime(new Date(2026, 2, 1, 23, 59, 0));
      expect(a.metrics({}).today).toBe(7_000);
      vi.setSystemTime(new Date(2026, 2, 2, 0, 1, 0));
      expect(a.metrics({}).today).toBe(0);
      expect(a.metrics({}).revenue).toBe(7_000);
    } finally {
      vi.useRealTimers();
    }
  });
});
