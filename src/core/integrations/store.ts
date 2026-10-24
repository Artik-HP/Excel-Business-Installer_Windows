import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { z } from "zod";
import {
  integrationIds,
  llmConfig,
  telegramConfig,
  webhookConfig,
  type IntegrationConfig,
  type IntegrationId,
  type IntegrationInfo,
} from "../../shared/integrations.js";

/**
 * Шифрование секретов. В программе это `safeStorage` Electron (DPAPI Windows: расшифровать может
 * только тот же пользователь на этом же компьютере); в тестах подставляется простая замена.
 */
export type Cipher = {
  available(): boolean;
  encrypt(text: string): Buffer;
  decrypt(data: Buffer): string;
};

const entrySchema = z.object({
  enabled: z.boolean().default(false),
  config: z.unknown(),
  /** Шифртекст секрета в base64; открытого вида на диске нет. */
  secret: z.string().max(4000).optional(),
  lastTest: z
    .object({ at: z.string(), ok: z.boolean(), message: z.string().max(500) })
    .nullable()
    .optional(),
});
const fileSchema = z.object({
  version: z.literal(1),
  items: z.record(z.string(), entrySchema),
});
type Entry = z.output<typeof entrySchema>;

const parsers = {
  telegram: telegramConfig,
  webhook: webhookConfig,
  llm: llmConfig,
} as const;
const empty = {
  telegram: { chatId: "" },
  webhook: { url: "" },
  llm: { baseUrl: "", model: "" },
} as const;
/** Настройки по умолчанию: пустые, интеграция выключена. */
export const defaultConfig = (id: IntegrationId): IntegrationConfig =>
  parsers[id].parse(empty[id]);

/**
 * Настройки внешних сервисов этого компьютера. Лежат в каталоге данных программы, а не в базе:
 * резервная копия базы не уносит с собой ни токены, ни адреса, а на другом компьютере
 * шифртекст всё равно не расшифруется.
 */
export class IntegrationStore {
  constructor(
    private file: string,
    private cipher: Cipher,
  ) {}

  get encryption(): boolean {
    return this.cipher.available();
  }

  private read(): Record<string, Entry> {
    let raw: string;
    try {
      raw = fs.readFileSync(this.file, "utf8");
    } catch (e) {
      // Файла нет — ещё ничего не настроено. Любой другой отказ чтения (файл держит антивирус или синхронизация,
      // нет прав) — ошибка: пустой набор здесь означал бы, что следующее сохранение молча сотрёт настройки
      // и токены остальных сервисов.
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw new Error(
        "Не удалось прочитать настройки интеграций: файл занят другой программой или нет доступа. Повторите действие",
      );
    }
    try {
      return fileSchema.parse(JSON.parse(raw)).items;
    } catch {
      // Повреждённый файл не затирается молча: он остаётся рядом под другим именем.
      try {
        fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}-${randomUUID()}`);
      } catch {
        // Пока исходный файл не сохранён, нельзя начинать запись с пустого набора.
        throw new Error(
          "Не удалось прочитать настройки интеграций: файл занят другой программой или нет доступа. Повторите действие",
        );
      }
      return {};
    }
  }
  private write(items: Record<string, Entry>) {
    const temp = `${this.file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify({ version: 1, items }, null, 2), {
        encoding: "utf8",
        mode: 0o600,
      });
      fs.renameSync(temp, this.file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  private decrypt(entry: Entry | undefined): string | null {
    if (!entry?.secret) return null;
    try {
      return this.cipher.decrypt(Buffer.from(entry.secret, "base64"));
    } catch {
      return null;
    }
  }
  private configOf(id: IntegrationId, entry: Entry | undefined) {
    const parsed = parsers[id].safeParse(entry?.config ?? {});
    return parsed.success ? parsed.data : defaultConfig(id);
  }

  get(id: IntegrationId): IntegrationInfo {
    const entry = this.read()[id];
    return {
      id,
      enabled: entry?.enabled ?? false,
      config: this.configOf(id, entry),
      secret: this.decrypt(entry) !== null,
      lastTest: entry?.lastTest ?? null,
    };
  }
  list(): IntegrationInfo[] {
    return integrationIds.map((id) => this.get(id));
  }

  save(id: IntegrationId, enabled: boolean, config: IntegrationConfig) {
    const items = this.read();
    items[id] = { ...items[id], enabled, config };
    this.write(items);
  }
  /** Секрет сразу шифруется; без шифрования Windows он не сохраняется вовсе (открытым — никогда). */
  setSecret(id: IntegrationId, value: string) {
    if (!this.cipher.available())
      throw new Error(
        "Шифрование Windows недоступно на этом компьютере: токен не сохранён",
      );
    const items = this.read();
    items[id] = {
      enabled: items[id]?.enabled ?? false,
      config: items[id]?.config ?? defaultConfig(id),
      lastTest: items[id]?.lastTest ?? null,
      secret: this.cipher.encrypt(value).toString("base64"),
    };
    this.write(items);
  }
  clearSecret(id: IntegrationId) {
    const items = this.read();
    if (!items[id]) return;
    delete items[id].secret;
    this.write(items);
  }
  /** Расшифрованный секрет — только для отправки в main; в окно не передаётся никогда. */
  secret(id: IntegrationId): string | null {
    return this.decrypt(this.read()[id]);
  }
  recordTest(id: IntegrationId, at: Date, ok: boolean, message: string) {
    const items = this.read();
    items[id] = {
      enabled: items[id]?.enabled ?? false,
      config: items[id]?.config ?? defaultConfig(id),
      secret: items[id]?.secret,
      lastTest: { at: at.toISOString(), ok, message: message.slice(0, 500) },
    };
    this.write(items);
  }
}
