import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";
import { BALANCE_ROWS_LIMIT } from "../src/shared/limits";
import type { Snapshot } from "../src/shared/contracts";

// Регрессии независимого аудита 18.10.2026: списки в снимке не должны молча терять строки.
const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const open = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-snap-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const x = (action: string, input: unknown = {}): Promise<any> => svc.execute(action as never, input) as Promise<any>;
  return { svc, x };
};

describe("перемещение в пути не пропадает из снимка", () => {
  const setup = async () => {
    const { svc, x } = open();
    const a = await x("storeSave", { name: "Склад" });
    const b = await x("storeSave", { name: "Магазин" });
    const p = await x("productSave", { sku: "T-1", name: "Товар", price: 1000, cost: 500 });
    await x("post", { id: randomUUID(), kind: "receipt", store: a.id, lines: [{ product: p.id, qty: 500_000 }], created: "2026-09-01T09:00:00.000Z" });
    const transfer = randomUUID();
    await x("post", { id: transfer, kind: "transfer", store: a.id, target: b.id, lines: [{ product: p.id, qty: 10_000 }], created: "2026-09-02T09:00:00.000Z" });
    for (let i = 0; i < 201; i++)
      await x("post", {
        id: randomUUID(),
        kind: "sale",
        store: a.id,
        lines: [{ product: p.id, qty: 1000 }],
        created: new Date(Date.UTC(2026, 9, 1, 8, 0, 0) + i * 60_000).toISOString(),
      });
    return { svc, x, a, b, transfer };
  };
  const ids = (s: Snapshot) => s.documents.map((d) => d.id);

  it("после 200 новых документов и при выбранном периоде его всё ещё можно получить", async () => {
    const { x, b, transfer } = await setup();
    const all: Snapshot = await x("snapshot", {});
    expect(ids(all)).toContain(transfer);
    expect(all.documents).toHaveLength(201); // 200 последних + одно ожидающее
    const created = all.documents.map((d) => d.created);
    expect(created).toEqual([...created].sort().reverse());
    const october: Snapshot = await x("snapshot", { from: "2026-10-01T00:00:00.000Z", to: "2026-10-31T23:59:59.999Z" });
    expect(ids(october)).toContain(transfer);
    const receiving: Snapshot = await x("snapshot", { store: b.id });
    expect(ids(receiving)).toContain(transfer);
  });

  it("чужая точка его не видит, а после получения лишней строки нет", async () => {
    const { x, transfer } = await setup();
    const other = await x("storeSave", { name: "Чужая" });
    expect(ids(await x("snapshot", { store: other.id }))).not.toContain(transfer);
    await x("receiveTransfer", { id: transfer });
    const after: Snapshot = await x("snapshot", {});
    expect(ids(after)).not.toContain(transfer);
    expect(after.documents).toHaveLength(200);
  });
}, 120_000);

describe("остатки в снимке", () => {
  const seed = async (count: number) => {
    const { svc, x } = open();
    const s = await x("storeSave", { name: "Основной" });
    const t = await x("storeSave", { name: "Второй" });
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const p = await x("productSave", {
        sku: "ST-" + String(i).padStart(4, "0"),
        name: (i === 3 ? "Особая Чашка" : "Товар ") + String(i).padStart(4, "0"),
        barcode: i === 5 ? "4820000000055" : "",
        category: i % 2 ? "Кухня" : "Дом",
        price: 1000,
        cost: 500,
      });
      ids.push(p.id);
    }
    for (let from = 0; from < ids.length; from += 400)
      await x("post", {
        id: randomUUID(),
        kind: "receipt",
        store: s.id,
        lines: ids.slice(from, from + 400).map((product) => ({ product, qty: 1000 })),
      });
    return { svc, x, s, t, ids };
  };

  it("поиск на экране остатков отбирает строки по названию, артикулу и штрихкоду, не завися от регистра", async () => {
    const { x } = await seed(20);
    expect((await x("snapshot", {})).balances).toHaveLength(20);
    const byName: Snapshot = await x("snapshot", { search: "ОСОБАЯ чашка" });
    expect(byName.balances.map((b) => b.sku)).toEqual(["ST-0003"]);
    const bySku: Snapshot = await x("snapshot", { search: "st-0007" });
    expect(bySku.balances.map((b) => b.sku)).toEqual(["ST-0007"]);
    const byBarcode: Snapshot = await x("snapshot", { search: "4820000000055" });
    expect(byBarcode.balances.map((b) => b.sku)).toEqual(["ST-0005"]);
    expect((await x("snapshot", { search: "нет такого" })).balances).toEqual([]);
  });

  it("спецсимволы поиска не расширяют выборку", async () => {
    const { x } = await seed(5);
    expect((await x("snapshot", { search: "%" })).balances).toEqual([]);
    expect((await x("snapshot", { search: "_" })).balances).toEqual([]);
  });

  it("выбранная на другой вкладке категория остатки не скрывает", async () => {
    const { x } = await seed(10);
    expect((await x("snapshot", { category: "Кухня" })).balances).toHaveLength(10);
  });

  it("точка фильтрует остатки, порядок стабилен", async () => {
    const { x, s, t } = await seed(6);
    expect((await x("snapshot", { store: s.id })).balances).toHaveLength(6);
    expect((await x("snapshot", { store: t.id })).balances).toEqual([]);
    const names = (await x("snapshot", {})).balances.map((b: { name: string }) => b.name);
    expect(names).toEqual([...names].sort((p, q) => p.localeCompare(q, "ru")));
  });

  it("при строках сверх предела отдаётся ровно предел, а поиск находит и «лишнюю» строку", async () => {
    const { x } = await seed(BALANCE_ROWS_LIMIT + 5);
    const all: Snapshot = await x("snapshot", {});
    expect(all.balances).toHaveLength(BALANCE_ROWS_LIMIT);
    const last = "ST-" + String(BALANCE_ROWS_LIMIT + 4).padStart(4, "0");
    expect(all.balances.some((b) => b.sku === last)).toBe(false);
    const found: Snapshot = await x("snapshot", { search: last });
    expect(found.balances.map((b) => b.sku)).toEqual([last]);
  }, 120_000);
});
