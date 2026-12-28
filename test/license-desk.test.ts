import { unitDirectory } from "./unit-directory";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { randomUUID, createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Licensing, validateLicense } from "../src/core/licensing";
const { LicenseDesk } = await import(pathToFileURL(path.resolve("license-manager/store.mjs")).href);
const opened: { close(): void }[] = [];
function profileCipher() {
  const key = randomBytes(32);
  return { available: () => true, encrypt(value: string) { const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv); return Buffer.concat([iv, c.update(value), c.final(), c.getAuthTag()]); }, decrypt(value: Buffer) { const c = createDecipheriv("aes-256-gcm", key, value.subarray(0, 12)); c.setAuthTag(value.subarray(-16)); return Buffer.concat([c.update(value.subarray(12, -16)), c.final()]).toString(); } };
}
afterEach(() => { for (const item of opened.splice(0)) item.close(); });
function setup() { const directory = unitDirectory("sf-desk-desk-"), cipher = profileCipher(); let now = Date.UTC(2026, 10, 2, 12); const desk = new LicenseDesk(directory, cipher, () => now); opened.push(desk); desk.initialize(); return { desk, directory, cipher, now: () => now, advance: (ms: number) => { now += ms; } }; }
describe("offline administrative issuance", () => {
  it.each([["trial", 3], ["monthly", 30], ["quarterly", 90], ["annual", 365]])("%s has exactly %s days and activates in the client", (plan, days) => {
    const t = setup(), license = t.desk.issue({ owner: "Synthetic customer", plan })[0];
    expect(Date.parse(license.expiresAt) - t.now()).toBe(Number(days) * 86400000);
    expect(validateLicense(license.code, t.desk.publicKey(), t.now()).owner).toBe("Synthetic customer");
  });
  it("lifetime has no expiration; custom preserves the chosen date", () => { const t = setup(); expect(t.desk.issue({ owner: "Owner", plan: "lifetime" })[0].expiresAt).toBeNull(); expect(t.desk.issue({ owner: "Owner", plan: "custom", expiresAt: "2027-01-03T12:00:00Z" })[0].expiresAt).toBe("2027-01-03T12:00:00.000Z"); });
  it("issues 500 unique valid signatures in one atomic batch", () => { const t = setup(), rows = t.desk.issue({ owner: "Batch", plan: "annual", count: 500 }); expect(new Set(rows.map((r: {code: string}) => r.code)).size).toBe(500); expect(t.desk.history().filter((r: {action: string}) => r.action === "license.issue")).toHaveLength(500); for (const row of rows) expect(validateLicense(row.code, t.desk.publicKey(), t.now()).id).toBe(row.id); });
  it("rejects malformed input without partial issuance", () => { const t = setup(); for (const value of [{ plan: "toString" }, { plan: "custom", expiresAt: "broken" }, { plan: "monthly", seats: 0 }, { plan: "trial", count: 501 }, { plan: "monthly", deviceId: "hostname" }]) expect(() => t.desk.issue({ owner: "X", ...value })).toThrow(); expect(t.desk.list()).toHaveLength(0); });
  it("tampering, an unrelated signer, and expired codes are rejected", () => { const t = setup(), other = setup(), row = t.desk.issue({ owner: "X", plan: "trial" })[0]; const parts = row.code.split("."); parts[1] = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(parts[1], "base64url").toString()), owner: "Changed" })).toString("base64url"); expect(() => validateLicense(parts.join("."), t.desk.publicKey(), t.now())).toThrow(); expect(() => validateLicense(row.code, other.desk.publicKey(), t.now())).toThrow(); t.advance(72 * 3600000); expect(() => validateLicense(row.code, t.desk.publicKey(), t.now())).toThrow(); });
  it("renews with a new signature and atomically replaces old licenses", () => { const t = setup(), row = t.desk.issue({ owner: "X", plan: "monthly" })[0]; const renewed = t.desk.edit(row.id, { action: "renew", expiresAt: "2027-04-01T00:00:00Z" }); expect(renewed.code).not.toBe(row.code); const replacement = t.desk.replace(row.id); expect(t.desk.get(row.id).status).toBe("replaced"); expect(t.desk.get(row.id).replacedBy).toBe(replacement.id); expect(() => t.desk.replace(row.id)).toThrow(); });
  it("does not pretend local revoke can invalidate a distributed offline signature", () => { const t = setup(), row = t.desk.issue({ owner: "X", plan: "annual" })[0]; t.desk.edit(row.id, { action: "revoke" }); expect(t.desk.get(row.id).status).toBe("revoked"); expect(validateLicense(row.code, t.desk.publicKey(), t.now()).id).toBe(row.id); });
  it("signs an explicit conversion to lifetime and back to a dated custom license", () => {
    const t = setup(), row = t.desk.issue({ owner: "Conversion", plan: "monthly" })[0];
    const forever = t.desk.edit(row.id, { action: "renew", expiresAt: null });
    expect(validateLicense(forever.code, t.desk.publicKey(), t.now())).toMatchObject({ plan: "lifetime", expiresAt: null });
    const dated = t.desk.edit(row.id, { action: "renew", expiresAt: "2027-04-01T00:00:00Z" });
    expect(validateLicense(dated.code, t.desk.publicKey(), t.now())).toMatchObject({ plan: "custom", expiresAt: "2027-04-01T00:00:00.000Z" });
    const replacement = t.desk.replace(row.id);
    expect(t.desk.state().stats.active).toBe(1);
    expect(() => t.desk.edit(row.id, { action: "renew", expiresAt: null })).toThrow();
    expect(t.desk.get(replacement.id).status).toBe("active");
  });
  it("searches keys, client, comments, dates and exports safe CSV", () => { const t = setup(), row = t.desk.issue({ owner: "=FORMULA", plan: "monthly", comment: "note" })[0]; expect(t.desk.list({ search: row.code })).toHaveLength(1); expect(t.desk.list({ search: "note" })).toHaveLength(1); expect(t.desk.list({ from: "2027-01-01" })).toHaveLength(0); expect(t.desk.exportCsv()).toContain("'=FORMULA"); });
});
describe("protected owner storage and recovery", () => {
  it("preserves a damaged issuer instead of creating a replacement key or overwriting its records", () => {
    const t = setup(), row = t.desk.issue({ owner: "Preserved", plan: "annual" })[0], backup = t.desk.backup("backup-secret-password");
    t.desk.db.prepare("DELETE FROM metadata WHERE key='identity'").run();
    expect(() => t.desk.initialize()).toThrow();
    expect(() => t.desk.restore(backup, "backup-secret-password")).toThrow();
    expect(t.desk.db.prepare("SELECT id FROM licenses").get().id).toBe(row.id);
    expect(t.desk.db.prepare("SELECT COUNT(*) n FROM audit").get().n).toBeGreaterThan(0);
  });
  it("does not store plaintext private material or codes in SQLite", () => { const t = setup(), row = t.desk.issue({ owner: "X", plan: "annual" })[0]; t.desk.db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); const bytes = fs.readFileSync(path.join(t.directory, "licenses.sqlite")).toString(); expect(bytes).not.toContain(row.code); expect(bytes).not.toContain("PRIVATE KEY"); expect(() => t.desk.initialize()).toThrow(); });
  it("password survives restart and blocks administrative functions", () => { const t = setup(); t.desk.password("strong-test-password-2026"); t.desk.lock(); expect(() => t.desk.issue({ owner: "X", plan: "annual" })).toThrow(); expect(() => t.desk.unlock("wrong-password-2026")).toThrow(); t.desk.unlock("strong-test-password-2026"); expect(t.desk.state().locked).toBe(false); const reopened = new LicenseDesk(t.directory, t.cipher); opened.push(reopened); expect(reopened.state().locked).toBe(true); });
  it("reports the real cause when SQLite has already cancelled the transaction", () => {
    const t = setup();
    const insert = "INSERT OR ROLLBACK INTO metadata VALUES('sample','1')";
    t.desk.db.exec(insert);
    expect(() => t.desk.transaction(() => t.desk.db.exec(insert))).toThrow("UNIQUE constraint failed");
  });
  it("restores issuer identity, full history and licenses from authenticated encrypted backup", () => {
    const t = setup(), row = t.desk.issue({ owner: "X", plan: "lifetime" })[0];
    t.desk.transaction(() => {
      for (let i = 0; i < 2050; i++) t.desk.event("control.event");
    });
    const bytes = t.desk.backup("backup-secret-password");
    expect(bytes.toString()).not.toContain(row.code);
    const target = setup();
    target.desk.restore(bytes, "backup-secret-password");
    expect(target.desk.publicKey()).toBe(t.desk.publicKey());
    expect(target.desk.get(row.id).code).toBe(row.code);
    expect(target.desk.db.prepare("SELECT COUNT(*) n FROM audit").get().n).toBeGreaterThan(2050);
  });
  it("wrong password and corruption cannot alter the current issuer or database", () => { const t = setup(); t.desk.issue({ owner: "X", plan: "annual" }); const before = t.desk.publicKey(), bytes = t.desk.backup("backup-secret-password"); expect(() => t.desk.restore(bytes, "incorrect-password")).toThrow(); const corrupted = Buffer.from(bytes); corrupted[corrupted.length - 20] ^= 1; expect(() => t.desk.restore(corrupted, "backup-secret-password")).toThrow(); expect(t.desk.publicKey()).toBe(before); expect(t.desk.list()).toHaveLength(1); });
  it("client enforces the optional installation binding and preserves activation through restart", () => {
    const t = setup(), files = [path.join(t.directory, "a.json"), path.join(t.directory, "b.json")];
    const options = { files, publicKey: t.desk.publicKey(), clock: t.now, monotonic: () => 0, start: true };
    const client = new Licensing(options), id = JSON.parse(fs.readFileSync(files[0], "utf8")).data.deviceId;
    const row = t.desk.issue({ owner: "Bound", plan: "annual", deviceId: id })[0];
    expect(client.activate(row.code).status).toBe("activated"); expect(new Licensing(options).status().writable).toBe(true);
    expect(() => validateLicense(row.code, t.desk.publicKey(), t.now(), randomUUID())).toThrow();
  });
  it("expired authentic offline codes remain readable and report expiry after restart", () => {
    const t = setup(), options = { files: [path.join(t.directory, "client.json")], publicKey: t.desk.publicKey(), clock: t.now, monotonic: () => 0, start: true };
    const client = new Licensing(options), row = t.desk.issue({ owner: "Expiry", plan: "monthly" })[0]; client.activate(row.code); t.advance(30 * 86400000);
    expect(client.status()).toMatchObject({ status: "expired", writable: false, remainingMs: 0 }); expect(new Licensing(options).status().status).toBe("expired");
  });
  it("local verification uses no server; deactivation persists and the owner can reactivate", async () => {
    const t = setup(), options = { files: [path.join(t.directory, "client.json")], publicKey: t.desk.publicKey(), clock: t.now, monotonic: () => 0, start: true, fetch: async () => { throw Error("network must not run"); } };
    const client = new Licensing(options), row = t.desk.issue({ owner: "Offline", plan: "lifetime" })[0]; client.activate(row.code);
    expect((await client.refresh()).writable).toBe(true); expect((await client.deactivateOnline()).writable).toBe(false); expect(new Licensing(options).status().writable).toBe(false); expect(client.activate(row.code).writable).toBe(true);
  });
  it("same certificate cannot roll back observed time; a newly signed certificate repairs a corrected clock", () => {
    const t = setup(), options = { files: [path.join(t.directory, "client.json")], publicKey: t.desk.publicKey(), clock: t.now, monotonic: () => 0, start: true };
    const client = new Licensing(options), row = t.desk.issue({ owner: "Clock", plan: "lifetime" })[0]; client.activate(row.code); const originalStart = client.status().startedAt;
    t.advance(365 * 86400000); client.status(); t.advance(-365 * 86400000 + 3600000);
    expect(client.status().writable).toBe(false); expect(() => client.activate(row.code)).toThrow();
    const fresh = t.desk.issue({ owner: "Clock repair", plan: "lifetime" })[0]; expect(client.activate(fresh.code).writable).toBe(true); expect(new Licensing(options).status().writable).toBe(true); expect(client.status().startedAt).toBe(originalStart);
  });
});
