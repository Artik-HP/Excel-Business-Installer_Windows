import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Licensing, validateLicense } from "../src/core/licensing";
import { brand } from "../src/shared/brand";
const enginePath = pathToFileURL(path.resolve("server/license-manager/engine.mjs")).href;
const serverPath = pathToFileURL(path.resolve("server/license-manager/server.mjs")).href;
const { LicenseEngine, plans: rawPlans } = await import(enginePath);
const plans = rawPlans as string[];
const { createLicenseServer } = await import(serverPath);
const root = path.resolve("local-work/stages/20261102-commercial/license-tests"); fs.mkdirSync(root, { recursive: true });
const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const engines: { close(): void }[] = [];
const servers: { close(callback: () => void): void; closeAllConnections(): void }[] = [];
afterEach(async () => { for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(resolve)); } for (const engine of engines.splice(0)) engine.close(); });
function setup() {
  const directory = fs.mkdtempSync(path.join(root, "state-")); let now = Date.UTC(2026, 10, 2, 12);
  const engine = new LicenseEngine({ directory, privateKey: keys.privateKey, now: () => now }); engines.push(engine);
  const make = (patch: Record<string, unknown> = {}) => engine.create({ owner: "Тестовый клиент", plan: "monthly", ...(patch.plan === "lifetime" ? { maxVersion: brand.version } : {}), ...patch });
  const deviceId = randomUUID();
  const access = new Licensing({ files: [path.join(directory, "client.json")], publicKey, serverUrl: "http://127.0.0.1:17843", clock: () => now, monotonic: () => 0, start: true,
    fetch: async (url, init) => { const input = JSON.parse(String(init?.body)); try { const result = String(url).endsWith("/trial") ? engine.trial(input) : String(url).endsWith("/activate") ? engine.activate(input) : engine.check(input, String(url).endsWith("/deactivate")); return Response.json(result); } catch (e) { const error = e as Error & { status?: number }; return Response.json({ error: error.message }, { status: error.status ?? 500 }); } },
  });
  return { engine, make, directory, deviceId, access, advance: (ms: number) => { now += ms; }, now: () => now };
}
describe("administrative license policies", () => {
  it("retries a transient Windows replacement lock and retains one atomic committed license", () => {
    const t = setup();
    const spy = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => { throw Object.assign(new Error("busy"), { code: "EPERM" }); });
    try { const issued = t.make(); expect(t.engine.list().items[0].id).toBe(issued.license.id); expect(t.engine.audit()).toHaveLength(1); }
    finally { spy.mockRestore(); }
  });
  it("owner setup refuses repository paths before generating or storing any private material", () => {
    for (const directory of [path.resolve("local-work/never-create-signing"), ...(process.platform === "win32" ? [path.resolve("local-work/never-create-signing").toUpperCase()] : [])]) {
      const result = spawnSync(process.execPath, ["server/license-manager/setup.mjs", "--directory", directory, "--server-url", "https://license.invalid"], { encoding: "utf8", windowsHide: true });
      expect(result.status).toBe(1); expect(result.stderr).toContain("outside the repository"); expect(fs.existsSync(directory)).toBe(false);
    }
  });
  it("bounds anonymous trial enrollment globally and persists the hourly limit across restart", () => {
    const directory = fs.mkdtempSync(path.join(root, "cap-")); const now = Date.now();
    const engine = new LicenseEngine({ directory, privateKey: keys.privateKey, now: () => now, trialsPerHour: 1 });
    engine.trial({ deviceId: randomUUID(), startedAt: new Date(now).toISOString() }); engine.close();
    const reopened = new LicenseEngine({ directory, privateKey: keys.privateKey, now: () => now, trialsPerHour: 1 }); engines.push(reopened);
    expect(() => reopened.trial({ deviceId: randomUUID(), startedAt: new Date(now).toISOString() })).toThrow("TRIAL_RATE_LIMIT");
    const { key } = reopened.create({ owner: "Paid synthetic", plan: "monthly" });
    expect(reopened.activate({ key, deviceId: randomUUID() }).code).toMatch(/^SF2\./);
  });
  it("keeps trial tombstones at capacity while existing devices and paid licenses remain usable", () => {
    const directory = fs.mkdtempSync(path.join(root, "cap-")); const now = Date.now();
    const engine = new LicenseEngine({ directory, privateKey: keys.privateKey, now: () => now, maxTrialRecords: 1 }); engines.push(engine);
    const input = { deviceId: randomUUID(), startedAt: new Date(now).toISOString() };
    expect(engine.trial(input).code).toMatch(/^SF2\./); expect(engine.trial(input).code).toMatch(/^SF2\./);
    expect(() => engine.trial({ ...input, deviceId: randomUUID() })).toThrow("TRIAL_CAPACITY");
    expect(engine.list().items).toHaveLength(1);
  });
  it("bounds the retained audit and records how many historical entries were rotated", () => {
    const directory = fs.mkdtempSync(path.join(root, "audit-"));
    const engine = new LicenseEngine({ directory, privateKey: keys.privateKey, maxAuditRecords: 2 }); engines.push(engine);
    for (let n = 0; n < 4; n++) engine.create({ owner: "Synthetic", plan: "monthly" });
    expect(engine.audit()).toHaveLength(2);
    expect(JSON.parse(fs.readFileSync(path.join(directory, "licenses.json"), "utf8")).droppedAuditRecords).toBe(2);
  });
  it.each(plans)("issues the %s plan with explicit terms and no plaintext key in state", plan => {
    const t = setup(), issued = t.make({ plan, ...(["business", "enterprise", "internal"].includes(plan) ? { expiresAt: null } : {}), ...(plan === "custom" ? { expiresAt: "2027-01-02T12:00:00Z" } : {}) });
    expect(issued.key).toMatch(/^SFK-[A-Za-z0-9_-]{43}$/);
    expect(issued.license.plan).toBe(plan);
    expect(fs.readFileSync(path.join(t.directory, "licenses.json"), "utf8")).not.toContain(issued.key);
    expect(t.engine.list().items[0]).not.toHaveProperty("keyHash");
  });
  it("trial expires at exactly 72 continuous hours", () => { const t = setup(), { key } = t.make({ plan: "trial" }); t.advance(72 * 3600000 - 1); expect(t.engine.activate({ key, deviceId: t.deviceId }).code).toMatch(/^SF2\./); t.advance(1); expect(() => t.engine.activate({ key, deviceId: t.deviceId })).toThrow("EXPIRED"); });
  it("monthly is exactly 30 days", () => { const t = setup(), { license } = t.make(); expect(Date.parse(license.expiresAt) - t.now()).toBe(30 * 86400000); });
  it("quarterly is exactly 90 days even across month ends", () => { const t = setup(); t.advance(Date.UTC(2027, 0, 31, 12) - t.now()); const { license } = t.make({ plan: "quarterly" }); expect(Date.parse(license.expiresAt) - t.now()).toBe(90 * 86400000); });
  it("annual clamps leap-day to next February", () => { const t = setup(); t.advance(Date.UTC(2028, 1, 29, 12) - t.now()); const { license } = t.make({ plan: "annual" }); expect(license.expiresAt).toBe("2029-02-28T12:00:00.000Z"); });
  it("business requires an explicit subscription/perpetual decision", () => { const t = setup(); expect(() => t.make({ plan: "business" })).toThrow("EXPLICIT_TERM"); });
  it.each([{ plan: "unknown" }, { seats: 0 }, { seats: 1.5 }, { owner: "" }, { owner: "a\nb" }, { expiresAt: "invalid" }, { features: ["../secret"] }, { maxVersion: "latest" }])("rejects invalid policy %j without state writes", patch => { const t = setup(); expect(() => t.make(patch)).toThrow(); expect(t.engine.list().items).toHaveLength(0); });
  it("serializes ownership with an exclusive writer lock", () => { const t = setup(); expect(() => new LicenseEngine({ directory: t.directory, privateKey: keys.privateKey })).toThrow("STATE_LOCKED"); });
  it("retains committed licenses across a server restart", () => { const t = setup(), issued = t.make(); t.engine.close(); engines.splice(engines.indexOf(t.engine), 1); const engine = new LicenseEngine({ directory: t.directory, privateKey: keys.privateKey }); engines.push(engine); expect(engine.list().items[0].id).toBe(issued.license.id); });
});
describe("seats, revocation and signed leases", () => {
  it("uses the document kind for licensed stock and sale writes", async () => {
    const t = setup(), { key } = t.make({ features: ["stock"] }); await t.access.activateOnline(key);
    expect(() => t.access.assert("post", { kind: "receipt" })).not.toThrow();
    expect(() => t.access.assert("post", { kind: "sale" })).toThrow("не включена");
  });
  it("allows trusted assistant persistence only with its originating entitlement", async () => {
    const t = setup(), { key } = t.make({ features: ["assistant"] }); await t.access.activateOnline(key);
    expect(() => t.access.assert("assistantRemember")).not.toThrow();
    expect(() => t.access.assert("connectorRun")).toThrow("не включена");
  });
  it("checks transport expiry without disabling entitled actions on restricted plans", async () => {
    const t = setup(), { key } = t.make({ features: ["integrations"] }); await t.access.activateOnline(key);
    expect(() => t.access.assert("connectorRun")).not.toThrow(); expect(() => t.access.assert("externalRequest")).not.toThrow();
    t.advance(8 * 86400000); expect(() => t.access.assert("externalRequest")).toThrow();
  });
  it("replayed activation does not consume another seat", () => { const t = setup(), { key } = t.make(); const input = { key, deviceId: t.deviceId }; expect(t.engine.activate(input)).toEqual(t.engine.activate(input)); expect(t.engine.list().items[0].devices).toHaveLength(1); });
  it("rejects another device at the seat boundary", () => { const t = setup(), { key } = t.make(); t.engine.activate({ key, deviceId: t.deviceId }); expect(() => t.engine.activate({ key, deviceId: randomUUID() })).toThrow("DEVICE_LIMIT"); });
  it("supports business seats", () => { const t = setup(), { key } = t.make({ plan: "business", seats: 2, expiresAt: null }); t.engine.activate({ key, deviceId: t.deviceId }); t.engine.activate({ key, deviceId: randomUUID() }); expect(t.engine.list().items[0].devices).toHaveLength(2); });
  it("limits the lease to the earlier subscription end", () => { const t = setup(), { key, license } = t.make({ plan: "trial" }); const { code } = t.engine.activate({ key, deviceId: t.deviceId }); expect(validateLicense(code, publicKey, t.now(), t.deviceId).leaseUntil).toBe(license.expiresAt); });
  it("a lifetime server license still has a bounded offline lease", () => { const t = setup(), { key } = t.make({ plan: "lifetime" }); const { code } = t.engine.activate({ key, deviceId: t.deviceId }); expect(Date.parse(validateLicense(code, publicKey, t.now(), t.deviceId).leaseUntil!) - t.now()).toBe(7 * 86400000); });
  it("binds each signed certificate to its installation UUID", () => { const t = setup(), { key } = t.make(); const { code } = t.engine.activate({ key, deviceId: t.deviceId }); expect(() => validateLicense(code, publicKey, t.now(), randomUUID())).toThrow(); });
  it("rejects a tampered signature", () => { const t = setup(), { key } = t.make(); const { code } = t.engine.activate({ key, deviceId: t.deviceId }); expect(() => t.engine.check({ code: code.slice(0, -10) + "invalid", deviceId: t.deviceId })).toThrow("INVALID_LEASE"); });
  it("server revocation rejects existing certificates", () => { const t = setup(), { key, license } = t.make(); const { code } = t.engine.activate({ key, deviceId: t.deviceId }); t.engine.edit(license.id, { action: "revoke" }); expect(() => t.engine.check({ code, deviceId: t.deviceId })).toThrow("REVOKED"); });
  it("re-enabling a license does not revive pre-revocation certificates", () => { const t = setup(), { key, license } = t.make(); const { code } = t.engine.activate({ key, deviceId: t.deviceId }); t.engine.edit(license.id, { action: "revoke" }); t.engine.edit(license.id, { action: "enable" }); expect(() => t.engine.check({ code, deviceId: t.deviceId })).toThrow("ACTIVATION_REVOKED"); });
  it("reset revokes server refresh and releases seats", () => { const t = setup(), { key, license } = t.make(); const { code } = t.engine.activate({ key, deviceId: t.deviceId }); t.engine.edit(license.id, { action: "reset" }); expect(() => t.engine.check({ code, deviceId: t.deviceId })).toThrow("ACTIVATION_REVOKED"); expect(t.engine.activate({ key, deviceId: randomUUID() }).code).toMatch(/^SF2\./); });
  it("deactivation supports moving the license to a new device", () => { const t = setup(), { key } = t.make(); const { code } = t.engine.activate({ key, deviceId: t.deviceId }); expect(t.engine.check({ code, deviceId: t.deviceId }, true)).toEqual({ deactivated: true }); expect(t.engine.activate({ key, deviceId: randomUUID() }).code).toMatch(/^SF2\./); });
  it("an administrator can release one device without resetting others", () => { const t = setup(), { key, license } = t.make({ seats: 2 }); t.engine.activate({ key, deviceId: t.deviceId }); const other = randomUUID(); t.engine.activate({ key, deviceId: other }); t.engine.edit(license.id, { action: "removeDevice", deviceId: t.deviceId }); expect(t.engine.list().items[0].devices.map((d: { id: string }) => d.id)).toEqual([other]); });
  it("never shrinks seat count below current activations", () => { const t = setup(), { key, license } = t.make({ seats: 2 }); t.engine.activate({ key, deviceId: t.deviceId }); t.engine.activate({ key, deviceId: randomUUID() }); expect(() => t.engine.edit(license.id, { action: "policy", seats: 1 })).toThrow("REMOVE_DEVICES_FIRST"); });
  it("renewal is used by the next refresh", () => { const t = setup(), { key, license } = t.make(); const { code } = t.engine.activate({ key, deviceId: t.deviceId }); t.engine.edit(license.id, { action: "renew", expiresAt: "2030-01-01T00:00:00Z" }); expect(t.engine.certificate(t.engine.check({ code, deviceId: t.deviceId }).code).expiresAt).toBe("2030-01-01T00:00:00.000Z"); });
  it("search, status and active client count reflect actual activations", () => { const t = setup(), first = t.make(), second = t.make({ owner: "Другой клиент" }); t.engine.activate({ key: first.key, deviceId: t.deviceId }); t.engine.edit(second.license.id, { action: "revoke" }); expect(t.engine.list({ search: "Другой", status: "revoked" }).items).toHaveLength(1); expect(t.engine.list().activeClients).toBe(1); });
  it("all administrative and activation mutations enter the audit without activation key", () => { const t = setup(), { key, license } = t.make(); t.engine.activate({ key, deviceId: t.deviceId }); t.engine.edit(license.id, { action: "policy", owner: "Новый клиент" }); expect(t.engine.audit().map((r: { action: string }) => r.action)).toEqual(["license.create", "device.activate", "license.policy"]); expect(JSON.stringify(t.engine.audit())).not.toContain(key); });
});
describe("desktop signed lease enforcement", () => {
  it("signs the original local 72-hour trial without restarting its deadline", async () => { const t = setup(); const before = t.access.status().endsAt; t.advance(3600000); const checked = await t.access.refresh(); expect(checked).toMatchObject({ status: "trial", plan: "trial", endsAt: before }); expect(checked.remainingMs).toBe(71 * 3600000); });
  it("server remembers the first trial for an installation ID", () => { const t = setup(); const first = t.engine.trial({ deviceId: t.deviceId, startedAt: new Date(t.now()).toISOString() }); t.advance(3600000); const again = t.engine.trial({ deviceId: t.deviceId, startedAt: new Date(t.now()).toISOString() }); expect(t.engine.certificate(again.code).expiresAt).toBe(t.engine.certificate(first.code).expiresAt); });
  it("server refuses to restart an expired trial for the same installation", () => { const t = setup(); t.engine.trial({ deviceId: t.deviceId, startedAt: new Date(t.now()).toISOString() }); t.advance(72 * 3600000); expect(() => t.engine.trial({ deviceId: t.deviceId, startedAt: new Date(t.now()).toISOString() })).toThrow("EXPIRED"); });
  it("activates from a key without persisting that key", async () => { const t = setup(), { key } = t.make(); expect(await t.access.activateOnline(key)).toMatchObject({ status: "activated", seats: 1, plan: "monthly" }); expect(fs.readFileSync(path.join(t.directory, "client.json"), "utf8")).not.toContain(key); });
  it("offline lease expires at its signed boundary", async () => { const t = setup(), { key } = t.make(); await t.access.activateOnline(key); t.advance(7 * 86400000); expect(t.access.status().writable).toBe(false); });
  it("refresh repairs an expired lease while the subscription remains valid", async () => { const t = setup(), { key } = t.make(); await t.access.activateOnline(key); t.advance(8 * 86400000); expect(t.access.status().writable).toBe(false); expect((await t.access.refresh()).writable).toBe(true); });
  it("server rejection persists across restart and cannot fall back to trial", async () => { const t = setup(), { key, license } = t.make(); await t.access.activateOnline(key); t.engine.edit(license.id, { action: "revoke" }); await expect(t.access.refresh()).rejects.toThrow("отозвана"); expect(t.access.status().writable).toBe(false); const restored = new Licensing({ files: [path.join(t.directory, "client.json")], publicKey, clock: t.now, monotonic: () => 0 }); expect(restored.status().writable).toBe(false); });
  it("deactivation preserves viewing but prevents further writes", async () => { const t = setup(), { key } = t.make(); await t.access.activateOnline(key); await t.access.deactivateOnline(); expect(() => t.access.assert("productSave")).toThrow(); expect(() => t.access.assert("snapshot")).not.toThrow(); });
  it("license feature policies restrict mutations at core boundary", async () => { const t = setup(), { key } = t.make({ features: ["stock"] }); await t.access.activateOnline(key); expect(() => t.access.assert("productSave")).toThrow("не включена"); expect(() => t.access.assert("snapshot")).not.toThrow(); });
  it("version-limited lifetime rejects a certificate for an older application version", async () => { const t = setup(), { key } = t.make({ plan: "lifetime", maxVersion: "1.0.0" }); await expect(t.access.activateOnline(key)).rejects.toThrow(); });
  it("invalid new activation does not replace an active signed lease", async () => { const t = setup(), { key } = t.make(); await t.access.activateOnline(key); await expect(t.access.activateOnline("SFK-" + "a".repeat(43))).rejects.toThrow(); expect(t.access.status().writable).toBe(true); });
  it("network failure retains an existing unexpired signed lease", async () => { const t = setup(), { key } = t.make(); await t.access.activateOnline(key); const offline = new Licensing({ files: [path.join(t.directory, "client.json")], publicKey, serverUrl: "https://license.invalid", fetch: async () => { throw new Error("network"); }, clock: t.now, monotonic: () => 0 }); await expect(offline.refresh()).rejects.toThrow("соединение"); expect(offline.status().writable).toBe(true); });
});
describe("HTTP administrative isolation", () => {
  async function httpSetup() { const t = setup(), token = "synthetic-admin-token-" + randomUUID(); const server = createLicenseServer({ engine: t.engine, adminTokenHash: createHash("sha256").update(token).digest("hex") }); servers.push(server); await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); const base = `http://127.0.0.1:${server.address().port}`; return { ...t, token, base }; }
  it("ordinary client cannot list licenses or issue keys", async () => { const t = await httpSetup(); expect((await fetch(t.base + "/admin/licenses")).status).toBe(401); expect((await fetch(t.base + "/admin/licenses", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(401); });
  it("valid admin authentication creates and lists a license", async () => { const t = await httpSetup(), headers = { Authorization: "Bearer " + t.token, "Content-Type": "application/json" }; expect((await fetch(t.base + "/admin/licenses", { method: "POST", headers, body: JSON.stringify({ owner: "Test", plan: "lifetime", maxVersion: "5.4.0" }) })).status).toBe(201); expect((await (await fetch(t.base + "/admin/licenses", { headers })).json()).items).toHaveLength(1); });
  it("rejects browser origins unrelated to the administrative host", async () => { const t = await httpSetup(); expect((await fetch(t.base + "/admin/licenses", { headers: { Authorization: "Bearer " + t.token, Origin: "https://evil.invalid" } })).status).toBe(403); });
  it("rejects a license request with incorrect content type", async () => { const t = await httpSetup(); expect((await fetch(t.base + "/v1/activate", { method: "POST", body: "{}" })).status).toBe(415); });
  it("rejects malformed JSON", async () => { const t = await httpSetup(); expect((await fetch(t.base + "/v1/activate", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" })).status).toBe(400); });
  it("serves a separate real admin interface with restrictive CSP", async () => { const t = await httpSetup(), response = await fetch(t.base); expect(await response.text()).toContain("Excel Business License Manager"); expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'"); expect(response.headers.get("cache-control")).toBe("no-store"); });
});
