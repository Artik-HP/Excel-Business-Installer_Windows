import fs from "node:fs";
import path from "node:path";
import { createHash, generateKeyPairSync, sign, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Licensing, validateLicense } from "../src/core/licensing";
import { TRIAL_MS, allowedWithoutLicense, licenseReadActions } from "../src/shared/licensing";
import { actions } from "../src/shared/contracts";
import { Service } from "../src/core/service";
import { workflowDef } from "../src/shared/workflow";

const root = path.resolve("local-work/stages/20261101-hover-trial/unit"); fs.mkdirSync(root, { recursive: true });
const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const services: Service[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const s of services.splice(0)) { s.workflow.dispose(); s.db.close(); } });
function setup(start = true) {
  const dir = fs.mkdtempSync(path.join(root, "p-"));
  let now = Date.UTC(2026, 10, 1, 10);
  const options = { files: [path.join(dir, "outside-db/a.json"), path.join(dir, "mirror/b.json")], publicKey, start, clock: () => now, monotonic: () => 0 };
  const access = new Licensing(options);
  const code = (patch = {}) => { const body = Buffer.from(JSON.stringify({ version: 1, product: "StoreFlow", id: "one-off-test", owner: "Синтетический владелец", issuedAt: new Date(now).toISOString(), ...patch })).toString("base64url"); return `SF1.${body}.${sign(null, Buffer.from(body), keys.privateKey).toString("base64url")}`; };
  return { dir, options, access, code, advance: (n: number) => { now += n; } };
}
describe("72-hour offline trial", () => {
  it("does not start from a background-only or read-only inspection", () => {
    const t = setup(false); expect(t.access.status().status).toBe("firstRun");
    expect(t.options.files.some(f => fs.existsSync(f))).toBe(false);
    expect(t.access.start().status).toBe("trial");
    t.advance(1000); expect(t.access.start().remainingMs).toBe(TRIAL_MS - 1000);
  });
  it("starts once, survives restart, expires at the exact 72-hour boundary", () => {
    const t = setup(); expect(t.access.status()).toMatchObject({ status: "trial", remainingMs: TRIAL_MS });
    t.advance(TRIAL_MS - 1); expect(t.access.status()).toMatchObject({ status: "trial", writable: true, remainingMs: 1 });
    const again = new Licensing(t.options); expect(again.status().remainingMs).toBe(1);
    t.advance(1); expect(again.status()).toMatchObject({ status: "expired", writable: false, remainingMs: 0 });
    expect(() => again.assert("productSave")).toThrow("Пробный период завершён");
  });
  it("uses monotonic elapsed time during a running session when wall time stalls", () => {
    const t = setup(false); let tick = 0;
    const access = new Licensing({ ...t.options, start: true, monotonic: () => tick });
    tick = TRIAL_MS; expect(access.status().writable).toBe(false);
  });
  it("timezone changes do not change UTC start/end timestamps", () => {
    const t = setup(); const before = t.access.status();
    const old = process.env.TZ;
    try { process.env.TZ = "Pacific/Honolulu"; expect(t.access.status().endsAt).toBe(before.endsAt); process.env.TZ = "Europe/Kyiv"; expect(t.access.status().startedAt).toBe(before.startedAt); }
    finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
  });
  it("detects clock rollback without extending the deadline", () => {
    const t = setup(); const end = t.access.status().endsAt;
    t.advance(3600000); t.access.status(); t.advance(-3600001);
    expect(t.access.status()).toMatchObject({ status: "review", writable: false, endsAt: end });
    expect(new Licensing(t.options).status().status).toBe("review");
  });
  it("retains the original trial when one anchor or the entire database profile is removed", () => {
    const t = setup(); t.advance(100000); t.access.status(); fs.unlinkSync(t.options.files[0]);
    const restored = new Licensing(t.options); expect(restored.status().remainingMs).toBe(TRIAL_MS - 100000);
    expect(fs.existsSync(t.options.files[0])).toBe(true);
  });
  it("does not silently restart on corruption and a valid activation recovers access", () => {
    const t = setup(); fs.writeFileSync(t.options.files[0], "{broken");
    const broken = new Licensing(t.options); expect(broken.status().status).toBe("review");
    expect(broken.activate(t.code()).status).toBe("activated");
    expect(new Licensing(t.options).status().status).toBe("activated");
  });
  it("a stored checksum mismatch is a review condition, not expiry", () => {
    const t = setup(); for (const f of t.options.files) fs.writeFileSync(f, JSON.stringify({ data: { version: 1, started: 1, lastSeen: 2 }, checksum: "wrong" }));
    expect(new Licensing(t.options).status().status).toBe("review");
  });
  it.each(["EPERM", "EACCES", "EBUSY"])("retries a transient Windows %s anchor replacement without losing the trial", code => {
    const t = setup(), rename = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementationOnce(() => { throw Object.assign(new Error("synthetic sharing violation"), { code }); }).mockImplementation(rename);
    t.advance(60000); expect(t.access.status()).toMatchObject({ status: "trial", remainingMs: TRIAL_MS - 60000 });
    expect(fs.readFileSync(t.options.files[0], "utf8")).toBe(fs.readFileSync(t.options.files[1], "utf8"));
  });
});
describe("signed activation", () => {
  it.each([0, TRIAL_MS + 1])("activates before or after expiry, persists without repeated entry (%s)", elapsed => {
    const t = setup(); t.advance(elapsed);
    expect(t.access.activate(t.code())).toMatchObject({ status: "activated", owner: "Синтетический владелец", writable: true });
    t.advance(TRIAL_MS * 100); expect(new Licensing(t.options).status().writable).toBe(true);
  });
  it("rejects wrong signature, wrong product, damaged and expired codes without writing anchors", () => {
    const t = setup(); t.access.activate(t.code());
    const before = t.options.files.map(f => fs.readFileSync(f, "utf8"));
    for (const code of ["1234", t.code().slice(0, -5), t.code({ product: "Other" }), t.code({ expiresAt: "2020-01-01T00:00:00Z" }), t.code({ issuedAt: "invalid" })]) {
      expect(() => t.access.activate(code)).toThrow();
      expect(t.options.files.map(f => fs.readFileSync(f, "utf8"))).toEqual(before);
      expect(t.access.status().status).toBe("activated");
    }
  });
  it("requires a configured public key, contains no universal password", () => {
    const t = setup(); expect(() => validateLicense(t.code(), "", Date.now())).toThrow("не настроен");
    const other = generateKeyPairSync("ed25519").publicKey.export({ format: "pem", type: "spki" }).toString();
    expect(() => validateLicense(t.code(), other, Date.now())).toThrow("Код активации");
  });
});
describe("core enforcement and preservation", () => {
  it("keeps explicit read/recovery exceptions valid and fails closed on new actions", () => {
    expect([...licenseReadActions].filter(a => !(a in actions))).toEqual([]);
    expect(allowedWithoutLicense("futureMutation")).toBe(false);
    expect(allowedWithoutLicense("backgroundSet", { enabled: false })).toBe(true);
    expect(allowedWithoutLicense("backgroundSet", { enabled: true })).toBe(false);
    expect(allowedWithoutLicense("tradeSessionSave", { saveAs: false })).toBe(false);
    expect(allowedWithoutLicense("tradeSessionSave", { saveAs: true })).toBe(true);
    expect(allowedWithoutLicense("excelExport", { pricePercent: 15 })).toBe(false);
  });
  it("blocks direct service, AI and queued automation while read, backup and rescue still work", async () => {
    const t = setup(); const svc = new Service(path.join(t.dir, "profile")); services.push(svc); svc.access = t.access;
    await svc.execute("productSave", { sku: "ONE", name: "Синтетический товар" });
    const before = svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM products")!.n;
    t.advance(TRIAL_MS);
    await expect(svc.execute("productSave", { sku: "TWO", name: "Blocked" })).rejects.toThrow("Пробный период");
    await expect(svc.execute("assistantPlan", { query: "Покажи товары" })).rejects.toThrow("Пробный период");
    await expect(svc.execute("workflowRun", { id: "synthetic" })).rejects.toThrow();
    expect((await svc.execute("snapshot", {}))).toBeDefined();
    const copy = path.join(t.dir, "copy.sqlite"); await svc.execute("backup", {}, copy); expect(fs.existsSync(copy)).toBe(true);
    const draft = await svc.execute("licenseDraftSave", { section: "products", fields: [{ id: "name", value: "Незаписанный текст" }] }) as { file: string };
    expect(fs.readFileSync(draft.file, "utf8")).toContain("Незаписанный текст");
    svc.workflow.tick(); svc.workflow.pump(); await svc.workflow.settle();
    expect(svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM products")!.n).toBe(before);
  });
  it("demo switching and DB restore never own the access state", async () => {
    const t = setup(); const svc = new Service(path.join(t.dir, "profile")); services.push(svc); svc.access = t.access;
    const start = t.access.status().startedAt;
    await svc.execute("demo", { enabled: true }); await svc.execute("demo", { enabled: false });
    const copy = path.join(t.dir, "copy.sqlite"); await svc.execute("backup", {}, copy);
    await svc.execute("restore", {}, copy);
    expect(t.access.status().startedAt).toBe(start); expect(t.options.files.every(f => fs.existsSync(f))).toBe(true);
  });
  it("a valid record restored with an older lastSeen cannot postpone the original start", () => {
    const t = setup(), old = JSON.parse(fs.readFileSync(t.options.files[0], "utf8"));
    t.advance(3600000); t.access.status();
    old.checksum = createHash("sha256").update(JSON.stringify(old.data)).digest("hex"); fs.writeFileSync(t.options.files[0], JSON.stringify(old));
    expect(new Licensing(t.options).status().remainingMs).toBe(TRIAL_MS - 3600000);
  });
  it("finishes an already accepted atomic import across the expiry boundary without a partial posting", async () => {
    const t = setup(), svc = new Service(path.join(t.dir, "profile")); services.push(svc); svc.access = t.access;
    const file = path.join(t.dir, "atomic.csv"); fs.writeFileSync(file, "SKU;Название\n" + Array.from({ length: 300 }, (_, i) => `T${i};Товар ${i}`).join("\n"));
    const opened = await svc.excel.open(file);
    svc.excel.progress = (phase, count) => { if (phase === "import" && count === 0) t.advance(TRIAL_MS); };
    await expect(svc.execute("excelCommit", { token: opened.token, sheet: opened.sheets[0].name, mapping: { sku: "SKU", name: "Название" }, mode: "catalog", policy: "create", id: randomUUID() })).resolves.toContain("300");
    expect(svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM products")!.n).toBe(300);
    expect(t.access.status().status).toBe("expired");
    await expect(svc.execute("productSave", { sku: "NEXT", name: "No" })).rejects.toThrow("Пробный период");
  });
  it("rechecks the license when a delayed background write actually reaches the worker queue", async () => {
    const t = setup(), svc = new Service(path.join(t.dir, "profile")); services.push(svc); svc.access = t.access;
    let release!: () => void; const waiting = new Promise<void>(r => { release = r; });
    svc.host = { event: () => {}, exec: async fn => { await waiting; return fn(); } };
    const out = path.join(t.dir, "out"); fs.mkdirSync(out); const folder = svc.workflow.registerFolder(out);
    const wf = svc.workflow.save(undefined, workflowDef.parse({ name: "Delayed", enabled: false, trigger: { kind: "manual" }, steps: [{ id: randomUUID(), kind: "backup", folder: folder.id }, { id: randomUUID(), kind: "notify", level: "info", message: "Synthetic" }] }));
    svc.workflow.run(wf.id); t.advance(TRIAL_MS); release(); await svc.workflow.settle();
    expect(svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE body='Synthetic'")!.n).toBe(0);
    expect(fs.readdirSync(out)).toEqual([]);
    expect(() => svc.workflow.run(wf.id)).toThrow("Пробный период");
  });
});
