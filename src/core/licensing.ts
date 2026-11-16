import fs from "node:fs";
import path from "node:path";
import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { allowedWithoutLicense, TRIAL_MS, type LicenseStatus } from "../shared/licensing.js";
import { brand } from "../shared/brand.js";
import { capabilityOf } from "../shared/permissions.js";
import type { Action } from "../shared/contracts.js";

type Payload = { product: "StoreFlow"; version: 1 | 2; id: string; owner: string; issuedAt: string; expiresAt?: string | null; plan?: string; seats?: number; features?: string[]; leaseUntil?: string; deviceId?: string; maxVersion?: string | null };
type RecordData = { version: 1; started: number; lastSeen: number; code?: string; deviceId?: string; denied?: boolean; activatedAt?: number };
type Options = { files: string[]; publicKey: string; serverUrl?: string; fetch?: typeof fetch; clock?: () => number; monotonic?: () => number; minimumTime?: () => number; start?: boolean; readOnly?: boolean; verification?: boolean };
const digest = (data: string) => createHash("sha256").update(data).digest("hex");
const issue = "Состояние доступа требует проверки. Проверьте дату Windows и доступ к папке лицензии; введите действительный код. Просмотр, копии и выгрузка данных доступны.";
const expired = "Пробный период завершён. Активируйте StoreFlow действительным кодом. Просмотр, справка, резервные копии и выгрузка ваших данных доступны.";

export function validateLicense(code: string, publicKey: string, now: number, deviceId?: string): Payload {
  if (!publicKey) throw new Error("Производственный открытый ключ активации не настроен в этой сборке. Владельцу нужно добавить ключ и пересобрать приложение.");
  try {
    const [prefix, body, signature, extra] = code.trim().split(".");
    if (!["SF1", "SF2"].includes(prefix) || !body || !signature || extra || !/^[A-Za-z0-9_-]+$/.test(body + signature)) throw new Error();
    const key = createPublicKey(publicKey);
    if (key.asymmetricKeyType !== "ed25519" || !verify(null, Buffer.from(prefix === "SF2" ? "SF2." + body : body), key, Buffer.from(signature, "base64url"))) throw new Error();
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Payload;
    if (payload.product !== "StoreFlow" || payload.version !== (prefix === "SF2" ? 2 : 1) || typeof payload.id !== "string" || !payload.id || typeof payload.owner !== "string" || !payload.owner || payload.owner.length > 200 || !Number.isFinite(Date.parse(payload.issuedAt)) || Date.parse(payload.issuedAt) > now + 300000 || (payload.expiresAt != null && (!Number.isFinite(Date.parse(payload.expiresAt)) || Date.parse(payload.expiresAt) <= now))) throw new Error();
    if (payload.version === 2 && (payload.deviceId !== deviceId || !deviceId || typeof payload.leaseUntil !== "string" || !Number.isFinite(Date.parse(payload.leaseUntil)) || Date.parse(payload.leaseUntil) <= now || Date.parse(payload.leaseUntil) - Date.parse(payload.issuedAt) > 30 * 86400000 || !Number.isSafeInteger(payload.seats) || payload.seats! < 1 || !Array.isArray(payload.features) || payload.features.some(f => typeof f !== "string"))) throw new Error();
    if (payload.version === 1 && payload.deviceId !== undefined && (!/^[a-f0-9-]{36}$/i.test(payload.deviceId) || payload.deviceId !== deviceId)) throw new Error();
    if (payload.seats !== undefined && (!Number.isSafeInteger(payload.seats) || payload.seats < 1 || payload.seats > 10000)) throw new Error();
    if (payload.plan === "trial" && !payload.expiresAt) throw new Error();
    if (payload.maxVersion != null) {
      if (!/^\d+\.\d+\.\d+$/.test(payload.maxVersion)) throw new Error();
      const max = payload.maxVersion.split(".").map(Number), current = brand.version.split(".").map(Number);
      const differing = current.findIndex((part, i) => part !== max[i]);
      if (differing >= 0 && current[differing] > max[differing]) throw new Error();
    }
    return payload;
  } catch { throw new Error("Код активации неверен, повреждён, просрочен или выпущен для другой программы. Скопируйте код целиком и обратитесь к владельцу лицензии."); }
}

/** One writer in worker. Independent mirrored anchors survive DB restore, demo and normal reinstall.
 * Checksums detect corruption, not a hostile administrator. No private signing key is shipped. */
export class Licensing {
  private clock: () => number;
  private data: RecordData | null = null;
  private problem = false;
  private lastFlush = 0;
  private monotonic: () => number;
  private initialWall: number;
  private initialTick: number;
  constructor(private options: Options) {
    this.clock = options.clock ?? Date.now;
    this.monotonic = options.monotonic ?? (() => performance.now());
    this.initialWall = this.clock(); this.initialTick = this.monotonic();
    const records: RecordData[] = [];
    for (const file of options.files) {
      if (!fs.existsSync(file)) continue;
      try {
        const record = JSON.parse(fs.readFileSync(file, "utf8"));
        const data = record.data as RecordData;
        if (record.checksum !== digest(JSON.stringify(data)) || data.version !== 1 || !Number.isSafeInteger(data.started) || !Number.isSafeInteger(data.lastSeen) || data.started <= 0 || data.lastSeen < data.started || (data.code !== undefined && typeof data.code !== "string") || (data.deviceId !== undefined && !/^[a-f0-9-]{36}$/.test(data.deviceId)) || (data.denied !== undefined && typeof data.denied !== "boolean")) throw new Error();
        if (data.activatedAt !== undefined && (!Number.isSafeInteger(data.activatedAt) || data.activatedAt <= 0)) throw new Error();
        records.push(data);
      } catch { this.problem = true; }
    }
    if (records.length) {
      this.data = { ...records[0], started: Math.min(...records.map(r => r.started)), lastSeen: Math.max(...records.map(r => r.lastSeen)) };
      const signed = records.find(r => r.code);
      if (signed) this.data.code = signed.code;
      if (records.some(r => r.code && r.code !== this.data?.code)) this.problem = true;
      if (records.some(r => r.deviceId && this.data?.deviceId && r.deviceId !== this.data.deviceId)) this.problem = true;
      this.data.deviceId ??= records.find(r => r.deviceId)?.deviceId;
      this.data.denied = records.some(r => r.denied);
    } else if (!this.problem && options.start) {
      const now = this.clock();
      this.data = { version: 1, started: now, lastSeen: now, deviceId: randomUUID() };
      this.flush();
    }
  }
  start() {
    if (!this.data && !this.problem) {
      const now = this.clock(); this.data = { version: 1, started: now, lastSeen: now, deviceId: randomUUID() }; this.flush();
    }
    if (this.data && !this.data.deviceId) { this.data.deviceId = randomUUID(); this.flush(); }
    return this.status();
  }
  private flush() {
    if (this.options.readOnly) return;
    if (!this.data) return;
    const contents = JSON.stringify({ data: this.data, checksum: digest(JSON.stringify(this.data)) });
    let failed = false;
    for (const file of this.options.files) {
      const temp = file + "." + randomUUID() + ".tmp";
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const fd = fs.openSync(temp, "wx", 0o600);
        try { fs.writeFileSync(fd, contents); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        // Same bounded Windows sharing-violation policy as LocalRegistry; never delete the old anchor.
        for (let attempt = 0; ; attempt++) {
          try { fs.renameSync(temp, file); break; }
          catch (error) {
            const code = (error as NodeJS.ErrnoException).code ?? "";
            if (attempt === 4 || !["EPERM", "EACCES", "EBUSY"].includes(code)) throw error;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * 2 ** attempt);
          }
        }
      } catch { failed = true; }
      finally { try { fs.rmSync(temp, { force: true }); } catch { /* Preserve the original write outcome; only our temp may remain. */ } }
    }
    this.problem = failed;
    this.lastFlush = this.clock();
  }
  status(): LicenseStatus {
    const raw = this.clock(), now = Math.max(raw, this.initialWall + Math.max(0, this.monotonic() - this.initialTick), this.options.minimumTime?.() ?? 0), data = this.data;
    const base = { deviceId: data?.deviceId ?? null, startedAt: data ? new Date(data.started).toISOString() : null, endsAt: data ? new Date(data.started + TRIAL_MS).toISOString() : null, remainingMs: data ? Math.max(0, data.started + TRIAL_MS - Math.max(now, data.lastSeen)) : 0, owner: null, keyConfigured: Boolean(this.options.publicKey), verification: this.options.verification === true, serverConfigured: Boolean(this.options.serverUrl) };
    if (data?.denied) return { ...base, status: "review", writable: false, message: data.code?.startsWith("SF1.") ? "Лицензия деактивирована на этой установке. Введите действительный код для возобновления работы. Просмотр и выгрузка доступны." : "Сервер отклонил лицензию или активация перенесена. Введите действительный ключ или обратитесь к владельцу. Просмотр и выгрузка данных доступны." };
    if (data?.code) {
      try {
        const payload = validateLicense(data.code, this.options.publicKey, Math.max(now, data.lastSeen), data.deviceId);
        if (raw < data.lastSeen - 300000) throw new Error();
        data.lastSeen = Math.floor(Math.max(now, data.lastSeen));
        if (now - this.lastFlush >= 30000) this.flush();
        if (this.problem) throw new Error();
        return { ...base, status: payload.plan === "trial" ? "trial" : "activated", remainingMs: payload.expiresAt ? Math.max(0, Date.parse(payload.expiresAt) - Math.max(now, data.lastSeen)) : 0, writable: true, owner: payload.owner, endsAt: payload.expiresAt ?? null, plan: payload.plan ?? "lifetime", seats: payload.seats, features: payload.features, licenseId: payload.id, activatedAt: new Date(data.activatedAt ?? Date.parse(payload.issuedAt)).toISOString(), leaseUntil: payload.leaseUntil, maxVersion: payload.maxVersion, message: payload.leaseUntil ? "Лицензия активна; офлайн-доступ ограничен подписанным сроком" : "StoreFlow активирован" };
      } catch {
        try {
          const issued = Date.parse(JSON.parse(Buffer.from(data.code.split(".")[1], "base64url").toString()).issuedAt);
          const payload = validateLicense(data.code, this.options.publicKey, issued, data.deviceId);
          const deadline = Math.min(payload.expiresAt ? Date.parse(payload.expiresAt) : Infinity, payload.leaseUntil ? Date.parse(payload.leaseUntil) : Infinity);
          if (raw >= data.lastSeen - 300000 && now >= deadline) {
            data.lastSeen = Math.floor(Math.max(now, data.lastSeen));
            if (now - this.lastFlush >= 30000) this.flush();
            if (!this.problem) return { ...base, status: "expired", writable: false, remainingMs: 0, owner: payload.owner, plan: payload.plan, seats: payload.seats, features: payload.features, licenseId: payload.id, activatedAt: new Date(data.activatedAt ?? Date.parse(payload.issuedAt)).toISOString(), leaseUntil: payload.leaseUntil, maxVersion: payload.maxVersion, endsAt: payload.expiresAt ?? payload.leaseUntil ?? null, message: "Срок лицензии или подписанного офлайн-периода завершён. Введите продлённый код. Просмотр и выгрузка данных доступны." };
          }
        } catch { /* An invalid signature or damaged certificate remains a review condition. */ }
        this.problem = true;
      }
    }
    if (data && raw < data.lastSeen - 300000) this.problem = true;
    if (this.problem) return { ...base, status: "review", writable: false, message: issue };
    if (!data) return { ...base, status: "firstRun", writable: false, message: "Пробный период начнётся при первом пользовательском запуске StoreFlow." };
    data.lastSeen = Math.floor(Math.max(now, data.lastSeen));
    if (now - this.lastFlush >= 30000) this.flush();
    if (this.problem) return { ...base, status: "review", writable: false, message: issue };
    const active = Math.max(now, data.lastSeen) < data.started + TRIAL_MS;
    return { ...base, status: active ? "trial" : "expired", writable: active, message: active ? "Пробный доступ: 72 часа с первого запуска" : expired };
  }
  assert(action: string, input?: unknown) {
    if (allowedWithoutLicense(action, input)) return;
    const state = this.status();
    if (!state.writable) throw new Error(state.message);
    // This is a trusted transport guard, not an IPC action. The originating action
    // already enforces its entitlement; the transport must still stop at expiry.
    if (action === "externalRequest") return;
    if (state.features && !state.features.includes("all")) {
      const capability = action === "assistantRemember" ? "assistant" : capabilityOf(action as Action, input);
      if (!capability || !state.features.includes(capability)) throw new Error("Эта функция не включена в тариф лицензии. Просмотр и выгрузка имеющихся данных доступны.");
    }
  }
  activate(code: string) {
    const previous = this.data;
    const raw = this.clock(), rollback = previous && raw < previous.lastSeen - 300000;
    const payload = validateLicense(code, this.options.publicKey, rollback ? raw : Math.max(raw, previous?.lastSeen ?? 0), previous?.deviceId);
    const issued = Date.parse(payload.issuedAt);
    if (rollback) {
      let previousIssue = 0;
      if (previous.code) { try { previousIssue = Date.parse(JSON.parse(Buffer.from(previous.code.split(".")[1], "base64url").toString()).issuedAt); } catch { previousIssue = Infinity; } }
      // Only a newly issued, signed certificate may repair a future local clock.
      // Re-entering the same/older certificate cannot roll back observed time.
      if (issued <= previousIssue || issued < raw - 300000) throw new Error(issue);
      this.initialWall = issued; this.initialTick = this.monotonic();
    }
    const now = rollback ? Math.max(raw, issued) : Math.max(raw, previous?.lastSeen ?? 0);
    this.data = { version: 1, started: Math.min(previous?.started ?? now, now), lastSeen: now, deviceId: previous?.deviceId ?? randomUUID(), code: code.trim(), activatedAt: Math.floor(now) };
    this.flush();
    if (this.problem) {
      this.data = previous;
      throw new Error("Не удалось сохранить активацию. Проверьте доступ к папке лицензии. Действующая лицензия не заменена в памяти; повторите активацию.");
    }
    return this.status();
  }
  private async request(route: string, input: Record<string, string>) {
    if (!this.options.serverUrl || !this.options.publicKey) throw new Error("Сервер лицензирования и открытый ключ не настроены в этой сборке. Обратитесь к владельцу приложения.");
    const url = new URL(this.options.serverUrl);
    if (url.username || url.password || url.search || url.hash || (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) throw new Error("Сервер лицензирования требует HTTPS или локальный loopback-адрес.");
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 10000);
    try {
      if (!this.options.fetch) throw new Error("Транспорт сервера лицензирования не настроен: перезапустите приложение.");
      const response = await this.options.fetch(this.options.serverUrl.replace(/\/$/, "") + "/v1/" + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), redirect: "manual", signal: controller.signal });
      if ([403, 409].includes(response.status)) {
        if (route !== "activate" && this.data) { this.data.denied = true; this.flush(); }
        throw new Error(response.status === 409 ? "Достигнут лимит устройств. Освободите рабочее место в License Manager." : "Лицензия истекла, отозвана или ключ недействителен. Обратитесь к владельцу.");
      }
      if (!response.ok) throw new Error("Сервер лицензирования временно недоступен. Действующий подписанный офлайн-доступ сохраняется до своего срока.");
      const reader = response.body?.getReader(); let raw = "";
      if (!reader) throw new Error("Сервер лицензирования вернул пустой ответ.");
      const decoder = new TextDecoder();
      for (;;) { const chunk = await reader.read(); if (chunk.done) break; raw += decoder.decode(chunk.value, { stream: true }); if (raw.length > 20000) { await reader.cancel(); throw new Error("Ответ сервера лицензирования слишком велик."); } }
      return JSON.parse(raw) as { code?: string; serverTime?: string; deactivated?: boolean };
    } catch (error) {
      if (error instanceof Error && /лиценз|устройств|License Manager/iu.test(error.message)) throw error;
      throw new Error("Не удалось проверить лицензию: проверьте соединение и повторите. Подписанный офлайн-доступ действует до своего срока.");
    } finally { clearTimeout(timer); }
  }
  async activateOnline(key: string) {
    if (!/^SFK-[A-Za-z0-9_-]{43}$/.test(key)) throw new Error("Неверный формат серверного ключа лицензии.");
    this.start();
    this.data ??= { version: 1, started: this.clock(), lastSeen: this.clock(), deviceId: randomUUID() };
    this.data.deviceId ??= randomUUID();
    return this.acceptLease(await this.request("activate", { key, deviceId: this.data.deviceId }));
  }
  private acceptLease(result: { code?: string; serverTime?: string }) {
    if (!this.data || typeof result.code !== "string" || result.code.length > 12000) throw new Error("Неверный ответ сервера лицензирования.");
    // Only the signed issuedAt establishes trusted time; unsigned response metadata is ignored.
    const body = result.code.split(".")[1];
    let issued: number;
    try { issued = Date.parse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")).issuedAt); } catch { throw new Error("Неверный ответ сервера лицензирования."); }
    const payload = validateLicense(result.code, this.options.publicKey, issued, this.data.deviceId);
    if (payload.version !== 2 || !Number.isFinite(issued)) throw new Error("Требуется подписанный серверный сертификат.");
    const previous = this.data;
    // Repair a future local start as well as lastSeen. Never move an earlier
    // trial start forward; a signed trial may shorten it further, not reset it.
    const started = Math.min(previous.started, issued, payload.plan === "trial" && payload.expiresAt ? Date.parse(payload.expiresAt) - TRIAL_MS : Infinity);
    this.data = { ...previous, started, activatedAt: previous.activatedAt ?? issued, lastSeen: issued, code: result.code, denied: false };
    this.initialWall = issued; this.initialTick = this.monotonic();
    // A signed online response can repair a local clock review. Clock rollback below signed time
    // still leaves access in review until Windows time is corrected.
    this.problem = false; this.flush();
    if (this.problem) { this.data = previous; throw new Error("Не удалось сохранить лицензию. Проверьте права папки лицензии."); }
    return this.status();
  }
  async refresh() {
    if (!this.options.serverUrl || this.data?.code?.startsWith("SF1.")) return this.start();
    if (!this.data?.code) {
      this.start(); if (!this.data) throw new Error(issue);
      this.data.deviceId ??= randomUUID();
      return this.acceptLease(await this.request("trial", { deviceId: this.data.deviceId, startedAt: new Date(this.data.started).toISOString() }));
    }
    if (!this.data.code.startsWith("SF2.") || !this.data.deviceId) throw new Error("Автономный код SF1 проверяется локально по цифровой подписи; серверный период ему не требуется.");
    return this.acceptLease(await this.request("check", { code: this.data.code, deviceId: this.data.deviceId }));
  }
  async deactivateOnline() {
    if (this.data?.code?.startsWith("SF1.")) {
      this.data.denied = true; this.flush();
      if (this.problem) throw new Error("Не удалось сохранить деактивацию. Проверьте доступ к папке лицензии.");
      return this.status();
    }
    if (!this.data?.code?.startsWith("SF2.") || !this.data.deviceId) throw new Error("Перенос доступен для серверной лицензии.");
    const result = await this.request("deactivate", { code: this.data.code, deviceId: this.data.deviceId });
    if (!result.deactivated) throw new Error("Сервер не подтвердил освобождение рабочего места.");
    this.data.denied = true; this.flush(); return this.status();
  }
}
