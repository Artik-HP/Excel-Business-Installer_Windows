import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  connectionConfig,
  type ConnectionConfig,
  type ConnectionInfo,
} from "../../shared/connections.js";
import type { Cipher } from "../integrations/store.js";
const tokensSchema = z.object({
  access: z.string().min(1).max(16000),
  refresh: z.string().max(16000).optional(),
  expires: z.number().finite(),
});
export type Tokens = z.output<typeof tokensSchema>;
const secretSchema = z.object({
  uploads: z.record(z.string(), z.object({ url:z.string().max(8000), expires:z.number().finite() })).optional(),
  clientSecret: z.string().max(16000).optional(),
  apiToken: z.string().max(16000).optional(),
  tokens: tokensSchema.optional(),
});
type Secret = z.output<typeof secretSchema>;
const entrySchema = z.object({
  delta: z.record(z.string(),z.string().max(8000)).optional(),
  config: connectionConfig.safeExtend({ id: z.string().uuid() }),
  sealed: z.string().max(100000).optional(),
  lastError: z.string().max(500).nullable().default(null),
});
const fileSchema = z.object({
  version: z.literal(1),
  items: z.record(z.string().uuid(), entrySchema),
});
type Entry = z.output<typeof entrySchema>;
export class ConnectionStore {
  constructor(
    private file: string,
    private cipher: Cipher,
  ) {}
  get encryption() {
    return this.cipher.available();
  }
  private read(): Record<string, Entry> {
    try {
      return fileSchema.parse(JSON.parse(fs.readFileSync(this.file, "utf8")))
        .items;
    } catch (e) {
      if (fs.existsSync(this.file))
        throw new Error(
          "Файл подключений повреждён; сохранение остановлено, исходный файл сохранён",
        );
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      return {};
    }
  }
  private write(items: Record<string, Entry>) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = this.file + "." + randomUUID() + ".tmp";
    try {
      fs.writeFileSync(temp, JSON.stringify({ version: 1, items }, null, 2), {
        mode: 0o600,
      });
      fs.renameSync(temp, this.file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
  entry(id: string): Entry {
    const e = this.read()[id];
    if (!e) throw new Error("Подключение не найдено");
    return e;
  }
  secret(id: string): Secret {
    const entry = this.entry(id);
    if (!entry.sealed) return {};
    try {
      return secretSchema.parse(
        JSON.parse(this.cipher.decrypt(Buffer.from(entry.sealed, "base64"))),
      );
    } catch {
      throw new Error(
        "Windows не смогла расшифровать подключение. Выполните вход заново в этой учётной записи.",
      );
    }
  }
  private info(id: string, e: Entry): ConnectionInfo {
    let secret: Secret = {};
    try {
      secret = this.secret(id);
    } catch {
      /* only a boolean is exposed */
    }
    return {
      ...e.config,
      id,
      connected: !!secret.tokens || !!secret.apiToken,
      hasSecret: !!secret.clientSecret || !!secret.apiToken,
      lastError: e.lastError,
    };
  }
  list() {
    const items = this.read();
    return {
      encryption: this.encryption,
      items: Object.entries(items).map(([id, e]) => this.info(id, e)),
    };
  }
  save(input: ConnectionConfig): ConnectionInfo {
    const items = this.read();
    const id = input.id ?? randomUUID();
    const old = items[id];
    const config = { ...input, id };
    const same =
      old &&
      old.config.provider === config.provider &&
      old.config.adapter === config.adapter &&
      old.config.clientId === config.clientId &&
      old.config.tenant === config.tenant &&
      old.config.baseUrl === config.baseUrl;
    items[id] = {
      config,
      sealed: same ? old.sealed : undefined,
      lastError: null,
      delta: same ? old.delta : undefined,
    };
    this.write(items);
    return this.info(id, items[id]);
  }
  setSecret(id: string, patch: Partial<Secret>) {
    if (!this.encryption)
      throw new Error("Шифрование Windows недоступно: секреты не сохраняются");
    const items = this.read();
    const entry = items[id];
    if (!entry) throw new Error("Подключение не найдено");
    const secret = secretSchema.parse({ ...this.secret(id), ...patch });
    entry.sealed = this.cipher
      .encrypt(JSON.stringify(secret))
      .toString("base64");
    entry.lastError = null;
    this.write(items);
  }
  disconnect(id: string) {
    const items = this.read();
    if (!items[id]) throw new Error("Подключение не найдено");
    delete items[id].sealed;
    delete items[id].delta;
    items[id].lastError = null;
    this.write(items);
  }
  error(id: string, message: string | null) {
    const items = this.read();
    if (items[id]) {
      items[id].lastError = message?.slice(0, 500) ?? null;
      this.write(items);
    }
  }
  setDelta(id: string, resource: string, cursor: string) {
    const items=this.read(),entry=items[id]; if(!entry)throw new Error("Подключение не найдено");
    const keys=Object.keys(entry.delta ?? {});
    if(keys.length>=20&&!keys.includes(resource))delete entry.delta![keys[0]];
    (entry.delta ??= {})[resource]=cursor;this.write(items);
  }
  clearExchangeState(id: string) {
    const items=this.read();if(!items[id])return;
    delete items[id].delta;this.write(items);this.setSecret(id,{uploads:{}});
  }
}
