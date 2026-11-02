import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import { read, utils, write } from "xlsx";
import { Service } from "../src/core/service";
import { BackupCenter } from "../src/core/backup-center";
import { Licensing } from "../src/core/licensing";
import { ConnectorStore } from "../src/core/connectors/store";
import { ConnectorHub } from "../src/core/connectors";
import { connectorConfigSchema } from "../src/shared/connectors";
import { planSmartMove } from "../src/core/smart-move/engine";
import { runLeaf, type Cand } from "../src/core/smart-move/allocate";
import { dataset, row, stores } from "./helpers/smart-move";
import { patchWorkbook } from "../src/core/trading/ooxml";
import { readTableFile } from "../src/core/table/formats";
import { openTradeFiles, tradeView } from "../src/core/trading/workbook";
import { readTradeSession, writeTradeSession } from "../src/core/trading/session-file";
import { TradeRecoveryStore } from "../src/core/trading/recovery";
import { allocationRuleSchema } from "../src/shared/trading";

const root = path.resolve("local-work/stages/20261102-audit-fixes/unit");
fs.mkdirSync(root, { recursive: true });
const directories: string[] = [];
const services: Service[] = [];
function temp() {
  const dir = fs.mkdtempSync(path.join(root, "case-")); directories.push(dir); return dir;
}
const cipher = { available: () => true, encrypt: (s: string) => Buffer.from(s), decrypt: (s: Buffer) => s.toString() };
afterEach(() => {
  vi.restoreAllMocks();
  for (const svc of services.splice(0)) { svc.workflow.dispose(); svc.db.close(); }
  for (const dir of directories.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

it("F01 restores a valid session and recovery checkpoint through a canonicalized TEMP junction", async () => {
  const dir = temp(), source = path.join(dir, "original.csv"), saved = path.join(dir, "saved.sftsession");
  fs.writeFileSync(source, "SKU;Store;Stock\n001;A;5");
  const session = await openTradeFiles([source]), view = tradeView(session);
  const draft = { selected: view.tables.map(t => t.id), table: view.tables[0].id, mapping: {}, rules: [allocationRuleSchema.parse({ name: "audit" })], blankNumbers: "reject" as const, scope: "store" as const, excelVersion: "2007" as const, search: "", onlyPurchase: false };
  await writeTradeSession(session, draft, saved);
  const recovery = new TradeRecoveryStore(dir), id = randomUUID();
  await recovery.checkpoint("audit", false, id, session, draft);
  const real = path.join(dir, "real"), alias = path.join(dir, "alias");
  fs.mkdirSync(real); fs.symlinkSync(real, alias, "junction");
  const original = fs.readFileSync(saved);
  vi.spyOn(os, "tmpdir").mockReturnValue(alias);
  try {
    const opened = await readTradeSession(saved);
    expect(opened.session.tables[0].rows).toEqual(session.tables[0].rows);
    expect(opened.draft).toEqual(draft);
    expect((await recovery.restore("audit", false, id)).session.tables[0].rows).toEqual(session.tables[0].rows);
    expect(fs.readFileSync(saved)).toEqual(original);
    expect(fs.readdirSync(real)).toEqual([]);
  } finally { fs.unlinkSync(alias); }
});

it("F02 allocates 30 units in the turnover ratio 1 : 0.5 as 20 : 10", () => {
  const input = dataset([row("S", "P", { stock: 30 }), row("A", "P", { stock: 10, sales: 10 }), row("B", "P", { stock: 10, sales: 5 })], stores("S", "A", "B"));
  const result = planSmartMove(input, { sources: { mode: "only", stores: ["S"] }, targets: { mode: "only", stores: ["A", "B"] }, strategy: { kind: "proportional", metric: "turnover" } });
  expect(result.ok).toBe(true);
  expect(Object.fromEntries(result.lines.map(l => [l.to, l.qty]))).toEqual({ A: 20000, B: 10000 });
});

describe("F02 proportional business ratios", () => {
  it.each([
    { weights: [1, 0.5], caps: [30, 30], expected: [20, 10] },
    { weights: [2, 1], caps: [30, 30], expected: [20, 10] },
    { weights: [0.2, 0.1], caps: [30, 30], expected: [20, 10] },
    { weights: [1, 0.5], caps: [12, 30], expected: [12, 18] },
    { weights: [0, null, -1, 1, 0.5], caps: [30, 30, 30, 30, 30], expected: [0, 0, 0, 20, 10] },
    { weights: [2e12, 1e12], caps: [30, 30], expected: [20, 10] },
  ])("preserves $weights with capacities $caps", ({ weights, caps, expected }) => {
    const cands: Cand[] = weights.map((v, i) => ({ store: String(i), name: String(i), tie: String(i), cap: caps[i], values: new Map([["turnover", v]]), flags: new Set() }));
    const result = runLeaf(30, cands, { kind: "proportional", metric: "turnover" }, 0, true);
    const byStore = new Map(result.ordered.map((c, i) => [c.store, result.units[i]]));
    expect(cands.map(c => byStore.get(c.store))).toEqual(expected);
  });
});

it("F03 persists an activated license after correcting a clock that started a day ahead", async () => {
  const { LicenseEngine } = await import(pathToFileURL(path.resolve("server/license-manager/engine.mjs")).href);
  const dir = temp(), at = Date.UTC(2026, 10, 2, 12), keys = generateKeyPairSync("ed25519");
  let clock = at + 86400000;
  const engine = new LicenseEngine({ directory: path.join(dir, "server"), privateKey: keys.privateKey, now: () => at });
  try {
    const issued = engine.create({ owner: "Synthetic", plan: "monthly" });
    const options = { files: [path.join(dir, "a.json"), path.join(dir, "b.json")], publicKey: keys.publicKey.export({ type: "spki", format: "pem" }).toString(), serverUrl: "http://127.0.0.1:17843", clock: () => clock, monotonic: () => 0, fetch: async (_url: unknown, init?: RequestInit) => Response.json(engine.activate(JSON.parse(String(init?.body)))) };
    const client = new Licensing(options); client.start(); clock = at;
    expect((await client.activateOnline(issued.key)).status).toBe("activated");
    const stored = JSON.parse(fs.readFileSync(options.files[0], "utf8")).data;
    expect(stored.started).toBeLessThanOrEqual(stored.lastSeen);
    const restarted = new Licensing(options);
    expect(restarted.status().status).toBe("activated");
    expect(JSON.parse(fs.readFileSync(options.files[0], "utf8")).data.deviceId).toBe(stored.deviceId);
    clock = at - 86400000;
    expect(new Licensing(options).status().writable).toBe(false);
  } finally { engine.close(); }
});

it.each(["save", "secret", "disconnect"])("F07 discards a completed check after configuration change: %s", async change => {
  const store = new ConnectorStore(path.join(temp(), "connectors.json"), cipher);
  store.save("github", true, connectorConfigSchema.parse({ owner: "old", repo: "repo" }));
  let resolve!: (response: Response) => void;
  const hub = new ConnectorHub(store, async () => new Promise<Response>(done => { resolve = done; }));
  const pending = hub.run({ id: "github", operation: "test", payload: {}, confirmed: false });
  if (change === "save") store.save("github", true, connectorConfigSchema.parse({ owner: "new", repo: "other" }));
  else if (change === "secret") store.setSecret("github", "new synthetic secret");
  else store.disconnect("github");
  resolve(Response.json({ id: 1, full_name: "old/repo" }));
  const result = await pending;
  expect(result.ok).toBe(false);
  expect(result.data).toBeUndefined();
  expect(store.get("github").lastCheck).toBeNull();
});

it.each([{ ok: false, error: "unavailable" }, { ok: true }, { ok: true, service: "other", schema: 1 }, { ok: true, service: "storeflow-neon-bridge", schema: 2 }])("F08 rejects invalid health response %o", async health => {
  const store = new ConnectorStore(path.join(temp(), "connectors.json"), cipher);
  store.save("neon", true, connectorConfigSchema.parse({ baseUrl: "https://backend.invalid" })); store.setSecret("neon", "synthetic");
  const result = await new ConnectorHub(store, async () => Response.json(health)).run({ id: "neon", operation: "test", payload: {}, confirmed: false });
  expect(result.ok).toBe(false); expect(store.get("neon").status).toBe("error");
});

it("F08 accepts the documented bridge identity and schema", async () => {
  const store = new ConnectorStore(path.join(temp(), "connectors.json"), cipher);
  store.save("neon", true, connectorConfigSchema.parse({ baseUrl: "https://backend.invalid" })); store.setSecret("neon", "synthetic");
  expect((await new ConnectorHub(store, async () => Response.json({ ok: true, service: "storeflow-neon-bridge", schema: 1 })).run({ id: "neon", operation: "test", payload: {}, confirmed: false })).ok).toBe(true);
});

it("F04 independently schedules real and demo backups across restart", async () => {
  const dir = temp(), svc = new Service(path.join(dir, "profile")); services.push(svc);
  let now = Date.UTC(2026, 10, 2, 13);
  const center = new BackupCenter(svc, { now: () => now });
  center.policy({ enabled: true, intervalHours: 24, keepDays: 30, keepCount: 30, maxMiB: 2048 });
  await svc.execute("demo", { enabled: true });
  expect(await center.automatic()).not.toBeNull();
  await svc.execute("demo", { enabled: false }); now += 60000;
  expect(await center.automatic()).not.toBeNull();
  const restarted = new BackupCenter(svc, { now: () => now });
  expect(await restarted.automatic()).toBeNull();
  await svc.execute("demo", { enabled: true });
  expect(await restarted.automatic()).toBeNull();
  now += 24 * 3600000;
  expect(await restarted.automatic()).not.toBeNull();
});

it("F04 safely migrates a legacy schedule with unknown backup mode", async () => {
  const dir = temp(), svc = new Service(path.join(dir, "profile")); services.push(svc);
  const now = Date.UTC(2026, 10, 2, 13), policy = { enabled: true, intervalHours: 24, keepDays: 30, keepCount: 30, maxMiB: 2048 };
  fs.writeFileSync(path.join(svc.directory, "backup-policy.json"), JSON.stringify({ policy, lastAutomatic: now }));
  const center = new BackupCenter(svc, { now: () => now });
  expect(await center.automatic()).not.toBeNull();
  const saved = JSON.parse(fs.readFileSync(path.join(svc.directory, "backup-policy.json"), "utf8"));
  expect(saved.lastAutomatic).toEqual({ real: now, demo: 0 });
});

it("F04 does not mark a failed backup as successful", async () => {
  const dir = temp(), svc = new Service(path.join(dir, "profile")); services.push(svc);
  const policy = { enabled: true, intervalHours: 24, keepDays: 30, keepCount: 30, maxMiB: 2048 };
  const center = new BackupCenter(svc, { checkSpace: () => { throw new Error("synthetic full disk"); } });
  center.policy(policy);
  await expect(center.automatic()).rejects.toThrow("synthetic full disk");
  expect(await new BackupCenter(svc).automatic()).not.toBeNull();
});

async function fixtureFile(dir: string, value: string) {
  const book = utils.book_new(); utils.book_append_sheet(book, utils.aoa_to_sheet([["SKU"], [value]]), "Data");
  const bytes = write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
  const file = path.join(dir, "source.xlsx"); fs.writeFileSync(file, bytes); return { file, bytes };
}
it("F05 preserves literal OOXML escape-like text, CR and Unicode when exporting", async () => {
  const dir = temp(), { bytes } = await fixtureFile(dir, "original");
  const expected = "_x0041_\rZ & < > 😀";
  const output = await patchWorkbook(bytes, [{ sheet: "Data", row: 2, column: 0, value: expected }]);
  expect(read(output, { type: "buffer" }).Sheets.Data.A2.v).toBe(expected);
  const file = path.join(dir, "output.xlsx"); fs.writeFileSync(file, output);
  expect((await readTableFile(file)).sheets[0].rows[0][0]).toBe(expected);
});

it.each(["bad\u0000text", "bad\ud800text", "bad\ufffftext"])("F05 rejects invalid XML text before export: %j", async value => {
  const { bytes } = await fixtureFile(temp(), "original");
  await expect(patchWorkbook(bytes, [{ sheet: "Data", row: 2, column: 0, value }])).rejects.toThrow("XML");
});

it.each(["shared", "inline", "cached"])("F06 decodes OOXML %s strings once, including escaped underscores", async kind => {
  const dir = temp(), { bytes } = await fixtureFile(dir, "original"), zip = await JSZip.loadAsync(bytes);
  const encoded = "line_x000D_end _x005F_x0041_ 😀";
  const cell = kind === "shared" ? '<c r="A2" t="s"><v>0</v></c>' : kind === "inline" ? `<c r="A2" t="inlineStr"><is><t>${encoded}</t></is></c>` : `<c r="A2" t="str"><f>\"text\"</f><v>${encoded}</v></c>`;
  zip.file("xl/worksheets/sheet1.xml", (await zip.file("xl/worksheets/sheet1.xml")!.async("string")).replace(/<c r="A2"[^>]*>[\s\S]*?<\/c>/, cell));
  if (kind === "shared") zip.file("xl/sharedStrings.xml", `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>${encoded}</t></si></sst>`);
  const file = path.join(dir, "encoded.xlsx"); fs.writeFileSync(file, await zip.generateAsync({ type: "nodebuffer" }));
  for (const options of [{}, { memoryStrings: { count: 0, chars: 0 } }])
    expect((await readTableFile(file, options)).sheets[0].rows[0][0]).toBe("line\rend _x0041_ 😀");
});
