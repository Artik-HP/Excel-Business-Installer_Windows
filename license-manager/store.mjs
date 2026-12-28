import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, scryptSync, sign, timingSafeEqual, verify } from "node:crypto";

export const plans = { trial: 3, monthly: 30, quarterly: 90, annual: 365, lifetime: null, custom: null };
const DAY = 86400000, MAX_BACKUP = 64 * 1024 * 1024;
const sha = value => createHash("sha256").update(value).digest("hex");
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const text = (value, max, label, empty = false) => {
  if (typeof value !== "string" || value.length > max || (!empty && !value.trim()) || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) throw Error(`Проверьте поле «${label}»`);
  return value.trim();
};
const integer = (value, min, max) => { if (!Number.isSafeInteger(value) || value < min || value > max) throw Error("Число вне допустимого диапазона"); return value; };
const iso = value => { if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw Error("Неверная дата"); return new Date(value).toISOString(); };
const keyFromPassword = (password, salt) => {
  if (typeof password !== "string" || password.length < 12 || password.length > 200) throw Error("Пароль: от 12 до 200 символов");
  return scryptSync(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
};
const csv = value => {
  let s = String(value ?? ""); if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
};

/** Independent administrative database. No StoreFlow runtime or live inventory DB imports. */
export class LicenseDesk {
  constructor(directory, cipher, now = Date.now) {
    this.directory = path.resolve(directory); this.cipher = cipher; this.now = now; this.failures = [];
    if (!cipher.available()) throw Error("Шифрование Windows недоступно. Закрытый ключ не создан");
    fs.mkdirSync(this.directory, { recursive: true });
    if (fs.lstatSync(this.directory).isSymbolicLink()) throw Error("Каталог администратора не должен быть ссылкой");
    this.db = new DatabaseSync(path.join(this.directory, "licenses.sqlite"));
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000");
    const version = this.db.prepare("PRAGMA user_version").get().user_version;
    if (version > 1) { this.db.close(); throw Error("База создана более новой версией License Manager"); }
    if (version === 0) this.db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE metadata(key TEXT PRIMARY KEY,value BLOB NOT NULL);
      CREATE TABLE licenses(id TEXT PRIMARY KEY,owner TEXT NOT NULL,plan TEXT NOT NULL,issuedAt TEXT NOT NULL,expiresAt TEXT,seats INTEGER NOT NULL,deviceId TEXT,comment TEXT NOT NULL,code BLOB NOT NULL,revoked INTEGER NOT NULL DEFAULT 0,replacedBy TEXT);
      CREATE INDEX licenses_owner ON licenses(owner);
      CREATE TABLE audit(id TEXT PRIMARY KEY,at TEXT NOT NULL,action TEXT NOT NULL,licenseId TEXT,detail TEXT NOT NULL);
      PRAGMA user_version=1; COMMIT;`);
    this.unlocked = !this.meta("password");
  }
  close() { this.db.close(); }
  meta(key) { return this.db.prepare("SELECT value FROM metadata WHERE key=?").get(key)?.value; }
  setMeta(key, value) { this.db.prepare("INSERT INTO metadata VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value); }
  transaction(fn) { this.db.exec("BEGIN IMMEDIATE"); try { const result = fn(); this.db.exec("COMMIT"); return result; } catch (error) { if (this.db.isTransaction) this.db.exec("ROLLBACK"); throw error; } }
  event(action, licenseId = null, detail = {}) { this.db.prepare("INSERT INTO audit VALUES(?,?,?,?,?)").run(randomUUID(), new Date(this.now()).toISOString(), action, licenseId, JSON.stringify(detail)); }
  require() { if (!this.unlocked) throw Error("Разблокируйте административную программу"); if (!this.meta("identity")) throw Error("Сначала создайте или восстановите центр выпуска"); }
  initialize() {
    if (this.meta("identity")) throw Error("Центр выпуска уже создан; действующий ключ не заменён");
    if (this.db.prepare("SELECT COUNT(*) n FROM audit").get().n || this.db.prepare("SELECT COUNT(*) n FROM licenses").get().n || this.meta("password")) throw Error("В существующей базе отсутствует ключ. Сохраните повреждённый профиль и восстановите защищённую копию в новом профиле");
    const key = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
    this.transaction(() => { this.setMeta("identity", this.cipher.encrypt(key)); this.event("issuer.create"); });
    this.unlocked = true; return this.state();
  }
  privateKey() { this.require(); return createPrivateKey({ key: Buffer.from(this.cipher.decrypt(Buffer.from(this.meta("identity"))), "base64"), type: "pkcs8", format: "der" }); }
  publicKey() { return createPublicKey(this.privateKey()).export({ type: "spki", format: "pem" }).toString(); }
  state() {
    const initialized = Boolean(this.meta("identity"));
    const base = { initialized, locked: !this.unlocked, passwordSet: Boolean(this.meta("password")), directory: this.directory, plans };
    if (!initialized || !this.unlocked) return base;
    const rows = this.db.prepare("SELECT owner,expiresAt,revoked,replacedBy FROM licenses").all();
    return { ...base, publicKey: this.publicKey(), fingerprint: sha(this.publicKey()), stats: { issued: rows.length, clients: new Set(rows.map(r => r.owner)).size, active: rows.filter(r => !r.revoked && !r.replacedBy && (!r.expiresAt || Date.parse(r.expiresAt) > this.now())).length } };
  }
  unlock(password) {
    this.failures = this.failures.filter(at => at > this.now() - 60000);
    if (this.failures.length >= 5) throw Error("Слишком много попыток. Повторите через минуту");
    const data = this.meta("password");
    if (data) { const saved = JSON.parse(Buffer.from(data).toString()); if (!timingSafeEqual(keyFromPassword(password, Buffer.from(saved.salt, "hex")), Buffer.from(saved.hash, "hex"))) { this.failures.push(this.now()); throw Error("Неверный пароль"); } }
    this.unlocked = true; this.failures = []; return this.state();
  }
  lock() { if (!this.meta("password")) throw Error("Сначала задайте пароль в настройках безопасности"); this.unlocked = false; return this.state(); }
  password(value) {
    this.require(); const salt = randomBytes(16), hash = keyFromPassword(value, salt);
    this.transaction(() => { this.setMeta("password", JSON.stringify({ salt: salt.toString("hex"), hash: hash.toString("hex") })); this.event("security.password.set"); });
    return this.state();
  }
  payload(row) { return { product: "StoreFlow", version: 1, id: row.id, owner: row.owner, issuedAt: row.issuedAt, expiresAt: row.expiresAt, plan: row.plan, seats: row.seats, ...(row.deviceId ? { deviceId: row.deviceId } : {}) }; }
  signed(row) { const body = Buffer.from(JSON.stringify(this.payload(row))).toString("base64url"); return "SF1." + body + "." + sign(null, Buffer.from(body), this.privateKey()).toString("base64url"); }
  input(input) {
    if (!input || typeof input !== "object" || !Object.hasOwn(plans, input.plan)) throw Error("Выберите тип лицензии");
    const now = this.now(), issuedAt = new Date(now).toISOString();
    const expiresAt = input.plan === "custom" ? iso(input.expiresAt) : plans[input.plan] === null ? null : new Date(now + plans[input.plan] * DAY).toISOString();
    if (expiresAt && Date.parse(expiresAt) <= this.now()) throw Error("Дата окончания должна быть в будущем");
    const deviceId = text(input.deviceId ?? "", 36, "Идентификатор установки", true);
    if (deviceId && !uuid.test(deviceId)) throw Error("Идентификатор установки должен быть скопирован из окна лицензии StoreFlow");
    return { id: randomUUID(), owner: text(input.owner, 200, "Клиент"), plan: input.plan, issuedAt, expiresAt, seats: integer(input.seats ?? 1, 1, 10000), deviceId: deviceId || null, comment: text(input.comment ?? "", 2000, "Комментарий", true), revoked: 0, replacedBy: null };
  }
  put(row, code) { this.db.prepare("INSERT INTO licenses VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(row.id, row.owner, row.plan, row.issuedAt, row.expiresAt, row.seats, row.deviceId, row.comment, this.cipher.encrypt(code), row.revoked, row.replacedBy); }
  issue(input) {
    this.require(); const count = integer(input.count ?? 1, 1, 500), rows = Array.from({ length: count }, () => this.input(input));
    this.transaction(() => { for (const row of rows) { this.put(row, this.signed(row)); this.event("license.issue", row.id, { plan: row.plan }); } });
    return rows.map(row => this.get(row.id));
  }
  get(id) {
    this.require(); if (!uuid.test(id)) throw Error("Неверный идентификатор лицензии");
    const row = this.db.prepare("SELECT * FROM licenses WHERE id=?").get(id); if (!row) throw Error("Лицензия не найдена");
    const code = this.cipher.decrypt(Buffer.from(row.code));
    return { ...row, code, status: row.replacedBy ? "replaced" : row.revoked ? "revoked" : row.expiresAt && Date.parse(row.expiresAt) <= this.now() ? "expired" : "active", activation: "unknown_offline" };
  }
  list(input = {}) {
    this.require(); const search = text(input.search ?? "", 12000, "Поиск", true).toLocaleLowerCase(), from = input.from ? Date.parse(iso(input.from)) : -Infinity, to = input.to ? Date.parse(iso(input.to)) : Infinity;
    return this.db.prepare("SELECT id FROM licenses ORDER BY issuedAt DESC,id").all().map(row => this.get(row.id)).filter(row => (!search || [row.owner, row.id, row.code, row.comment].some(v => v.toLocaleLowerCase().includes(search))) && (!input.status || input.status === "all" || row.status === input.status) && (!input.plan || input.plan === "all" || row.plan === input.plan) && Date.parse(row.issuedAt) >= from && Date.parse(row.issuedAt) <= to);
  }
  history() { this.require(); return this.db.prepare("SELECT * FROM audit ORDER BY at DESC,rowid DESC LIMIT 2000").all().map(row => ({ ...row, detail: JSON.parse(row.detail) })); }
  edit(id, input) {
    const row = this.get(id);
    if (row.replacedBy && ["renew", "enable"].includes(input.action)) throw Error("Лицензия заменена. Изменяйте новую запись");
    this.transaction(() => {
      if (input.action === "renew") {
        if (row.plan === "trial") throw Error("Пробную лицензию нельзя продлить. Выпустите платную лицензию");
        const expiresAt = input.expiresAt ? iso(input.expiresAt) : null;
        if (expiresAt && Date.parse(expiresAt) <= this.now()) throw Error("Дата окончания должна быть в будущем");
        row.expiresAt = expiresAt; row.issuedAt = new Date(this.now()).toISOString();
        if (!expiresAt) row.plan = "lifetime"; else if (row.plan === "lifetime") row.plan = "custom";
        this.db.prepare("UPDATE licenses SET expiresAt=?,issuedAt=?,plan=?,code=? WHERE id=?").run(expiresAt, row.issuedAt, row.plan, this.cipher.encrypt(this.signed(row)), id);
      } else if (input.action === "comment") this.db.prepare("UPDATE licenses SET comment=? WHERE id=?").run(text(input.comment, 2000, "Комментарий", true), id);
      else if (input.action === "revoke" || input.action === "enable") this.db.prepare("UPDATE licenses SET revoked=? WHERE id=?").run(input.action === "revoke" ? 1 : 0, id);
      else throw Error("Операция не поддерживается");
      this.event("license." + input.action, id);
    });
    return this.get(id);
  }
  replace(id) {
    const old = this.get(id); if (old.replacedBy) throw Error("Для лицензии уже выпущена замена");
    const row = this.input({ ...old, plan: old.expiresAt ? "custom" : "lifetime", expiresAt: old.expiresAt });
    this.transaction(() => { this.put(row, this.signed(row)); this.db.prepare("UPDATE licenses SET revoked=1,replacedBy=? WHERE id=?").run(row.id, id); this.event("license.replace", id, { replacement: row.id }); });
    return this.get(row.id);
  }
  exportCsv(input = {}) {
    const rows = this.list(input); this.event("licenses.export", null, { count: rows.length });
    return "\ufeff" + [["ID", "Клиент", "Тип", "Выпущена", "Окончание", "Мест (учёт)", "Установка", "Статус", "Комментарий", "Код"], ...rows.map(r => [r.id, r.owner, r.plan, r.issuedAt, r.expiresAt, r.seats, r.deviceId, r.status, r.comment, r.code])].map(row => row.map(csv).join(";")).join("\r\n");
  }
  backup(password) {
    this.require(); const licenses = this.list().map(row => { const copy = { ...row }; delete copy.status; delete copy.activation; return copy; });
    const audit = this.db.prepare("SELECT * FROM audit ORDER BY at,rowid").all().map(row => ({ ...row, detail: JSON.parse(row.detail) }));
    if (audit.length > 100000) throw Error("История превышает предел защищённой копии; исходная база сохранена");
    const data = Buffer.from(JSON.stringify({ format: "excel-business-license-state", version: 1, identity: this.privateKey().export({ type: "pkcs8", format: "der" }).toString("base64"), licenses, audit, password: this.meta("password") ? Buffer.from(this.meta("password")).toString() : null }));
    if (data.length > 32 * 1024 * 1024) throw Error("Резервная копия превышает 32 МиБ");
    const salt = randomBytes(16), iv = randomBytes(12), key = keyFromPassword(password, salt), cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from("ExcelBusinessLicenseBackup:1"));
    const encrypted = Buffer.concat([cipher.update(data), cipher.final()]); key.fill(0); data.fill(0);
    const result = Buffer.from(JSON.stringify({ format: "excel-business-license-backup", version: 1, salt: salt.toString("hex"), iv: iv.toString("hex"), tag: cipher.getAuthTag().toString("hex"), data: encrypted.toString("base64") }));
    this.event("backup.create"); return result;
  }
  decodeBackup(bytes, password) {
    if (bytes.length > MAX_BACKUP) throw Error("Слишком большой файл резервной копии");
    try {
      const wrapper = JSON.parse(bytes.toString());
      if (wrapper.format !== "excel-business-license-backup" || wrapper.version !== 1 || !/^[a-f0-9]{32}$/.test(wrapper.salt) || !/^[a-f0-9]{24}$/.test(wrapper.iv) || !/^[a-f0-9]{32}$/.test(wrapper.tag) || typeof wrapper.data !== "string") throw Error();
      const key = keyFromPassword(password, Buffer.from(wrapper.salt, "hex")), cipher = createDecipheriv("aes-256-gcm", key, Buffer.from(wrapper.iv, "hex"));
      cipher.setAAD(Buffer.from("ExcelBusinessLicenseBackup:1")); cipher.setAuthTag(Buffer.from(wrapper.tag, "hex"));
      const plain = Buffer.concat([cipher.update(Buffer.from(wrapper.data, "base64")), cipher.final()]); key.fill(0);
      if (plain.length > 32 * 1024 * 1024) { plain.fill(0); throw Error(); }
      const state = JSON.parse(plain.toString()); plain.fill(0);
      if (state.format !== "excel-business-license-state" || state.version !== 1 || typeof state.identity !== "string" || !Array.isArray(state.licenses) || state.licenses.length > 100000 || !Array.isArray(state.audit) || state.audit.length > 100000) throw Error();
      const privateKey = createPrivateKey({ key: Buffer.from(state.identity, "base64"), format: "der", type: "pkcs8" });
      if (privateKey.asymmetricKeyType !== "ed25519") throw Error();
      const publicKey = createPublicKey(privateKey), ids = new Set();
      for (const row of state.licenses) {
        if (!uuid.test(row.id) || ids.has(row.id) || !Object.hasOwn(plans, row.plan) || typeof row.code !== "string" || row.code.length > 12000) throw Error();
        ids.add(row.id); text(row.owner, 200, "Клиент"); text(row.comment, 2000, "Комментарий", true); integer(row.seats, 1, 10000); iso(row.issuedAt); if (row.expiresAt) iso(row.expiresAt);
        if (row.deviceId && !uuid.test(row.deviceId)) throw Error(); if (![0, 1].includes(row.revoked) || (row.replacedBy && !uuid.test(row.replacedBy))) throw Error();
        const [prefix, body, signature, extra] = row.code.split(".");
        if (prefix !== "SF1" || extra || !verify(null, Buffer.from(body), publicKey, Buffer.from(signature, "base64url"))) throw Error();
        if (JSON.stringify(JSON.parse(Buffer.from(body, "base64url").toString())) !== JSON.stringify(this.payload(row))) throw Error();
      }
      for (const row of state.audit) { if (!uuid.test(row.id)) throw Error(); iso(row.at); text(row.action, 100, "История"); if (row.licenseId && !uuid.test(row.licenseId)) throw Error(); if (!row.detail || typeof row.detail !== "object" || JSON.stringify(row.detail).length > 5000) throw Error(); }
      if (state.password !== null) { const p = JSON.parse(state.password); if (!/^[a-f0-9]{32}$/.test(p.salt) || !/^[a-f0-9]{64}$/.test(p.hash)) throw Error(); }
      return { state, fingerprint: sha(publicKey.export({ type: "spki", format: "pem" }).toString()) };
    } catch { throw Error("Копия повреждена или пароль неверен. Текущая база не изменена"); }
  }
  restore(bytes, password) {
    if (!this.meta("identity") && (this.db.prepare("SELECT COUNT(*) n FROM licenses").get().n || this.db.prepare("SELECT COUNT(*) n FROM audit").get().n)) throw Error("Сначала сохраните повреждённый профиль целиком. Восстановите копию после запуска с новым пустым профилем");
    if (this.meta("identity")) this.require();
    const { state } = this.decodeBackup(bytes, password);
    this.transaction(() => {
      this.db.exec("DELETE FROM licenses; DELETE FROM audit; DELETE FROM metadata");
      this.setMeta("identity", this.cipher.encrypt(state.identity)); if (state.password) this.setMeta("password", state.password);
      for (const row of state.licenses) this.put(row, row.code);
      for (const row of state.audit) this.db.prepare("INSERT INTO audit VALUES(?,?,?,?,?)").run(row.id, row.at, row.action, row.licenseId, JSON.stringify(row.detail));
      this.event("backup.restore");
    });
    this.unlocked = true; return this.state();
  }
}
