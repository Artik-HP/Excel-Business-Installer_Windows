import fs from "node:fs";
import path from "node:path";
import { createHash, createPublicKey, randomBytes, randomUUID, sign, verify } from "node:crypto";

export const plans = ["trial", "monthly", "quarterly", "annual", "lifetime", "business", "enterprise", "internal"];
const DAY = 86400000;
const hash = value => createHash("sha256").update(value).digest("hex");
const clone = value => structuredClone(value);
const fail = (code, status = 400) => { throw Object.assign(new Error(code), { status }); };
function text(value, max = 200) { if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u001f]/u.test(value)) fail("INVALID_INPUT"); return value.trim(); }
function integer(value, min, max) { if (!Number.isSafeInteger(value) || value < min || value > max) fail("INVALID_INPUT"); return value; }
const timestamp = value => { if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) fail("INVALID_DATE"); return new Date(value).toISOString(); };
function expiry(plan, now) {
  if (plan === "trial") return new Date(now + 3 * DAY).toISOString();
  if (plan === "monthly") return new Date(now + 30 * DAY).toISOString();
  if (!["quarterly", "annual"].includes(plan)) return null;
  const result = new Date(now), day = result.getUTCDate();
  result.setUTCDate(1); result.setUTCMonth(result.getUTCMonth() + (plan === "quarterly" ? 3 : 12));
  const end = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, end)); return result.toISOString();
}

/** One process owns the state. Atomic replacements, fsync, exclusive process lock and an audit
 * record are one commit. Secrets/signing material are provided by the operator outside the app. */
export class LicenseEngine {
  constructor({ directory, privateKey, now = Date.now, offlineDays = 7, maxTrialRecords = 10000, trialsPerHour = 100, maxAuditRecords = 100000 }) {
    if (privateKey.asymmetricKeyType !== "ed25519") fail("ED25519_REQUIRED");
    this.directory = path.resolve(directory); this.privateKey = privateKey;
    this.publicKey = createPublicKey(privateKey); this.now = now;
    this.offlineMs = integer(offlineDays, 1, 30) * DAY;
    this.maxTrialRecords = integer(maxTrialRecords, 1, 100000);
    this.trialsPerHour = integer(trialsPerHour, 1, 10000);
    this.maxAuditRecords = integer(maxAuditRecords, 1, 1000000);
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    this.lock = path.join(this.directory, "writer.lock");
    try { this.lockHandle = fs.openSync(this.lock, "wx", 0o600); fs.writeFileSync(this.lockHandle, String(process.pid)); }
    catch { fail("STATE_LOCKED", 503); }
    this.file = path.join(this.directory, "licenses.json");
    try {
      this.state = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, "utf8")) : { version: 1, licenses: [], audit: [] };
      if (this.state.version !== 1 || !Array.isArray(this.state.licenses) || !Array.isArray(this.state.audit)) fail("INVALID_STATE", 503);
    } catch (error) { this.close(); throw error; }
  }
  close() { if (this.lockHandle !== undefined) { fs.closeSync(this.lockHandle); this.lockHandle = undefined; fs.unlinkSync(this.lock); } }
  commit(state, action, licenseId, detail = {}) {
    state.audit.push({ id: randomUUID(), at: new Date(this.now()).toISOString(), action, licenseId, detail });
    if (state.audit.length > this.maxAuditRecords) {
      const dropped = state.audit.length - this.maxAuditRecords;
      state.audit.splice(0, dropped); state.droppedAuditRecords = (state.droppedAuditRecords ?? 0) + dropped;
    }
    const temp = this.file + "." + randomUUID() + ".tmp";
    try {
      const fd = fs.openSync(temp, "wx", 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(state)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      for (let attempt = 0; ; attempt++) {
        try { fs.renameSync(temp, this.file); break; }
        catch (error) {
          if (attempt === 4 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * 2 ** attempt);
        }
      }
      this.state = state;
    } finally { fs.rmSync(temp, { force: true }); }
  }
  publicRow(row) { const rest = clone(row); delete rest.keyHash; return rest; }
  list({ search = "", status = "all", plan = "all" } = {}) {
    const needle = String(search).slice(0, 200).toLocaleLowerCase();
    const rows = this.state.licenses.filter(row => [row.id, row.owner].some(v => v.toLocaleLowerCase().includes(needle)) && (plan === "all" || row.plan === plan) && (status === "all" || this.status(row) === status));
    return { items: rows.map(row => ({ ...this.publicRow(row), status: this.status(row) })), activeClients: this.state.licenses.filter(row => this.status(row) === "active" && row.devices.length > 0).length };
  }
  audit() { return clone(this.state.audit); }
  status(row) { return row.revoked ? "revoked" : row.expiresAt && Date.parse(row.expiresAt) <= this.now() ? "expired" : "active"; }
  create(input) {
    const owner = text(input.owner), plan = input.plan;
    if (!plans.includes(plan)) fail("INVALID_PLAN");
    const seats = integer(input.seats ?? 1, 1, 10000);
    const features = input.features ?? ["all"];
    if (!Array.isArray(features) || features.length > 50 || features.some(f => typeof f !== "string" || !/^[a-z][a-z0-9.-]{0,49}$/u.test(f))) fail("INVALID_FEATURES");
    const now = this.now(), key = "SFK-" + randomBytes(32).toString("base64url");
    const expiresAt = input.expiresAt === undefined ? expiry(plan, now) : input.expiresAt === null ? null : timestamp(input.expiresAt);
    if (plan === "trial" && expiresAt !== new Date(now + 3 * DAY).toISOString()) fail("TRIAL_MUST_BE_72_HOURS");
    if (["business", "enterprise", "internal"].includes(plan) && input.expiresAt === undefined) fail("EXPLICIT_TERM_REQUIRED");
    if (expiresAt && Date.parse(expiresAt) <= now) fail("INVALID_DATE");
    const maxVersion = input.maxVersion === undefined ? null : text(input.maxVersion, 30);
    if (maxVersion && !/^\d+\.\d+\.\d+$/u.test(maxVersion)) fail("INVALID_VERSION");
    if (plan === "lifetime" && !maxVersion) fail("LIFETIME_VERSION_REQUIRED");
    const row = { id: randomUUID(), owner, plan, seats, features, maxVersion, issuedAt: new Date(now).toISOString(), expiresAt, revoked: false, epoch: 0, keyHash: hash(key), devices: [] };
    const state = clone(this.state); state.licenses.push(row); this.commit(state, "license.create", row.id, { plan, seats });
    return { license: this.publicRow(row), key };
  }
  edit(id, input) {
    const state = clone(this.state), row = state.licenses.find(row => row.id === id);
    if (!row) fail("NOT_FOUND", 404);
    const action = input.action;
    if (action === "renew") {
      row.expiresAt = input.expiresAt === null ? null : timestamp(input.expiresAt);
      if (row.expiresAt && Date.parse(row.expiresAt) <= this.now()) fail("INVALID_DATE");
    } else if (action === "revoke" || action === "enable") { row.revoked = action === "revoke"; row.epoch++; }
    else if (action === "reset") { row.devices = []; row.epoch++; }
    else if (action === "removeDevice") { text(input.deviceId, 80); row.devices = row.devices.filter(d => d.id !== input.deviceId); }
    else if (action === "policy") {
      if (input.seats !== undefined) { const seats = integer(input.seats, 1, 10000); if (seats < row.devices.length) fail("REMOVE_DEVICES_FIRST"); row.seats = seats; }
      if (input.owner !== undefined) row.owner = text(input.owner);
      if (input.features !== undefined) { if (!Array.isArray(input.features) || input.features.length > 50 || input.features.some(v => typeof v !== "string" || !/^[a-z][a-z0-9.-]{0,49}$/u.test(v))) fail("INVALID_FEATURES"); row.features = input.features; }
      if (input.maxVersion !== undefined) { if (typeof input.maxVersion !== "string" || !/^\d+\.\d+\.\d+$/u.test(input.maxVersion)) fail("INVALID_VERSION"); row.maxVersion = input.maxVersion; }
    } else fail("INVALID_ACTION");
    this.commit(state, "license." + action, row.id);
    return this.publicRow(row);
  }
  device(value) { const id = text(value, 80); if (!/^[a-f0-9-]{36}$/u.test(id)) fail("INVALID_DEVICE"); return id; }
  active(row) { const status = this.status(row); if (status !== "active") fail(status === "revoked" ? "LICENSE_REVOKED" : "LICENSE_EXPIRED", 403); }
  lease(row, deviceId) {
    const now = this.now();
    const payload = { product: "StoreFlow", version: 2, id: row.id, owner: row.owner, plan: row.plan, seats: row.seats, features: row.features, maxVersion: row.maxVersion, issuedAt: new Date(now).toISOString(), expiresAt: row.expiresAt, leaseUntil: new Date(Math.min(now + this.offlineMs, row.expiresAt ? Date.parse(row.expiresAt) : Infinity)).toISOString(), deviceId, epoch: row.epoch };
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    return { code: `SF2.${body}.${sign(null, Buffer.from("SF2." + body), this.privateKey).toString("base64url")}`, serverTime: payload.issuedAt };
  }
  activate(input) {
    const key = text(input.key, 200), deviceId = this.device(input.deviceId);
    const state = clone(this.state), row = state.licenses.find(row => row.keyHash === hash(key));
    if (!row) fail("INVALID_LICENSE_KEY", 403);
    this.active(row);
    if (!row.devices.some(d => d.id === deviceId)) {
      if (row.devices.length >= row.seats) fail("DEVICE_LIMIT", 409);
      row.devices.push({ id: deviceId, activatedAt: new Date(this.now()).toISOString() });
      this.commit(state, "device.activate", row.id, { deviceId });
    }
    return this.lease(row, deviceId);
  }
  trial(input) {
    const deviceId = this.device(input.deviceId), clientStart = Date.parse(timestamp(input.startedAt));
    let row = this.state.licenses.find(row => row.plan === "trial" && row.trialDevice === deviceId);
    if (!row) {
      const now = this.now(), started = Math.min(clientStart, now);
      if (this.state.licenses.filter(license => license.plan === "trial").length >= this.maxTrialRecords) fail("TRIAL_CAPACITY", 503);
      const enrollments = (this.state.trialEnrollments ?? []).filter(at => at > now - 3600000);
      if (enrollments.length >= this.trialsPerHour) fail("TRIAL_RATE_LIMIT", 429);
      row = { id: randomUUID(), owner: "Пробный доступ", plan: "trial", seats: 1, features: ["all"], maxVersion: null, issuedAt: new Date(started).toISOString(), expiresAt: new Date(started + 3 * DAY).toISOString(), revoked: false, epoch: 0, keyHash: hash(randomBytes(32)), trialDevice: deviceId, devices: [{ id: deviceId, activatedAt: new Date(now).toISOString() }] };
      const state = clone(this.state); state.trialEnrollments = [...enrollments, now]; state.licenses.push(row); this.commit(state, "trial.start", row.id);
    }
    this.active(row); return this.lease(row, deviceId);
  }
  certificate(code) {
    try {
      const [prefix, body, signature, extra] = String(code).split(".");
      if (prefix !== "SF2" || !body || !signature || extra || !/^[A-Za-z0-9_-]+$/u.test(body + signature) || !verify(null, Buffer.from("SF2." + body), this.publicKey, Buffer.from(signature, "base64url"))) fail("INVALID_LEASE", 403);
      return JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    } catch { fail("INVALID_LEASE", 403); }
  }
  check(input, deactivate = false) {
    const payload = this.certificate(input.code), deviceId = this.device(input.deviceId);
    if (payload.deviceId !== deviceId) fail("DEVICE_MISMATCH", 403);
    const state = clone(this.state), row = state.licenses.find(row => row.id === payload.id);
    if (!row) fail("INVALID_LEASE", 403);
    this.active(row);
    if (payload.epoch !== row.epoch || !row.devices.some(d => d.id === deviceId)) fail("ACTIVATION_REVOKED", 403);
    if (deactivate) { row.devices = row.devices.filter(d => d.id !== deviceId); this.commit(state, "device.deactivate", row.id, { deviceId }); return { deactivated: true }; }
    return this.lease(row, deviceId);
  }
}
