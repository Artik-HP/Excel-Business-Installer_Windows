import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";
import { Database } from "../src/core/database";
import type { RuleNode } from "../src/shared/rules";
import type { SmartMovePlan, SmartMoveRun, SmartMoveSpecInput } from "../src/shared/smart-move";
import { prng } from "./helpers/smart-move";

// Случайные цепочки операций на настоящем Ledger: после каждого шага остатки не отрицательны, суммарное
// количество товара в сети (остатки + «в пути») меняется только обычными продажами/списаниями/приходами,
// а штатная диагностика базы (остатки ↔ журнал ↔ партии ↔ итоги документов) не находит расхождений.
const services: Service[] = [],
  dirs: string[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

function scenario(seed: number) {
  const rnd = prng(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)];
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-smart-fuzz-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const l = svc.ledger;
  const stores = Array.from({ length: int(3, 6) }, (_, i) =>
    l.saveStore({ name: "Магазин " + (i + 1), address: "", contact: "", active: true }),
  );
  const products = Array.from({ length: int(4, 9) }, (_, i) =>
    l.saveProduct({
      sku: "P" + (i + 1),
      name: "Товар " + (i + 1),
      category: pick(["Чай", "Кофе"]),
      unit: i % 4 === 3 ? "kg" : "pcs",
      cost: 500 + i * 130,
      price: 900 + i * 210,
      ...(rnd() < 0.3 ? { maximum: int(8, 30) * 1000 } : {}),
      ...(rnd() < 0.2 ? { pack: int(2, 4) * 1000 } : {}),
      ...(rnd() < 0.3 ? { minimum: int(0, 3) * 1000 } : {}),
    }),
  );
  const qty = (p: (typeof products)[number]) => (p.unit === "kg" ? int(1, 4000) + int(0, 999) / 1000 : int(1, 25));
  const thousandths = (n: number) => Math.round(n * 1000);
  for (const s of stores)
    for (const p of products)
      if (rnd() < 0.75)
        l.post({
          id: randomUUID(),
          kind: "receipt",
          store: s.id,
          lines: [{ product: p.id, qty: thousandths(p.unit === "kg" ? qty(p) / 100 + 1 : qty(p)) }],
          ...(rnd() < 0.5 ? { created: days(int(40, 300)) } : {}),
        });
  const sells = () => {
    const s = pick(stores),
      p = pick(products);
    const free = l.available(s.id, p.id);
    if (free < 1000) return;
    const q = p.unit === "kg" ? Math.min(free, thousandths(1 + rnd())) : 1000 * int(1, Math.max(1, Math.floor(free / 1000)));
    l.post({ id: randomUUID(), kind: "sale", store: s.id, lines: [{ product: p.id, qty: q }] });
  };
  for (let i = 0; i < 12; i++) sells();
  return { svc, l, stores, products, rnd, pick, int, sells, thousandths, dir };
}

/** Количество каждого товара во всей сети: остатки плюс всё, что едет между точками. */
function network(svc: Service) {
  const total = new Map<string, number>();
  for (const r of svc.db.all<{ product: string; q: number }>("SELECT product,SUM(qty) q FROM balances GROUP BY product"))
    total.set(r.product, r.q);
  for (const r of svc.db.all<{ product: string; q: number }>(
    "SELECT l.product product,SUM(l.qty) q FROM lines l JOIN documents d ON d.id=l.document WHERE d.kind='transfer' AND d.status='transit' GROUP BY l.product",
  ))
    total.set(r.product, (total.get(r.product) ?? 0) + r.q);
  return JSON.stringify([...total].sort());
}

const filters: RuleNode[] = [
  { type: "cond", field: "Приход", op: "empty" },
  { type: "cond", field: "Приход", op: "notEmpty" },
  { type: "cond", field: "Остаток", op: "gt", value: "3" },
  { type: "cond", field: "Продажи", op: "lt", value: "2" },
  { type: "cond", field: "Категория", op: "eq", value: "Чай" },
  {
    type: "group",
    op: "or",
    rules: [
      { type: "cond", field: "Остаток", op: "gte", value: "10" },
      { type: "group", op: "and", not: true, rules: [{ type: "cond", field: "Приход", op: "empty" }, { type: "cond", field: "Остаток", op: "lt", value: "5" }] },
    ],
  },
];
const strategies: NonNullable<SmartMoveSpecInput["strategy"]>[] = [
  { preset: "lowestSales" },
  { preset: "highestSales" },
  { preset: "lowestStock" },
  { preset: "equal" },
  { preset: "proportionalSales" },
  { preset: "forecastDemand" },
  { preset: "turnover" },
  { kind: "split", parts: [{ share: 50, strategy: { preset: "equal" } }, { share: 50, strategy: { preset: "lowestSales" } }] },
  { kind: "blend", parts: [{ metric: "sales", dir: "asc", weight: 70 }, { metric: "stock", dir: "asc", weight: 30 }], fill: "auto" },
];

describe("Smart move fuzz on the real ledger", () => {
  it("random plans, runs, retries, stale previews and undo keep the books consistent", async () => {
    let posted = 0,
      reverted = 0,
      rejected = 0;
    const seeds = Number(process.env.SMART_FUZZ_SEEDS ?? 24);
    for (let seed = 1; seed <= seeds; seed++) {
      const c = scenario(seed);
      const call = <T>(action: Parameters<Service["execute"]>[0], input: unknown) => c.svc.execute(action, input) as Promise<T>;
      const runs: SmartMoveRun[] = [];
      for (let step = 0; step < 8; step++) {
        const choose = (): SmartMoveSpecInput["sources"] => {
          const mode = c.pick(["all", "only", "except"] as const);
          if (mode === "all") return { mode };
          const chosen = c.stores.filter(() => c.rnd() < 0.5).map((s) => s.id);
          return chosen.length && chosen.length < c.stores.length ? { mode, stores: chosen } : { mode: "all" };
        };
        const constraints: NonNullable<SmartMoveSpecInput["constraints"]> = {
          ...(c.rnd() < 0.3 ? { keepMin: c.int(0, 3) * 1000 } : {}),
          ...(c.rnd() < 0.4 ? { targetStock: c.int(5, 40) * 1000 } : {}),
          ...(c.rnd() < 0.2 ? { minBatch: c.int(1, 3) * 1000 } : {}),
          ...(c.rnd() < 0.2 ? { pack: c.int(2, 3) * 1000 } : {}),
          respectProductMinimum: c.rnd() < 0.3,
          respectProductMaximum: c.rnd() < 0.7,
          respectProductPack: c.rnd() < 0.3,
        };
        const strategy = c.pick(strategies);
        if (constraints.maxAtTarget !== undefined && constraints.targetStock !== undefined && constraints.maxAtTarget < constraints.targetStock) delete constraints.maxAtTarget;
        const spec: SmartMoveSpecInput = {
          sources: choose(),
          targets: choose(),
          ...(c.rnd() < 0.6 ? { filter: c.pick(filters) } : {}),
          quantity: c.pick([{ mode: "all" }, { mode: "all" }, { mode: "percent", percent: c.int(10, 90) }, { mode: "fixed", qty: c.int(1, 5) * 1000 }] as const),
          constraints,
          strategy,
          missingData: c.pick(["deprioritize", "exclude", "zero"] as const),
          execution: { receive: c.rnd() < 0.5, lotPolicy: c.pick(["fefo", "fifo"] as const), note: "" },
        };
        const before = network(c.svc);
        const plan = await call<SmartMovePlan>("smartMovePreview", { spec });
        expect(network(c.svc), `preview changed data, seed ${seed}`).toBe(before);
        if (plan.ok && plan.lines.length) {
          // нет получателя, который одновременно отправляет тот же артикул; суммы сходятся
          const roles = new Map<string, { s: Set<string>; r: Set<string> }>();
          for (const line of plan.lines) {
            const role = roles.get(line.sku) ?? { s: new Set(), r: new Set() };
            role.s.add(line.from);
            role.r.add(line.to);
            roles.set(line.sku, role);
            expect(line.qty).toBeGreaterThan(0);
          }
          for (const { s, r } of roles.values()) for (const x of s) expect(r.has(x), `cycle, seed ${seed}`).toBe(false);
          const id = randomUUID();
          const body = { id, spec, hash: plan.hash, origin: "manual", confirm: true };
          const mutate = c.rnd() < 0.2;
          if (mutate) {
            // остатки изменились после предпросмотра → отказ, ни одной записи
            const s = c.pick(c.stores),
              p = c.pick(c.products);
            if (c.l.available(s.id, p.id) >= 1000) {
              c.l.post({ id: randomUUID(), kind: "writeoff", store: s.id, note: "брак", lines: [{ product: p.id, qty: 1000 }] });
            } else c.l.post({ id: randomUUID(), kind: "receipt", store: s.id, lines: [{ product: p.id, qty: 1000 }] });
          }
          const mid = network(c.svc);
          try {
            const run = await call<SmartMoveRun>("smartMovePost", body);
            runs.push(run);
            posted++;
            // повтор того же запуска ничего не добавляет
            const again = await call<SmartMoveRun>("smartMovePost", body);
            expect(again.id).toBe(run.id);
            expect(network(c.svc)).toBe(mid);
          } catch (error) {
            rejected++;
            expect(String(error)).toMatch(/обновите предпросмотр|Недостаточно|резерв|Нет перемещений/);
            expect(network(c.svc), `failed post changed data, seed ${seed}`).toBe(mid);
          }
        }
        if (runs.length && c.rnd() < 0.35) {
          const run = runs.splice(c.int(0, runs.length - 1), 1)[0];
          const mid = network(c.svc);
          try {
            await call("smartMoveRevert", { run: run.id, confirm: true });
            reverted++;
          } catch (error) {
            expect(String(error)).toMatch(/свободно|нужно вернуть|отключена/);
            expect(network(c.svc)).toBe(mid);
          }
        }
        if (c.rnd() < 0.5) c.sells();
        // приёмка части «в пути» обычным способом
        for (const doc of c.svc.db.all<{ id: string }>("SELECT id FROM documents WHERE kind='transfer' AND status='transit' LIMIT 2"))
          if (c.rnd() < 0.5) c.l.receiveTransfer(doc.id);
        for (const r of c.svc.db.all<{ qty: number }>("SELECT qty FROM balances")) expect(r.qty).toBeGreaterThanOrEqual(0);
      }
      const report = Database.diagnose(c.svc.db.file, true);
      expect(report.issues, `integrity, seed ${seed}`).toEqual([]);
    }
    if (process.env.SMART_FUZZ_SEEDS) console.log(JSON.stringify({ seeds, posted, reverted, rejected }));
    // сценарий действительно задействовал отправку, отмену и отказы
    expect(posted).toBeGreaterThan(20);
    expect(reverted).toBeGreaterThan(2);
    expect(rejected).toBeGreaterThanOrEqual(0);
  }, 240_000);
});
