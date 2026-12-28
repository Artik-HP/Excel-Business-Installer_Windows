import { unitDirectory } from "./unit-directory";
import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { ConnectionHttp } from "../src/core/connections/http";
import { ConnectorHub } from "../src/core/connectors";
import { ConnectorStore } from "../src/core/connectors/store";
import { Service } from "../src/core/service";
import { Updates } from "../src/core/updates";
import { withRedirects } from "../src/core/redirect-fetch";
import type { ReportResult, TurnoverResult } from "../src/shared/analysis";
import { connectorConfigSchema, type ConnectorResult } from "../src/shared/connectors";
import type { PricelistPage, PricelistRow, PricelistRun, PricelistTab } from "../src/shared/pricelist";
import { workflowDef } from "../src/shared/workflow";

const services: Service[] = [];
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
});
/** Местное время: тесты не зависят от часового пояса компьютера. */
const at = (month: number, day: number, hour = 12) => new Date(2026, month - 1, day, hour).toISOString();
function setup() {
  const dir = unitDirectory("sf-rel-");
  const svc = new Service(path.join(dir, "p"));
  services.push(svc);
  const l = svc.ledger;
  const store = (name: string) => l.saveStore({ name, address: "", contact: "", active: true });
  const run = <T>(action: string, input: unknown) => svc.execute(action as never, input) as Promise<T>;
  return { dir, svc, l, run, center: store("Центр"), other: store("Склад") };
}

describe("A transfer belongs to the receiver from the day it was accepted", () => {
  // отправлено 10 марта, принято «сегодня» — намного позже марта
  function sent() {
    const c = setup();
    const p = c.l.saveProduct({ sku: "T-1", name: "Чай", category: "Чай", cost: 1000, price: 2000 });
    c.l.post({ id: randomUUID(), kind: "receipt", store: c.center.id, created: at(3, 1), lines: [{ product: p.id, qty: 10_000 }] });
    const t = c.l.post({ id: randomUUID(), kind: "transfer", store: c.center.id, target: c.other.id, created: at(3, 10), lines: [{ product: p.id, qty: 4000 }] });
    c.l.receiveTransfer(t.id);
    return { ...c, p };
  }
  const march = { from: at(3, 2, 0), to: at(3, 31, 23) };
  it("in stock turnover", async () => {
    const c = sent();
    const closing = async (store?: string) =>
      (await c.run<TurnoverResult>("turnover", { ...march, store })).totals.closingValue;
    expect(await closing(c.center.id)).toBe(6000);
    expect(await closing(c.other.id)).toBe(0);
    expect(await closing()).toBe(6000);
  });
  it("in the report builder", async () => {
    const c = sent();
    const rows = async (filters: Record<string, string>) =>
      (await c.run<ReportResult>("reportRun", {
        definition: { dataset: "movements", groupBy: ["store", "month"], measures: ["net"], sort: { by: "store", dir: "asc" }, filters },
      })).rows;
    expect(await rows({ from: "2026-03-02", to: "2026-03-31" })).toEqual([["Центр", "2026-03", -4000]]);
    const all = await rows({});
    const received = all.find((r) => r[0] === "Склад")!;
    expect(received[2]).toBe(4000);
    expect(received[1]).not.toBe("2026-03");
  });
  it("in the movements report", () => {
    const c = sent();
    expect(c.svc.analytics.report("movements", march).rows.map((r) => r[3])).toEqual(["Центр"]);
    expect(c.svc.analytics.report("movements", {}).rows).toHaveLength(3);
  });
});

it("shows product names and both prices in the price history report", () => {
  const c = setup();
  const p = c.l.saveProduct({ sku: "T-1", name: "Чай", cost: 1000, price: 2000 });
  c.l.saveProduct({ ...p, price: 2550 });
  const r = c.svc.analytics.report("prices", {});
  expect(r.headers).toEqual(["Дата UTC", "SKU", "Товар", "Вид цены", "Поставщик", "Было", "Стало"]);
  expect(r.rows.at(-1)!.slice(1)).toEqual(["T-1", "Чай", "Розничная", "", 20, 25.5]);
});

describe("Supplier price lists", () => {
  const headers = ["Код", "Название", "Цена", "Валюта"];
  async function list(rows: (string | number)[][], options: Record<string, unknown>, cost = 1000) {
    const c = setup();
    const alpha = c.l.saveSupplier({ name: "Альфа", contact: "" });
    const tea = c.l.saveProduct({ sku: "T-1", name: "Чай", cost, price: 2000, supplier: alpha.id });
    c.l.saveProductSupplier({ product: tea.id, supplier: alpha.id, code: "A-TEA", price: 1000, moq: 0, pack: 0, leadDays: 0, note: "", primary: false });
    await c.run("markupSave", { scope: "all", percent: 5000, rounding: "1" });
    const file = path.join(c.dir, "прайс.xlsx");
    await c.svc.excel.write(file, headers, rows);
    const opened = await c.svc.excel.open(file);
    const page = await c.run<PricelistPage>("pricelistAnalyze", {
      supplier: alpha.id,
      token: opened.token,
      sheet: opened.sheets[0].name,
      mapping: { code: "Код", barcode: "", name: "Название", price: "Цена", currency: "Валюта", moq: "", pack: "" },
      options,
    });
    const all: PricelistRow[] = [];
    for (const tab of ["changes", "new", "errors", "unchanged"] as PricelistTab[])
      all.push(...(await c.run<PricelistPage>("pricelistRows", { id: page.summary.id, tab, search: "" })).rows);
    return { ...c, tea, page, row: (code: string) => all.find((r) => r.code === code)! };
  }
  it("applies a manual rate to the currency of the list only", async () => {
    const c = await list([["A-TEA", "Чай", 10, "USD"], ["X-1", "Мате", 10, "EUR"], ["X-2", "Сок", 10, "грн"]], { currency: "USD", rate: 40_000_000 });
    expect(c.row("A-TEA").price).toBe(40_000);
    expect(c.row("X-1").message).toMatch(/Нет курса EUR/);
    expect(c.row("X-2").price).toBe(1000);
  });
  it("applies it to the only foreign currency of a list in the base currency", async () => {
    const one = await list([["A-TEA", "Чай", 10, "USD"], ["X-2", "Сок", 10, "грн"]], { rate: 40_000_000 });
    expect(one.row("A-TEA").price).toBe(40_000);
    expect(one.row("X-2").price).toBe(1000);
    const two = await list([["A-TEA", "Чай", 10, "USD"], ["X-1", "Мате", 10, "EUR"]], { rate: 40_000_000 });
    expect(two.row("A-TEA").message).toMatch(/Нет курса USD/);
    expect(two.row("X-1").message).toMatch(/Нет курса EUR/);
  });
  it("applies it to the only foreign currency of the rows when the supplier card has another one", async () => {
    const c = await list([["A-TEA", "Чай", 10, "EUR"], ["X-2", "Сок", 10, "грн"]], { currency: "USD", rate: 45_000_000 });
    expect(c.row("A-TEA").price).toBe(45_000);
    expect(c.row("X-2").price).toBe(1000);
    expect(c.page.summary).toMatchObject({ currency: "EUR", rate: 45_000_000 });
  });
  it("recalculates the promised retail price when the purchase price has not changed", async () => {
    // закупочная цена товара уже 11,00: прайс меняет только цену поставщика и розницу
    const c = await list([["A-TEA", "Чай", 11, "грн"]], { recalcRetail: true }, 1100);
    expect(c.row("A-TEA").retail).toMatchObject({ old: 2000, next: 1700 });
    const applied = await c.run<PricelistRun>("pricelistApply", { id: c.page.summary.id, confirm: true });
    expect(applied.summary).toMatchObject({ costs: 0, retail: 1 });
    expect(c.svc.ledger.product(c.tea.id)).toMatchObject({ cost: 1100, price: 1700 });
  });
});

describe("Automation", () => {
  const step = { id: randomUUID(), kind: "notify", message: "Готово" };
  function engine() {
    const c = setup();
    const e = c.svc.workflow;
    let now = new Date(2026, 0, 10, 10);
    e.clock = () => now;
    e.stableMs = 0;
    const tick = async (d?: Date) => {
      if (d) now = d;
      e.tick();
      await e.settle();
    };
    const runs = (id: string) => c.svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM workflow_runs WHERE workflow=?", id)!.n;
    return { ...c, e, tick, runs };
  }
  it("does not run again for a file that has been lying in the folder for months", async () => {
    const c = engine();
    const folder = path.join(c.dir, "входящие");
    fs.mkdirSync(folder);
    const row = c.e.registerFolder(folder);
    const wf = c.e.save(undefined, workflowDef.parse({ name: "Папка", enabled: true, trigger: { kind: "folder", folder: row.id, pattern: "*.csv" }, steps: [step] }));
    await c.tick();
    for (const name of ["a.csv", "b.csv"]) fs.writeFileSync(path.join(folder, name), name);
    await c.tick(new Date(2026, 0, 10, 11));
    await c.tick(new Date(2026, 0, 10, 12));
    expect(c.runs(wf.id)).toBe(2);
    const marks = () => c.svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM workflow_files WHERE workflow=?", wf.id)!.n;
    expect(marks()).toBe(2);
    fs.rmSync(path.join(folder, "b.csv"));
    c.svc.db.run("DELETE FROM workflow_runs");
    for (const hour of [10, 11, 12]) await c.tick(new Date(2026, 6, 10, hour));
    expect(marks()).toBe(1); // отметка удалённого файла больше не нужна
    expect(c.runs(wf.id)).toBe(0);
  });
  it("recovers when the computer clock was set to the future and then corrected", async () => {
    const c = engine();
    const wf = c.e.save(undefined, workflowDef.parse({ name: "Каждый час", enabled: true, trigger: { kind: "interval", minutes: 60 }, steps: [step] }));
    c.svc.db.run("UPDATE workflows SET last_fired=? WHERE id=?", new Date(2030, 0, 1).toISOString(), wf.id);
    await c.tick(new Date(2026, 0, 10, 10));
    expect(c.runs(wf.id)).toBe(0);
    await c.tick(new Date(2026, 0, 10, 11, 1));
    expect(c.runs(wf.id)).toBe(1);
  });
  it("does not wait years for a retry scheduled while the clock was ahead", async () => {
    const c = engine();
    const wf = c.e.save(undefined, workflowDef.parse({ name: "Каждый час", enabled: true, trigger: { kind: "interval", minutes: 60 }, steps: [step] }));
    await c.tick(new Date(2026, 0, 10, 11, 1));
    expect(c.runs(wf.id)).toBe(1);
    c.svc.db.run("UPDATE workflow_runs SET status='queued',finished=NULL,run_after=? WHERE workflow=?", new Date(2030, 0, 1).toISOString(), wf.id);
    await c.tick(new Date(2026, 0, 10, 11, 5));
    expect(c.svc.db.one<{ status: string }>("SELECT status FROM workflow_runs WHERE workflow=?", wf.id)?.status).toBe("done");
  });
  it("runs a daily scenario once when a clock that was hours ahead is corrected the same day", async () => {
    const c = engine();
    const wf = c.e.save(undefined, workflowDef.parse({ name: "Каждый день", enabled: true, trigger: { kind: "daily", time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] }, steps: [step] }));
    c.svc.db.run("UPDATE workflows SET last_fired=? WHERE id=?", new Date(2026, 0, 10, 9, 0, 10).toISOString(), wf.id);
    await c.tick(new Date(2026, 0, 10, 7));
    await c.tick(new Date(2026, 0, 10, 9, 1));
    expect(c.runs(wf.id)).toBe(0);
    await c.tick(new Date(2026, 0, 11, 9, 1));
    expect(c.runs(wf.id)).toBe(1);
  });
});

/** Ответ настоящей сети обрывается, когда запрос отменён: подделка, которая не слушает сигнал, скрыла бы общий предел времени. */
function network(source: UnderlyingDefaultSource<Uint8Array>, strategy?: QueuingStrategy<Uint8Array>) {
  const state = { aborted: false };
  const fetch = async (_url: unknown, init: { signal?: AbortSignal | null }) => {
    let stop: (error: Error) => void = () => undefined;
    const cancelled = new Promise<never>((_, reject) => { stop = reject; });
    cancelled.catch(() => undefined);
    init.signal!.addEventListener("abort", () => { state.aborted = true; stop(new Error("aborted")); });
    return new Response(new ReadableStream<Uint8Array>({ ...source, pull: (c) => Promise.race([Promise.resolve(source.pull?.(c)), cancelled]) }, strategy));
  };
  return { state, fetch };
}
describe("Network waits", () => {
  const offline = "Нет соединения с сервисом";
  it("stops a service that never answers or falls silent in the middle", async () => {
    const mute = new ConnectionHttp((_url, init) => new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted")))), 40);
    await expect(mute.response("https://x", {}, false)).rejects.toThrow(offline);
    const stalled = new ConnectionHttp(async () => new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(3)) })), 40);
    await expect(stalled.json(await stalled.response("https://x"))).rejects.toThrow(offline);
    const broken = new ConnectionHttp(async () => new Response(new ReadableStream({ pull: (c) => c.error(new TypeError("terminated")) })), 40);
    await expect(broken.json(await broken.response("https://x"))).rejects.toThrow(offline);
  });
  it("does not limit the total time of a slow download", async () => {
    let part = 0;
    const net = network({
      async pull(c) {
        await new Promise((r) => setTimeout(r, 100));
        if (part++ < 6) c.enqueue(Buffer.from(part === 1 ? "[" : part === 6 ? "1]" : "1,"));
        else c.close();
      },
    });
    // шесть порций по 100 мс дольше одного ожидания в 400 мс
    const slow = new ConnectionHttp(net.fetch, 400);
    expect(await slow.json(await slow.response("https://x"))).toEqual([1, 1, 1, 1, 1]);
    expect(net.state.aborted).toBe(false);
  });
  it("closes the request itself when the rest of the answer is not needed", async () => {
    const endless = network({ pull: (c) => c.enqueue(new Uint8Array(1000)) });
    const big = new ConnectionHttp(endless.fetch, 400);
    await expect(big.bytes(await big.response("https://x"), 5000)).rejects.toThrow("превышает допустимый размер");
    expect(endless.state.aborted).toBe(true);
    const silent = network({ pull: () => new Promise(() => undefined) });
    const mute = new ConnectionHttp(silent.fetch, 40);
    await expect(mute.bytes(await mute.response("https://x"))).rejects.toThrow(offline);
    expect(silent.state.aborted).toBe(true);
  });
  it("keeps the result of a finished connector action when its journal cannot be saved", async () => {
    const store = new ConnectorStore(path.join(unitDirectory("sf-rel-"), "connectors.json"), { available: () => true, encrypt: (v) => Buffer.from(v), decrypt: (v) => v.toString() });
    store.save("github", true, connectorConfigSchema.parse({ owner: "owner", repo: "repo" }));
    vi.spyOn(store, "record").mockImplementation(() => { throw new Error("EPERM"); });
    const hub = new ConnectorHub(store, async () => new Response("[]"));
    const result = await hub.handle("connectorRun", { id: "github", operation: "commits", payload: {}, confirmed: false }) as ConnectorResult;
    expect(result.ok).toBe(true);
  });
});

describe("Downloading an update", () => {
  const bytes = Buffer.from("synthetic test installer bytes");
  const prefix = "https://github.com/Artik-HP/Excel-Business-Installer_Windows/releases/";
  const release = { tag_name: "v5.5.0", draft: false, prerelease: false, published_at: "2026-11-02T00:00:00Z", body: "Changes", html_url: prefix + "tag/v5.5.0",
    assets: [{ id: 1, name: "StoreFlow-Setup-5.5.0.exe", size: bytes.length, digest: "sha256:" + createHash("sha256").update(bytes).digest("hex"), browser_download_url: prefix + "download/v5.5.0/StoreFlow-Setup-5.5.0.exe" }] };
  const updates = (source: UnderlyingDefaultSource<Uint8Array>) => {
    const dir = unitDirectory("sf-rel-");
    const net = network(source, { highWaterMark: 0 });
    return { dir, updates: new Updates(dir, "5.4.0", async (url, init) => String(url).includes("api.github.com") ? new Response(JSON.stringify(release)) : net.fetch(url, init), async () => ({ signature: "unsigned", publisher: null })) };
  };
  /** Двигает поддельные часы, пока загрузка не закончится. */
  const wait = async (done: Promise<unknown>) => {
    let finished = false;
    void done.finally(() => { finished = true; }).catch(() => undefined);
    for (let i = 0; i < 200 && !finished; i++) {
      await vi.advanceTimersByTimeAsync(5000);
      await new Promise((r) => setImmediate(r));
    }
  };
  it("explains a broken connection and leaves no partial file", async () => {
    const u = updates({ start: (c) => c.enqueue(bytes.subarray(0, 5)), pull: (c) => c.error(new TypeError("terminated")) });
    await u.updates.check();
    await expect(u.updates.download(1)).rejects.toThrow("Сервер обновлений недоступен");
    expect(fs.readdirSync(u.dir)).toEqual([]);
  });
  it("finishes a slow download that keeps receiving data", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let sent = 0;
    const u = updates({
      async pull(c) {
        await new Promise((r) => setTimeout(r, 50_000)); // шесть порций — пять минут
        c.enqueue(bytes.subarray(sent, sent + 5));
        if ((sent += 5) >= bytes.length) c.close();
      },
    });
    await u.updates.check();
    const done = u.updates.download(1);
    await wait(done);
    expect((await done).bytes).toBe(bytes.length);
  });
  it("stops when the server falls silent and leaves no partial file", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let first = true;
    const u = updates({ pull(c) { if (!first) return new Promise(() => undefined); first = false; c.enqueue(bytes.subarray(0, 5)); } });
    await u.updates.check();
    const done = u.updates.download(1);
    await wait(done);
    await expect(done).rejects.toThrow("Истекло время проверки или загрузки обновления");
    expect(fs.readdirSync(u.dir)).toEqual([]);
  });
});

describe("A redirect in Electron", () => {
  type Listener = (...args: unknown[]) => void;
  // net.fetch в Electron при redirect: "manual" не отдаёт ответ 302, а отклоняет запрос
  const refused = async () => { throw new Error("Redirect was cancelled"); };
  function net(answer: (listeners: Record<string, Listener>) => void) {
    const seen = { headers: {} as Record<string, string>, aborted: 0, requests: 0 };
    const request = () => {
      const listeners: Record<string, Listener> = {};
      seen.requests++;
      return {
        setHeader: (name: string, value: string) => { seen.headers[name.toLowerCase()] = value; },
        on: (event: string, listener: (...args: never[]) => void) => { listeners[event] = listener as Listener; },
        abort: () => { seen.aborted++; },
        end: () => queueMicrotask(() => answer(listeners)),
      };
    };
    return { seen, request };
  }
  it("reaches the caller as an ordinary answer with the address", async () => {
    const n = net((on) => on.redirect(302, "GET", "https://files.example/x"));
    const response = await withRedirects(refused, n.request)("https://x", { redirect: "manual", headers: { Authorization: "Bearer t" } });
    expect([response.status, response.headers.get("location")]).toEqual([302, "https://files.example/x"]);
    expect(n.seen).toEqual({ headers: { authorization: "Bearer t" }, aborted: 1, requests: 1 });
  });
  it("is never followed or repeated for other requests and other errors", async () => {
    const n = net(() => undefined);
    await expect(withRedirects(refused, n.request)("https://x", { redirect: "manual", method: "POST", body: "1" })).rejects.toThrow("Redirect was cancelled");
    await expect(withRedirects(async () => { throw new Error("net::ERR_FAILED"); }, n.request)("https://x", { redirect: "manual" })).rejects.toThrow("ERR_FAILED");
    expect(n.seen.requests).toBe(0);
  });
  it("can be cancelled", async () => {
    const n = net(() => undefined);
    const controller = new AbortController();
    const waiting = withRedirects(refused, n.request)("https://x", { redirect: "manual", signal: controller.signal });
    await new Promise((r) => setImmediate(r));
    controller.abort();
    await expect(waiting).rejects.toThrow("aborted");
    expect(n.seen.aborted).toBe(1);
  });
});
