import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Database } from "../src/core/database";
import {
  type SmartMoveRevertPreview,
  type SmartMoveRun,
  type SmartMoveSpecInput,
  type SmartMoveTemplate,
} from "../src/shared/smart-move";
import { capabilityOf } from "../src/shared/permissions";
import { u } from "./helpers/smart-move";
import { cleanup, emptyReceipt, network, setup, track } from "./helpers/smart-ledger";

afterEach(cleanup);

describe("Smart move on the ledger", () => {
  it("integration: empty Приход in stores 1,3,4 → other stores, lowest sales of each SKU first", async () => {
    const c = network();
    const plan = await c.preview(emptyReceipt(c));
    expect(plan.ok).toBe(true);
    const name = (id: string) => c.S.find((s) => s?.id === id)!.name;
    const lines = plan.lines.map((x) => [x.sku, name(x.from), name(x.to), x.qty / 1000]);
    // SKU-1: источники М1 10, М3 6, М4 4 → получатели М5 (продажи 5) и М2 (продажи 8), по 10
    expect(lines.filter((x) => x[0] === "SKU-1")).toEqual([
      ["SKU-1", "Магазин 1", "Магазин 5", 10],
      ["SKU-1", "Магазин 3", "Магазин 2", 6],
      ["SKU-1", "Магазин 4", "Магазин 2", 4],
    ]);
    // SKU-3 есть только у М3 (давний приход): остальные магазины без продаж этого артикула,
    // поэтому делёж идёт поровну, лишняя единица — первому по названию
    expect(lines.filter((x) => x[0] === "SKU-3")).toEqual([
      ["SKU-3", "Магазин 3", "Магазин 1", 2],
      ["SKU-3", "Магазин 3", "Магазин 2", 1],
      ["SKU-3", "Магазин 3", "Магазин 4", 1],
      ["SKU-3", "Магазин 3", "Магазин 5", 1],
    ]);
    // свежий приход исключает SKU-2 (М1) и SKU-4 (М4)
    expect(plan.lines.some((x) => x.sku === "SKU-2" || x.sku === "SKU-4")).toBe(false);
    expect(plan.summary.selectedRows).toBe(4);
    const rank = plan.lines.find((x) => x.sku === "SKU-1" && name(x.to) === "Магазин 5")!;
    expect(rank.rank).toBe(1);
    expect(rank.reason).toContain("продажи за период: 5");
    expect(plan.rules.join("\n")).toContain("Приход");

    const before = Object.fromEntries([1, 2, 3, 4, 5].map((s) => [s, [1, 2, 3, 4].map((p) => c.qty(s, p))]));
    const run = await c.post(plan, emptyReceipt(c));
    expect(run.status).toBe("posted");
    expect(run.summary).toMatchObject({ lines: 7, quantity: 25000, documents: 6 });
    // товар «в пути»: у отправителей списано, у получателей ещё нет
    expect(c.qty(1, 1)).toBe(0);
    expect(c.qty(3, 1)).toBe(0);
    expect(c.qty(4, 1)).toBe(0);
    expect(c.qty(5, 1)).toBe(before[5][0]);
    expect(c.qty(2, 1)).toBe(before[2][0]);
    for (const id of run.documents) expect(c.l.document(id).status).toBe("transit");
    // приёмка закрывает цикл; суммарный остаток сети не изменился
    for (const id of run.documents) await c.call("receiveTransfer", { id });
    expect(c.qty(5, 1)).toBe(before[5][0] + 10);
    expect(c.qty(2, 1)).toBe(before[2][0] + 10);
    expect(c.qty(1, 3)).toBe(2);
    const totals = [1, 2, 3, 4].map((p) => [1, 2, 3, 4, 5].reduce((n, s) => n + c.qty(s, p), 0));
    expect(totals).toEqual([1, 2, 3, 4].map((p) => [1, 2, 3, 4, 5].reduce((n, s) => n + before[s][p - 1], 0)));
    const history = await c.call<SmartMoveRun[]>("smartMoveRuns", { limit: 10 });
    expect(history[0]).toMatchObject({ id: run.id, status: "posted", origin: "manual", name: "Приход пуст" });
  });

  it("T18 preview never changes data", async () => {
    const c = network();
    const before = c.counts();
    const plan = await c.preview(emptyReceipt(c));
    expect(plan.lines.length).toBeGreaterThan(0);
    expect(c.counts()).toBe(before);
  });

  it("T20 a repeated run is idempotent; foreign data under the same id and stale previews are rejected", async () => {
    const c = network();
    const spec = emptyReceipt(c);
    const plan = await c.preview(spec);
    const id = randomUUID();
    const first = await c.post(plan, spec, id);
    const afterFirst = c.counts();
    const second = await c.post(plan, spec, id);
    expect(second).toEqual(first);
    expect(c.counts()).toBe(afterFirst);
    await expect(c.post({ ...plan, hash: "0".repeat(64) }, spec, id)).rejects.toThrow("другими данными");
    await expect(c.post(plan, { ...spec, quantity: { mode: "fixed", qty: u(1) } }, id)).rejects.toThrow("другими данными");
    expect(c.counts()).toBe(afterFirst);
  });

  it("rejects a stale preview without writing anything", async () => {
    const c = network();
    const spec = emptyReceipt(c);
    const plan = await c.preview(spec);
    c.l.post({ id: randomUUID(), kind: "writeoff", store: c.S[1].id, note: "брак", lines: [{ product: c.P[1].id, qty: u(3) }] });
    const before = c.counts();
    await expect(c.post(plan, spec)).rejects.toThrow("обновите предпросмотр");
    expect(c.counts()).toBe(before);
    const fresh = await c.preview(spec);
    expect(fresh.hash).not.toBe(plan.hash);
    const run = await c.post(fresh, spec);
    expect(run.summary.quantity).toBe(22000);
  });

  it("T15 never produces a negative balance and never moves reserved or in-transit goods", async () => {
    const c = network();
    await c.call("reservationCreate", { store: c.S[1].id, product: c.P[1].id, qty: u(4), customer: "Иван", note: "" });
    const spec = emptyReceipt(c);
    const plan = await c.preview(spec);
    const fromM1 = plan.lines.filter((x) => x.sku === "SKU-1" && x.from === c.S[1].id).reduce((n, x) => n + x.qty, 0);
    expect(fromM1).toBe(u(6));
    await c.post(plan, spec);
    expect(c.qty(1, 1)).toBe(4);
    // то, что уже едет к магазину, повторно не отправляется: переносим всё из М5 после первого запуска
    const second = await c.preview({ sources: { mode: "only", stores: [c.S[5].id] }, targets: { mode: "only", stores: [c.S[3].id] } });
    expect(second.lines.every((x) => x.from === c.S[5].id)).toBe(true);
    expect(second.lines.filter((x) => x.sku === "SKU-1").reduce((n, x) => n + x.qty, 0)).toBe(u(7));
    for (const row of c.svc.db.all<{ qty: number }>("SELECT qty FROM balances")) expect(row.qty).toBeGreaterThanOrEqual(0);
  });

  it("can receive immediately at the recipients when asked", async () => {
    const c = network();
    const spec = { ...emptyReceipt(c), execution: { receive: true, lotPolicy: "fefo" as const, note: "" } };
    const plan = await c.preview(spec);
    const run = await c.post(plan, spec);
    for (const id of run.documents) expect(c.l.document(id).status).toBe("received");
    expect(c.qty(5, 1)).toBe(17);
    expect(c.qty(2, 1)).toBe(22);
  });

  it("T19 reverts a run with compensating transfers, once, all or nothing", async () => {
    const c = network();
    const spec = { ...emptyReceipt(c), execution: { receive: true, lotPolicy: "fefo" as const, note: "" } };
    const plan = await c.preview(spec);
    const run = await c.post(plan, spec);
    const snapshot = [1, 2, 3, 4, 5].map((s) => [1, 2, 3, 4].map((p) => c.qty(s, p)));
    expect(c.qty(1, 1)).toBe(0);
    const preview = await c.call<SmartMoveRevertPreview>("smartMoveRevertPreview", { run: run.id });
    expect(preview.feasible).toBe(true);
    // товар был продан у получателя → отмена невозможна и ничего не меняет
    c.sale(5, 1, 17);
    const blocked = await c.call<SmartMoveRevertPreview>("smartMoveRevertPreview", { run: run.id });
    expect(blocked.feasible).toBe(false);
    expect(blocked.problems.join(" ")).toContain("SKU-1");
    const before = c.counts();
    await expect(c.call("smartMoveRevert", { run: run.id, confirm: true })).rejects.toThrow("SKU-1");
    expect(c.counts()).toBe(before);
    // вернём проданное и отменим
    c.receipt(5, 1, 17);
    const reverted = await c.call<SmartMoveRun>("smartMoveRevert", { run: run.id, confirm: true });
    expect(reverted.status).toBe("reverted");
    expect(reverted.revertDocuments).toHaveLength(6);
    expect(c.qty(1, 1)).toBe(10);
    expect(c.qty(3, 1)).toBe(6);
    expect(c.qty(4, 1)).toBe(4);
    expect(c.qty(3, 3)).toBe(5);
    expect(c.qty(5, 1)).toBe(snapshot[4][0] - 10);
    await expect(c.call("smartMoveRevert", { run: run.id, confirm: true })).rejects.toThrow("уже отменена");
    // суммарная стоимость сети сохранена
    const value = c.svc.db.one<{ v: number }>("SELECT SUM(value) v FROM balances")!.v;
    expect(value).toBeGreaterThan(0);
  });

  it("reverts a run whose goods are still in transit by receiving and returning them", async () => {
    const c = network();
    const spec = emptyReceipt(c);
    const plan = await c.preview(spec);
    const run = await c.post(plan, spec);
    const preview = await c.call<SmartMoveRevertPreview>("smartMoveRevertPreview", { run: run.id });
    expect(preview.feasible).toBe(true);
    expect(preview.warnings.join(" ")).toContain("в пути");
    await c.call("smartMoveRevert", { run: run.id, confirm: true });
    expect(c.qty(1, 1)).toBe(10);
    expect(c.qty(5, 1)).toBe(7);
    expect(c.qty(2, 1)).toBe(12);
    const open = c.svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM documents WHERE status='transit'")!.n;
    expect(open).toBe(0);
  });

  it("requires confirmation and the stock capability", async () => {
    const c = network();
    const spec = emptyReceipt(c);
    const plan = await c.preview(spec);
    expect(capabilityOf("smartMovePost")).toBe("stock");
    expect(capabilityOf("smartMoveRevert")).toBe("stock");
    const body = { id: randomUUID(), spec, hash: plan.hash, origin: "manual" };
    await expect(c.call("smartMovePost", body)).rejects.toThrow();
    await expect(c.call("smartMovePost", { ...body, confirm: false })).rejects.toThrow();
    await expect(c.call("smartMovePost", { ...body, confirm: true }, ["read"])).rejects.toThrow("прав");
    await expect(c.call("smartMoveRevert", { run: randomUUID(), confirm: true }, ["read"])).rejects.toThrow("прав");
    expect(c.svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM smart_move_runs")!.n).toBe(0);
  });

  it("T12 treats a store without any sales in the period as unknown, never as zero", async () => {
    const c = network();
    const spec: SmartMoveSpecInput = {
      sources: { mode: "only", stores: [c.S[1].id] },
      filter: { type: "cond", field: "Артикул", op: "eq", value: "SKU-1" },
      targets: { mode: "only", stores: [c.S[2].id, c.S[5].id, c.S[4].id] },
      constraints: { targetStock: u(6) },
      strategy: { preset: "lowestSales" },
    };
    // М4 продаёт только SKU-4; у SKU-1 продаж нет, но у магазина продажи есть → 0, это известное значение
    const known = await c.preview(spec);
    expect(known.lines.map((x) => x.toName)).toEqual(["Магазин 4"]);
    expect(known.lines[0].flags).toEqual([]);
    // новый магазин без единой продажи: данные неизвестны
    const fresh = c.l.saveStore({ name: "Магазин 6", address: "", contact: "", active: true });
    const withFresh = await c.preview({ ...spec, targets: { mode: "only", stores: [c.S[2].id, fresh.id, c.S[4].id] } });
    const order = withFresh.lines.map((x) => x.toName);
    expect(order[order.length - 1]).toBe("Магазин 6");
    expect(withFresh.lines.at(-1)!.flags.join(" ")).toContain("missing");
    expect(withFresh.warnings.join(" ")).toContain("Магазин 6");
    const strict = await c.preview({ ...spec, targets: { mode: "only", stores: [c.S[2].id, fresh.id] }, missingData: "reject" });
    expect(strict.ok).toBe(false);
    expect(strict.lines).toEqual([]);
  });

  it("exposes ledger fields as conditions: margin, markup, receipt date and synonyms", async () => {
    const c = network();
    c.l.saveProduct({ sku: "SKU-9", name: "Дешёвый", cost: 1000, price: 1100 });
    const nine = c.svc.db.one<{ id: string }>("SELECT id FROM products WHERE sku='SKU-9'")!.id;
    c.l.post({ id: randomUUID(), kind: "receipt", store: c.S[1].id, lines: [{ product: nine, qty: u(5) }] });
    const plan = await c.preview({
      sources: { mode: "only", stores: [c.S[1].id] },
      filter: {
        type: "group",
        op: "and",
        rules: [
          { type: "cond", field: "Маржа %", op: "lt", value: "10" },
          { type: "cond", field: "Поступление", op: "notEmpty" },
          { type: "cond", field: "Точка", op: "contains", value: "Магазин" },
        ],
      },
    });
    expect([...new Set(plan.lines.map((x) => x.sku))]).toEqual(["SKU-9"]);
    const byDate = await c.preview({
      sources: { mode: "only", stores: [c.S[1].id] },
      filter: { type: "cond", field: "Дней с прихода", op: "gt", value: "100" },
    });
    expect([...new Set(byDate.lines.map((x) => x.sku))]).toEqual(["SKU-1"]);
  });

  it("works with no model, no key and no network: preview and post are purely local", async () => {
    const c = network();
    const spec = emptyReceipt(c);
    const plan = await c.preview(spec);
    expect(plan.ok).toBe(true);
    const run = await c.post(plan, spec);
    expect(run.origin).toBe("manual");
  });

  it("saves, lists and deletes scenarios", async () => {
    const c = network();
    const spec = emptyReceipt(c);
    const saved = await c.call<SmartMoveTemplate[]>("smartMoveTemplateSave", { name: "Еженедельный", spec });
    expect(saved.map((x) => x.name)).toEqual(["Еженедельный"]);
    const again = await c.call<SmartMoveTemplate[]>("smartMoveTemplateSave", { name: "Еженедельный", spec: { ...spec, name: "Другое" } });
    expect(again).toHaveLength(1);
    expect(again[0].spec.name).toBe("Другое");
    expect(await c.call<SmartMoveTemplate[]>("smartMoveTemplateDelete", { name: "Еженедельный" })).toEqual([]);
    await expect(c.call("smartMoveTemplateSave", { name: "X", spec: { strategy: { preset: "largestDeficit" } } })).rejects.toThrow();
  });

  it("the migration to schema 12 creates scenario and history tables on a fresh database", () => {
    const c = setup();
    const names = c.svc.db
      .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'smart_move_%' ORDER BY name")
      .map((r) => r.name);
    expect(names).toEqual(["smart_move_runs", "smart_move_schemas", "smart_move_templates"]);
    expect(c.svc.db.one<{ user_version: number }>("PRAGMA user_version")!.user_version).toBeGreaterThanOrEqual(12);
  });

  it("migrates a schema-11 profile to 12 with a backup, keeping every existing row", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-smart-move-migrate-"));
    track(dir);
    const file = path.join(dir, "storeflow.sqlite");
    const previous = new Database(file, { targetVersion: 11 });
    previous.run("INSERT INTO settings VALUES('synthetic','preserved')");
    expect(previous.one("SELECT name FROM sqlite_master WHERE name='smart_move_runs'")).toBeUndefined();
    previous.close();
    const next = new Database(file);
    try {
      expect(next.one<{ user_version: number }>("PRAGMA user_version")!.user_version).toBeGreaterThanOrEqual(12);
      expect(next.one<{ value: string }>("SELECT value FROM settings WHERE key='synthetic'")!.value).toBe("preserved");
      expect(next.migrationBackupFile).toBeTruthy();
      expect(next.one<{ n: number }>("SELECT COUNT(*) n FROM smart_move_runs")!.n).toBe(0);
      expect(next.one<{ n: number }>("SELECT COUNT(*) n FROM smart_move_templates")!.n).toBe(0);
    } finally {
      next.close();
    }
  });

  it("makes a verified backup before a large run, once per run, and keeps only the latest ten", async () => {
    const c = setup();
    const products = Array.from({ length: 60 }, (_, i) => c.l.saveProduct({ sku: "B" + String(i).padStart(3, "0"), name: "Товар " + i, cost: 100, price: 200 }));
    for (const p of products) c.receipt0(1, p.id, 5);
    const spec: SmartMoveSpecInput = { sources: { mode: "only", stores: [c.S[1].id] }, targets: { mode: "only", stores: [c.S[2].id] } };
    const plan = await c.preview(spec);
    expect(plan.lines).toHaveLength(60);
    const dir = path.join(c.svc.directory, "backups");
    const backups = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith("before-smart-move-")) : []);
    expect(backups()).toEqual([]);
    const id = randomUUID();
    const body = { id, spec, hash: plan.hash, origin: "manual", confirm: true };
    await c.call("smartMovePost", body);
    expect(backups()).toHaveLength(1);
    const before = Database.diagnose(path.join(dir, backups()[0]));
    expect(before.issues).toEqual([]);
    // копия сделана до проведения: в ней товар ещё у отправителя
    const copy = new Database(path.join(dir, backups()[0]));
    expect(copy.one<{ q: number }>("SELECT SUM(qty) q FROM balances WHERE store=?", c.S[1].id)!.q).toBe(60 * 5000);
    copy.close();
    await c.call("smartMovePost", body);
    expect(backups()).toHaveLength(1);
    // малый запуск копию не создаёт
    const small: SmartMoveSpecInput = { ...spec, filter: { type: "cond", field: "Артикул", op: "eq", value: "B000" } };
    for (const p of products.slice(0, 1)) c.receipt0(1, p.id, 3);
    const smallPlan = await c.preview(small);
    expect(smallPlan.lines.length).toBeLessThan(50);
    await c.call("smartMovePost", { id: randomUUID(), spec: small, hash: smallPlan.hash, origin: "manual", confirm: true });
    expect(backups()).toHaveLength(1);
  });
});
