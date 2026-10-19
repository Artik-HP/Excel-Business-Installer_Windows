import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";

// Регрессия независимого аудита 18.10.2026: день и месяц заказов поставщикам вырезались из строки UTC,
// а продаж — считались по местному времени. Заказ, созданный в первые часы месяца по местному времени,
// попадал в прошлый месяц (в часовом поясе +3 — всё, что создано с 00:00 до 03:00).
const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

it("purchases are grouped by the local day and month, as sales are", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-local-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const x = (a: string, i: unknown = {}): Promise<any> => svc.execute(a as never, i) as Promise<any>;
  const store = await x("storeSave", { name: "Склад" });
  const supplier = await x("supplierSave", { name: "Поставщик", contact: "" });
  const product = await x("productSave", { sku: "L-1", name: "Товар", cost: 1000, price: 2000 });
  // два заказа на границе месяцев: 23:30 UTC последнего дня и 00:30 UTC первого дня следующего месяца
  const stamps = ["2026-09-30T23:30:00.000Z", "2026-10-01T00:30:00.000Z", "2026-10-15T12:00:00.000Z"];
  for (const created of stamps) {
    const draft = await x("purchaseSave", { supplier: supplier.id, store: store.id, lines: [{ product: product.id, qty: 2000 }] });
    await x("purchaseApprove", { id: draft.order.id });
    svc.db.run("UPDATE purchase_orders SET created=? WHERE id=?", created, draft.order.id);
  }
  const run = async (groupBy: string[]) =>
    (await x("reportRun", { definition: { dataset: "purchases", groupBy, measures: ["orders"] } })) as { rows: (string | number | null)[][] };
  const expectCounts = (keys: string[]) => {
    const counts = new Map<string, number>();
    for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
    return [...counts].sort(([p], [q]) => p.localeCompare(q));
  };
  const byMonth = (await run(["month"])).rows.map((r) => [String(r[0]), Number(r[1])]).sort(([p], [q]) => String(p).localeCompare(String(q)));
  expect(byMonth).toEqual(expectCounts(stamps.map((s) => localDay(s).slice(0, 7))));
  const byDay = (await run(["day"])).rows.map((r) => [String(r[0]), Number(r[1])]).sort(([p], [q]) => String(p).localeCompare(String(q)));
  expect(byDay).toEqual(expectCounts(stamps.map(localDay)));
  // «Финансы» группируют закупки по тому же местному месяцу
  const finance = (await x("financial", {})) as { purchases: { month: string; orders: number }[] };
  const financeMonths = finance.purchases.map((p) => [p.month, p.orders]).sort(([p], [q]) => String(p).localeCompare(String(q)));
  expect(financeMonths).toEqual(expectCounts(stamps.map((s) => localDay(s).slice(0, 7))));
});
