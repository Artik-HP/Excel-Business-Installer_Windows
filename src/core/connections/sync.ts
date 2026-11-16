import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { SyncProfile, SyncRunResult } from "../../shared/connections.js";
import type { Connections } from "./index.js";
import { assertConnectionFile } from "./paths.js";
const profile = z.object({
  id: z.string().uuid(),
  connection: z.string().uuid(),
  direction: z.enum(["download", "upload"]),
  resource: z.string().max(1000),
  range: z.string().max(300),
  file: z.string().max(2000),
  lastRun: z
    .object({ at: z.string(), ok: z.boolean(), message: z.string() })
    .nullable(),
});
type Stored = z.output<typeof profile>;
export class SyncProfiles {
  private active = new Set<string>();
  private file: string;
  constructor(
    private userData: string,
    private connections: Connections,
  ) {
    this.file = path.join(userData, "sync-profiles.json");
  }
  private read(): Stored[] {
    try {
      return z
        .array(profile)
        .max(100)
        .parse(JSON.parse(fs.readFileSync(this.file, "utf8")));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new Error(
        "Файл профилей синхронизации повреждён; исходный файл сохранён",
      );
    }
  }
  private write(rows: Stored[]) {
    const temp = this.file + "." + randomUUID() + ".tmp";
    try {
      fs.writeFileSync(temp, JSON.stringify(rows, null, 2), { mode: 0o600 });
      fs.renameSync(temp, this.file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
  list(): SyncProfile[] {
    return this.read().map((p) => ({
      id: p.id,
      connection: p.connection,
      name: this.connections.store.entry(p.connection).config.name,
      direction: p.direction,
      resource: p.resource,
      range: p.range,
      fileName: path.basename(p.file),
      lastRun: p.lastRun,
    }));
  }
  async save(
    input: {
      id: string;
      direction: "download" | "upload";
      resource: string;
      range: string;
    },
    file: string,
  ) {
    const config = this.connections.store.entry(input.id).config;
    if (
      input.direction === "upload" &&
      config.provider === "rest" &&
      !this.connections.providers.get(config.adapter ?? config.provider)
        .idempotentUpload
    )
      throw new Error(
        "Автоматический REST POST требует специализированного идемпотентного CRM/POS-адаптера; ручная загрузка доступна",
      );
    await assertConnectionFile(file, this.userData);
    const rows = this.read();
    if (rows.length >= 100)
      throw new Error("Максимум 100 профилей синхронизации");
    rows.push({
      id: randomUUID(),
      connection: input.id,
      direction: input.direction,
      resource: input.resource,
      range: input.range,
      file,
      lastRun: null,
    });
    this.write(rows);
    return this.list();
  }
  async run(id: string): Promise<SyncRunResult> {
    const p = this.read().find((v) => v.id === id);
    if (!p) throw new Error("Профиль синхронизации не найден");
    const key = path.resolve(p.file).toLowerCase();
    if (this.active.has(key))
      throw new Error("Синхронизация уже выполняется для этого файла");
    this.active.add(key);
    const record = (ok: boolean, message: string) => {
      const rows = this.read();
      const stored = rows.find((v) => v.id === id);
      if (stored) {
        stored.lastRun = { at: new Date().toISOString(), ok, message };
        this.write(rows);
      }
    };
    try {
      let result: SyncRunResult;
      try {
        await assertConnectionFile(p.file, this.userData);
        result = p.direction === "download"
          ? await this.connections.download(p.connection, p.resource, p.range, p.file)
          : await this.connections.upload(p.connection, p.resource, p.range, p.file);
      } catch (e) {
        try { record(false, e instanceof Error ? e.message : "Ошибка синхронизации"); }
        catch { /* History must not replace the primary transfer failure. */ }
        throw e;
      }
      try { record(true, "OK"); }
      catch {
        return { ...result, warning: "Синхронизация выполнена, но журнал не сохранён. Повторять передачу не требуется; проверьте файл профилей синхронизации." };
      }
      return result;
    } finally {
      this.active.delete(key);
    }
  }
}
