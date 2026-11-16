import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../../src/core/service";
import type { Action } from "../../src/shared/contracts";
import type { SmartMovePlan, SmartMoveRun, SmartMoveSpecInput } from "../../src/shared/smart-move";
import { u } from "./smart-move";

const services: Service[] = [],
  dirs: string[] = [];
/** Закрывает все сервисы и удаляет временные каталоги; вызывается из afterEach теста. */
export function cleanup() {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
}
export const old = () => new Date(Date.now() - 200 * 86_400_000).toISOString();
export function track(dir: string) {
  dirs.push(dir);
}

/** Сеть из пяти магазинов; подробности остатков — в комментариях к тестам. */
export function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-smart-move-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const l = svc.ledger;
  const store = (n: number) =>
    l.saveStore({ name: "Магазин " + n, address: "", contact: "", active: true });
  const S = [0, 1, 2, 3, 4, 5].map((n) => (n ? store(n) : (undefined as never)));
  const product = (n: number, extra: object = {}) =>
    l.saveProduct({ sku: "SKU-" + n, name: "Товар " + n, category: n === 3 ? "Акционные товары" : "Чай", cost: 1000, price: 1500, ...extra });
  const P = [0, 1, 2, 3, 4].map((n) => (n ? product(n) : (undefined as never)));
  const receipt = (s: number, p: number, qty: number, created?: string) =>
    l.post({ id: randomUUID(), kind: "receipt", store: S[s].id, lines: [{ product: P[p].id, qty: u(qty) }], ...(created ? { created } : {}) });
  /** Приход по идентификатору товара (товары, созданные тестом отдельно). */
  const receipt0 = (s: number, product: string, qty: number) =>
    l.post({ id: randomUUID(), kind: "receipt", store: S[s].id, lines: [{ product, qty: u(qty) }] });
  const sale = (s: number, p: number, qty: number) =>
    l.post({ id: randomUUID(), kind: "sale", store: S[s].id, lines: [{ product: P[p].id, qty: u(qty) }] });
  const call = <T>(action: Action, input: unknown, caps?: readonly ("read" | "stock")[]) =>
    svc.execute(action, input, undefined, undefined, undefined, caps) as Promise<T>;
  const counts = () =>
    JSON.stringify(
      ["documents", "movements", "lot_movements", "audit", "smart_move_runs", "lines"].map((t) =>
        svc.db.one(`SELECT COUNT(*) n FROM ${t}`),
      ),
    );
  const qty = (s: number, p: number) => l.balance(S[s].id, P[p].id).qty / 1000;
  const preview = (spec: SmartMoveSpecInput) => call<SmartMovePlan>("smartMovePreview", { spec });
  const post = (plan: SmartMovePlan, spec: SmartMoveSpecInput, id = randomUUID(), origin = "manual") =>
    call<SmartMoveRun>("smartMovePost", { id, spec, hash: plan.hash, origin, confirm: true });
  return { svc, l, S, P, receipt, receipt0, sale, call, counts, qty, preview, post };
}

/**
 * Данные интеграционного сценария. Источники — магазины 1, 3, 4, у которых «Приход» за 30 дней пуст
 * (давние поступления); у 1 и 4 есть свежий приход по другим товарам.
 *   SKU-1: М1=10, М3=6, М4=4 (давний приход); М2 остаток 12 при продажах 8; М5 остаток 7 при продажах 5
 *   SKU-2: М1=8 свежий приход, продан 1;  SKU-3: М3=6 давний, продан 1;  SKU-4: М4=4 свежий, продан 1
 */
export function network() {
  const c = setup();
  const { receipt, sale } = c;
  receipt(1, 1, 10, old());
  receipt(3, 1, 6, old());
  receipt(4, 1, 4, old());
  receipt(2, 1, 20, old());
  receipt(5, 1, 12, old());
  sale(2, 1, 8);
  sale(5, 1, 5);
  receipt(1, 2, 8);
  sale(1, 2, 1);
  receipt(3, 3, 6, old());
  sale(3, 3, 1);
  receipt(4, 4, 4);
  sale(4, 4, 1);
  return c;
}
export const emptyReceipt = (c: ReturnType<typeof setup>): SmartMoveSpecInput => ({
  name: "Приход пуст",
  sources: { mode: "only", stores: [c.S[1].id, c.S[3].id, c.S[4].id] },
  filter: { type: "cond", field: "Приход", op: "empty" },
  strategy: { preset: "lowestSales" },
  quantity: { mode: "all" },
});

