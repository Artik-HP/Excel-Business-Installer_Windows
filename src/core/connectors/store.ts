import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { connectorConfigSchema, connectorIds, type ConnectorId, type ConnectorInfo, type ConnectorLog, type ConnectorConfig } from "../../shared/connectors.js";
import type { Cipher } from "../integrations/store.js";

const logSchema = z.object({ at: z.string(), operation: z.string(), ok: z.boolean(), message: z.string().max(500) }).strict();
const entrySchema = z.object({ enabled: z.boolean(), config: connectorConfigSchema, revision: z.string().uuid().optional(), secret: z.string().max(16000).optional(), lastCheck: logSchema.nullable(), log: z.array(logSchema).max(200) }).strict();
const storeSchema = z.object({ version: z.literal(1), entries: z.record(z.enum(connectorIds), entrySchema.optional()) }).strict();
type Entry = z.output<typeof entrySchema>;

/** Windows DPAPI ciphertext stays in the profile; secrets never cross the renderer boundary. */
export class ConnectorStore {
  constructor(private file: string, private cipher: Cipher) {}
  get encryption() { return this.cipher.available(); }
  private read(): Partial<Record<ConnectorId, Entry>> {
    try { return storeSchema.parse(JSON.parse(fs.readFileSync(this.file, "utf8"))).entries; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw new Error("Не удалось прочитать настройки коннекторов. Исходный файл сохранён; проверьте доступ и целостность");
    }
  }
  private write(entries: Partial<Record<ConnectorId, Entry>>) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify({ version: 1, entries }, null, 2), { mode: 0o600, flag: "wx" });
      for (let attempt = 0; ; attempt++) {
        try { fs.renameSync(temp, this.file); break; }
        catch (error) {
          if (attempt === 4 || !["EPERM", "EACCES", "EBUSY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * 2 ** attempt);
        }
      }
    } finally { fs.rmSync(temp, { force: true }); }
  }
  private entry(id: ConnectorId): Entry { return this.read()[id] ?? { enabled: false, config: connectorConfigSchema.parse({}), lastCheck: null, log: [] }; }
  secret(id: ConnectorId): string | null {
    const encrypted = this.entry(id).secret;
    if (!encrypted) return null;
    try { return this.cipher.decrypt(Buffer.from(encrypted, "base64")); } catch { return null; }
  }
  get(id: ConnectorId): ConnectorInfo {
    const entry = this.entry(id), secret = this.secret(id) !== null;
    const configured = id === "docker" || ((id === "github" || secret) && (!["onec", "neon"].includes(id) || Boolean(entry.config.baseUrl)));
    return { id, enabled: entry.enabled, config: entry.config, secret,
      status: !entry.enabled ? "disabled" : !configured ? "unconfigured" : !entry.lastCheck ? "pending" : entry.lastCheck.ok ? "connected" : "error",
      lastCheck: entry.lastCheck, log: entry.log.slice(-30).reverse() };
  }
  list() { return { encryption: this.encryption, items: connectorIds.map(id => this.get(id)) }; }
  revision(id: ConnectorId) { return this.entry(id).revision; }
  save(id: ConnectorId, enabled: boolean, config: ConnectorConfig) {
    const entries = this.read(), old = this.entry(id);
    entries[id] = { ...old, enabled, config: connectorConfigSchema.parse(config), revision: randomUUID(), lastCheck: null };
    this.write(entries);
  }
  setSecret(id: ConnectorId, value: string) {
    if (!this.encryption) throw new Error("Шифрование Windows недоступно. Токен не сохранён");
    const entries = this.read();
    entries[id] = { ...this.entry(id), secret: this.cipher.encrypt(value).toString("base64"), revision: randomUUID(), lastCheck: null };
    this.write(entries);
  }
  disconnect(id: ConnectorId) {
    const entries = this.read(), entry = this.entry(id);
    delete entry.secret;
    entries[id] = { ...entry, enabled: false, revision: randomUUID(), lastCheck: null };
    this.write(entries);
  }
  record(id: ConnectorId, event: ConnectorLog) {
    const entries = this.read(), entry = this.entry(id);
    entries[id] = { ...entry, log: [...entry.log, event].slice(-200), ...(event.operation === "test" || !event.ok ? { lastCheck: event } : {}) };
    this.write(entries);
  }
}
