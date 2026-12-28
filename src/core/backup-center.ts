import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import JSZip from "jszip";
import yauzl from "yauzl";
import { z } from "zod";
import { Database } from "./database.js";
import type { Service } from "./service.js";
import { backupPolicy, type BackupPolicy, type BackupComponent, type BackupEntry, type BackupList, type BackupPreview, type BackupRestoreResult } from "../shared/backups.js";
import { removeTemp, replaceFileSync, writeFileAtomicSync } from "./atomic-file.js";

const MiB = 1024 * 1024;
const MAX_ARCHIVE = 256 * MiB;
const MAX_EXPANDED = 384 * MiB;
const MAX_FILE = 64 * MiB;
const MAX_ENTRIES = 40;
const RESERVE = 16 * MiB;
const PREVIEW_MS = 5 * 60 * 1000;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:sfbackup|sqlite)$/;
const OWN_AUTO = /^checkpoint-auto-(?:real|demo)-\d{13}-[a-f0-9-]+\.sfbackup$/;
// Only values with an established, nonsecret meaning can leave the profile as preferences.
const preferenceSchema = z.object({
  language: z.enum(["ru", "uk", "en"]).optional(),
  theme: z.enum(["light", "dark"]).optional(),
  currency: z.enum(["UAH", "RUB", "EUR", "USD"]).optional(),
  csvEncoding: z.enum(["utf-8-bom", "utf-8", "windows-1251"]).optional(),
  csvDelimiter: z.enum([";", ",", "\t", "|"]).optional(),
  csvDecimal: z.enum(["auto", "dot", "comma"]).optional(),
}).strict();
const templateSchema = z.array(z.object({ name: z.string().max(300), mapping: z.string().max(100000) }).strict()).max(10000);
const metaSchema = z.object({
  format: z.literal("storeflow-backup"), version: z.literal(1),
  created: z.string().datetime(), kind: z.enum(["real", "demo"]), schema: z.number().int().positive(),
  files: z.array(z.object({ entry: z.string().regex(/^files\/[0-9]{3}\.bin$/), name: z.string().max(200) }).strict()).max(30),
  integrationMetadata: z.array(z.object({ id: z.string().max(100), configured: z.boolean() }).strict()).max(100),
  entries: z.array(z.object({ name: z.string().max(200), bytes: z.number().int().nonnegative().max(MAX_EXPANDED), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict()).max(MAX_ENTRIES),
}).strict();
type Manifest = z.output<typeof metaSchema>;
type ReadBackup = { manifest: Manifest; bytes: Buffer; hash: string; entries: Map<string, Buffer>; database: string; temporary: string };
type Ticket = { id: string; hash: string; expires: number; kind: "real" | "demo" };
export type BackupCenterOptions = {
  now?: () => number;
  /** Deterministic fault injection for synthetic tests; production always checks statfs. */
  checkSpace?: (directory: string, required: number) => void;
};
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const fileName = (value: string) => path.basename(value).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 180) || "recovered.xlsx";

/** Verified local checkpoints. Token, profile, archive hash and current mode bind every restore preview. */
export class BackupCenter {
  private tickets = new Map<string, Ticket>();
  private inFlight = false;
  private lastError: string | null = null;
  constructor(private svc: Service, private options: BackupCenterOptions = {}) {}
  private now() { return this.options.now?.() ?? Date.now(); }
  private get directory() { return path.join(this.svc.directory, "backups"); }
  private get policyFile() { return path.join(this.svc.directory, "backup-policy.json"); }
  private get kind(): "real" | "demo" { return this.svc.demo ? "demo" : "real"; }
  private directoryReady() {
    fs.mkdirSync(this.directory, { recursive: true });
    if (fs.lstatSync(this.directory).isSymbolicLink()) throw new Error("Каталог резервных копий не должен быть ссылкой");
  }
  private space(required: number) {
    this.directoryReady();
    if (this.options.checkSpace) return this.options.checkSpace(this.directory, required);
    const info = fs.statfsSync(this.directory);
    if (info.bavail * info.bsize < required + RESERVE) throw new Error("Недостаточно свободного места для проверенной копии и безопасного восстановления");
  }
  private archive(id: string) {
    if (!NAME.test(id) || path.basename(id) !== id) throw new Error("Неверный идентификатор резервной копии");
    this.directoryReady();
    const target = path.join(this.directory, id);
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Резервная копия должна быть обычным файлом");
    if (stat.size > MAX_ARCHIVE) throw new Error("Резервная копия превышает безопасный предел 256 МиБ");
    return target;
  }
  policy(input?: BackupPolicy): BackupPolicy {
    if (input) {
      const checked = backupPolicy.parse(input);
      const previous = this.policyState();
      writeFileAtomicSync(this.policyFile, JSON.stringify({ ...previous, policy: checked }, null, 2), { mode: 0o600 });
      return checked;
    }
    return this.policyState().policy;
  }
  private policyState() {
    try {
      const timestamp = z.number().finite().nonnegative();
      return z.object({ policy: backupPolicy, lastAutomatic: z.union([
        z.object({ real: timestamp, demo: timestamp }).strict(),
        // The legacy scalar has no mode. Schedule one fresh copy of each mode
        // rather than claiming that an unknown mode was backed up successfully.
        timestamp.transform(() => ({ real: 0, demo: 0 })),
      ]).default({ real: 0, demo: 0 }) }).strict().parse(JSON.parse(fs.readFileSync(this.policyFile, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { policy: backupPolicy.parse({}), lastAutomatic: { real: 0, demo: 0 } };
      throw new Error("Настройки резервных копий повреждены или недоступны; исходный файл сохранён");
    }
  }
  list(): BackupList {
    this.directoryReady();
    const items: BackupEntry[] = [];
    for (const name of fs.readdirSync(this.directory)) {
      if (!NAME.test(name)) continue;
      const stat = fs.lstatSync(path.join(this.directory, name));
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      items.push({ id: name, created: stat.mtime.toISOString(), bytes: stat.size, automatic: OWN_AUTO.test(name), format: name.endsWith(".sfbackup") ? "bundle" : "sqlite" });
    }
    items.sort((a, b) => b.created.localeCompare(a.created) || a.id.localeCompare(b.id));
    // Damaged schedule settings must not hide existing copies: the list opens with defaults and names the problem.
    let policy = backupPolicy.parse({}), lastError = this.lastError;
    try { policy = this.policy(); } catch (error) { lastError = error instanceof Error ? error.message : String(error); }
    return { items, totalBytes: items.reduce((n, item) => n + item.bytes, 0), policy, lastError };
  }
  private preferences(database: DatabaseSync) {
    const values: Record<string, string> = {};
    for (const key of Object.keys(preferenceSchema.shape)) {
      const row = database.prepare("SELECT value FROM settings WHERE key=?").get(key) as { value: string } | undefined;
      if (row) values[key] = row.value;
    }
    return preferenceSchema.parse(values);
  }
  private metadata() {
    // Tokens, endpoints, channel names, customer IDs and error strings never enter this metadata.
    const file = path.join(this.svc.directory, "integrations.json");
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8")) as { items?: Record<string, unknown> };
      return ["telegram", "webhook", "llm"].filter(id => Object.hasOwn(raw.items ?? {}, id)).map(id => ({ id, configured: true }));
    } catch { return []; }
  }
  async create(files: readonly string[] = [], automatic = false): Promise<BackupEntry> {
    if (this.inFlight) throw new Error("Другая операция резервного копирования уже выполняется");
    this.inFlight = true;
    let work = "";
    try {
      if (files.length > 30) throw new Error("Можно включить не больше 30 выбранных файлов Excel/CSV");
      const selected: { name: string; bytes: Buffer }[] = [];
      let total = fs.statSync(this.svc.db.file).size;
      for (const source of files) {
        if (!/\.(?:xlsx|xls|xlsm|xlsb|ods|csv|tsv)$/i.test(source)) throw new Error("В копию можно включить только выбранные таблицы Excel/CSV/ODS");
        const stat = fs.lstatSync(source);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE) throw new Error("Выбранный файл недоступен, является ссылкой или превышает 64 МиБ");
        total += stat.size;
        if (total > MAX_EXPANDED - 4 * MiB) throw new Error("Выбранные данные превышают предел размера резервной копии");
        const bytes = fs.readFileSync(source);
        const after = fs.statSync(source);
        if (bytes.length !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs) throw new Error("Выбранный файл изменился во время чтения; повторите создание копии");
        selected.push({ name: fileName(source), bytes });
      }
      this.space(total * 3);
      work = fs.mkdtempSync(path.join(this.directory, ".checkpoint-"));
      const dbFile = path.join(work, "data.sqlite");
      await this.svc.db.backupTo(dbFile);
      const db = new DatabaseSync(dbFile, { readOnly: true });
      let prefs: z.output<typeof preferenceSchema>;
      let templates: z.output<typeof templateSchema>;
      let schema: number;
      try {
        prefs = this.preferences(db);
        templates = templateSchema.parse(db.prepare("SELECT name,mapping FROM templates ORDER BY name").all());
        schema = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
      } finally { db.close(); }
      const zip = new JSZip();
      const entries = new Map<string, Buffer>([
        ["data.sqlite", fs.readFileSync(dbFile)],
        ["preferences.json", Buffer.from(JSON.stringify(prefs))],
        ["templates.json", Buffer.from(JSON.stringify(templates))],
      ]);
      selected.forEach((file, index) => entries.set(`files/${String(index).padStart(3, "0")}.bin`, file.bytes));
      const manifest: Manifest = {
        format: "storeflow-backup", version: 1, created: new Date(this.now()).toISOString(), kind: this.kind, schema,
        files: selected.map((file, index) => ({ entry: `files/${String(index).padStart(3, "0")}.bin`, name: file.name })),
        integrationMetadata: this.metadata(),
        entries: [...entries].map(([name, bytes]) => ({ name, bytes: bytes.length, sha256: sha(bytes) })),
      };
      for (const [name, bytes] of entries) zip.file(name, bytes);
      zip.file("manifest.json", JSON.stringify(manifest));
      const bytes = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 3 }, platform: "DOS" });
      if (bytes.length > MAX_ARCHIVE) throw new Error("Резервная копия превышает безопасный предел 256 МиБ");
      const id = `checkpoint-${automatic ? "auto" : "manual"}-${this.kind}-${this.now()}-${randomUUID()}.sfbackup`;
      const target = path.join(this.directory, id);
      const staged = path.join(work, id);
      fs.writeFileSync(staged, bytes, { flag: "wx", mode: 0o600 });
      // The public filename appears only after round-trip CRC/SHA/schema/ledger verification.
      const checked = await this.readFile(staged);
      this.release(checked);
      replaceFileSync(staged, target);
      this.svc.ledger.audit("backup.checkpoint.create", id, { files: selected.length, automatic });
      this.lastError = null;
      const stat = fs.statSync(target);
      return { id, created: stat.mtime.toISOString(), bytes: stat.size, automatic, format: "bundle" };
    } catch (error) {
      this.lastError = this.safeError(error);
      throw error;
    } finally {
      // The archive is already published or the real error is on its way: a held temp folder must not replace either.
      if (work) removeTemp(work);
      this.inFlight = false;
    }
  }
  private safeError(error: unknown) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOSPC" ? "Недостаточно места для резервной копии" : "Операция резервного копирования не завершена; проверьте место, доступ и целостность файла";
  }
  private preflight(bytes: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      yauzl.fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (error, zip) => {
        if (error || !zip) { reject(new Error("Резервная копия повреждена: неверный ZIP")); return; }
        let size = 0, actualTotal = 0, count = 0, settled = false;
        const names = new Set<string>();
        const fail = (message: string) => { if (settled) return; settled = true; zip.close(); reject(new Error(message)); };
        zip.on("error", () => fail("Резервная копия повреждена: ошибка ZIP"));
        zip.on("entry", (entry: yauzl.Entry) => {
          if (settled) return;
          count++; size += entry.uncompressedSize;
          if (count > MAX_ENTRIES || size > MAX_EXPANDED || entry.uncompressedSize > MAX_EXPANDED || !Number.isSafeInteger(size)) return fail("Резервная копия превышает предел распаковки");
          const name = entry.fileName;
          if (names.has(name) || !/^(?:manifest\.json|data\.sqlite|preferences\.json|templates\.json|files\/\d{3}\.bin|files\/)$/.test(name)) return fail("Резервная копия содержит неожиданный или повторный путь");
          if ((entry.generalPurposeBitFlag & 1) || ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) return fail("Зашифрованные файлы и ссылки в резервной копии запрещены");
          names.add(name);
          const limit = name === "manifest.json" ? MiB : name.startsWith("files/") ? MAX_FILE : MAX_EXPANDED;
          if (entry.uncompressedSize > limit) return fail("Резервная копия превышает предел распаковки отдельного файла");
          if (name.endsWith("/")) { zip.readEntry(); return; }
          // Check actual inflation before JSZip allocates whole entries for CRC/manifest
          // validation. ZIP directory sizes alone are controlled by the input file.
          zip.openReadStream(entry, (error, stream) => {
            if (error || !stream) return fail("Резервная копия повреждена: чтение ZIP");
            let actual = 0;
            stream.on("data", (chunk: Buffer) => {
              actual += chunk.length; actualTotal += chunk.length;
              if (actual > limit || actualTotal > MAX_EXPANDED) {
                stream.destroy(); fail("Резервная копия превышает предел распаковки");
              }
            });
            stream.on("error", () => fail("Резервная копия повреждена: размер распакованного файла"));
            stream.on("end", () => { if (!settled) zip.readEntry(); });
          });
        });
        zip.on("end", () => { if (!settled) { settled = true; resolve(); } });
        zip.readEntry();
      });
    });
  }
  private async readFile(target: string): Promise<ReadBackup> {
    const stat = fs.statSync(target);
    if (stat.size > MAX_ARCHIVE) throw new Error("Резервная копия превышает безопасный предел 256 МиБ");
    const bytes = fs.readFileSync(target);
    const work = fs.mkdtempSync(path.join(this.directory, ".verify-"));
    try {
      const database = path.join(work, "data.sqlite");
      if (target.endsWith(".sqlite")) {
        fs.writeFileSync(database, bytes, { flag: "wx", mode: 0o600 });
        Database.verify(database);
        const db = new DatabaseSync(database, { readOnly: true });
        let kind: "demo" | "real", schema: number;
        try {
          const raw = (db.prepare("SELECT value FROM settings WHERE key='dataKind'").get() as { value?: string } | undefined)?.value;
          if (raw !== "demo" && raw !== "real") throw new Error("Не определён тип данных резервной копии");
          kind = raw;
          schema = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
        } finally { db.close(); }
        return { manifest: { format: "storeflow-backup", version: 1, created: stat.mtime.toISOString(), kind, schema, files: [], integrationMetadata: [], entries: [] }, bytes, hash: sha(bytes), entries: new Map(), database, temporary: work };
      }
      await this.preflight(bytes);
      const zip = await JSZip.loadAsync(bytes, { checkCRC32: true, createFolders: false });
      const manifestFile = zip.file("manifest.json");
      if (!manifestFile) throw new Error("В резервной копии отсутствует манифест");
      const manifestBytes = await manifestFile.async("nodebuffer");
      if (manifestBytes.length > MiB) throw new Error("Манифест резервной копии слишком велик");
      const manifest = metaSchema.parse(JSON.parse(manifestBytes.toString("utf8")));
      const names = Object.values(zip.files).filter(item => !item.dir && item.name !== "manifest.json").map(item => item.name).sort();
      const expected = manifest.entries.map(item => item.name).sort();
      if (new Set(expected).size !== expected.length || JSON.stringify(names) !== JSON.stringify(expected)) throw new Error("Список файлов резервной копии не совпадает с манифестом");
      const entries = new Map<string, Buffer>();
      for (const entry of manifest.entries) {
        const data = await zip.file(entry.name)!.async("nodebuffer");
        if (data.length !== entry.bytes || sha(data) !== entry.sha256) throw new Error("Контрольная сумма резервной копии не совпадает");
        entries.set(entry.name, data);
      }
      if (!entries.has("data.sqlite") || !entries.has("preferences.json") || !entries.has("templates.json")) throw new Error("Резервная копия неполна");
      const declaredFiles = manifest.files.map(item => item.entry).sort();
      if (new Set(declaredFiles).size !== declaredFiles.length || JSON.stringify(declaredFiles) !== JSON.stringify(names.filter(name => name.startsWith("files/")).sort())) throw new Error("Список выбранных файлов не совпадает с манифестом");
      for (const file of manifest.files) if (fileName(file.name) !== file.name || !/\.(?:xlsx|xls|xlsm|xlsb|ods|csv|tsv)$/i.test(file.name)) throw new Error("Неверное имя выбранного файла");
      preferenceSchema.parse(JSON.parse(entries.get("preferences.json")!.toString("utf8")));
      templateSchema.parse(JSON.parse(entries.get("templates.json")!.toString("utf8")));
      fs.writeFileSync(database, entries.get("data.sqlite")!, { flag: "wx", mode: 0o600 });
      Database.verify(database);
      const db = new DatabaseSync(database, { readOnly: true });
      try {
        const kind = (db.prepare("SELECT value FROM settings WHERE key='dataKind'").get() as { value?: string } | undefined)?.value;
        const schema = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
        if (manifest.kind !== kind || manifest.schema !== schema) throw new Error("Сведения манифеста не соответствуют базе данных");
      } finally { db.close(); }
      return { manifest, bytes, hash: sha(bytes), entries, database, temporary: work };
    } catch (error) { removeTemp(work); throw error; }
  }
  private release(value: ReadBackup) { removeTemp(value.temporary); }
  async verify(id: string) {
    const value = await this.readFile(this.archive(id));
    try { return { ok: true as const, id, sha256: value.hash, checkedAt: new Date(this.now()).toISOString() }; }
    finally { this.release(value); }
  }
  async preview(id: string): Promise<BackupPreview> {
    const value = await this.readFile(this.archive(id));
    try {
      const db = new DatabaseSync(value.database, { readOnly: true });
      let products: number, documents: number, templates: number;
      try {
        products = (db.prepare("SELECT COUNT(*) n FROM products").get() as { n: number }).n;
        documents = (db.prepare("SELECT COUNT(*) n FROM documents").get() as { n: number }).n;
        templates = (db.prepare("SELECT COUNT(*) n FROM templates").get() as { n: number }).n;
      } finally { db.close(); }
      for (const [token, ticket] of this.tickets) if (ticket.expires <= this.now()) this.tickets.delete(token);
      if (this.tickets.size >= 20) this.tickets.delete(this.tickets.keys().next().value!);
      const token = randomUUID();
      const verifiedAt = this.now();
      this.tickets.set(token, { id, hash: value.hash, expires: verifiedAt + PREVIEW_MS, kind: this.kind });
      const bundle = id.endsWith(".sfbackup");
      return {
        id, token, sha256: value.hash, created: value.manifest.created, kind: value.manifest.kind, schema: value.manifest.schema,
        verifiedAt: new Date(verifiedAt).toISOString(),
        components: bundle ? ["database", "preferences", "templates", ...(value.manifest.files.length ? ["files" as const] : [])] : ["database"],
        counts: { products, documents, templates, files: value.manifest.files.length, preferences: value.entries.has("preferences.json") ? Object.keys(JSON.parse(value.entries.get("preferences.json")!.toString("utf8"))).length : 0 },
        files: value.manifest.files.map(item => item.name),
        warnings: ["Восстановление базы заменит текущие данные. Перед заменой сохранится проверенная копия, импортированные сценарии будут выключены.", "Токены подключений, лицензия и ключи не восстанавливаются. Таблицы сохраняются в новый каталог, исходные файлы не заменяются.", ...(value.manifest.kind !== this.kind ? ["Тип копии отличается от текущей базы: переключитесь в соответствующий рабочий/демо-режим."] : [])],
      };
    } finally { this.release(value); }
  }
  async restore(token: string, components: readonly BackupComponent[], confirmed: boolean): Promise<BackupRestoreResult> {
    if (!confirmed) throw new Error("Для восстановления требуется явное подтверждение");
    const ticket = this.tickets.get(token);
    if (!ticket || ticket.expires <= this.now()) throw new Error("Предпросмотр устарел; проверьте копию заново");
    if (ticket.kind !== this.kind) throw new Error("Режим данных изменился; повторите предпросмотр");
    if (this.inFlight) throw new Error("Другая операция резервного копирования уже выполняется");
    const chosen = [...new Set(components)];
    if (!chosen.length || chosen.some(c => !["database", "preferences", "templates", "files"].includes(c))) throw new Error("Не выбраны допустимые компоненты восстановления");
    this.inFlight = true;
    let value: ReadBackup | undefined, recovered = "", rollback: string | null = null;
    const recoveredFiles: string[] = [];
    try {
      value = await this.readFile(this.archive(ticket.id));
      if (value.hash !== ticket.hash) throw new Error("Копия изменилась после предпросмотра; проверьте её заново");
      if (value.manifest.kind !== this.kind) throw new Error("Демо-копия и рабочая база несовместимы");
      if (ticket.id.endsWith(".sqlite") && chosen.some(c => c !== "database")) throw new Error("В копии SQLite доступно только полное восстановление базы");
      this.space(value.bytes.length * 4 + fs.statSync(this.svc.db.file).size * 3);
      if (chosen.includes("files")) {
        if (!value.manifest.files.length) throw new Error("В копии нет выбранных таблиц");
        const parent = path.join(this.svc.directory, "recovered");
        fs.mkdirSync(parent, { recursive: true });
        if (fs.lstatSync(parent).isSymbolicLink()) throw new Error("Каталог восстановления не должен быть ссылкой");
        recovered = fs.mkdtempSync(path.join(parent, "r-"));
        value.manifest.files.forEach((file, index) => {
          const target = path.join(recovered, `${String(index + 1).padStart(3, "0")}${path.extname(file.name).toLowerCase()}`);
          if (target.length > 230) throw new Error("Путь профиля слишком длинный для восстановления таблиц в Excel; используйте профиль с коротким путём");
          fs.writeFileSync(target, value!.entries.get(file.entry)!, { flag: "wx", mode: 0o600 });
          if (sha(fs.readFileSync(target)) !== sha(value!.entries.get(file.entry)!)) throw new Error("Не удалось проверить восстановленный файл");
          recoveredFiles.push(target);
        });
        fs.writeFileSync(path.join(recovered, "index.json"), JSON.stringify(value.manifest.files.map((file, index) => ({ originalName: file.name, recoveredName: path.basename(recoveredFiles[index]) })), null, 2), { flag: "wx", mode: 0o600 });
      }
      if (chosen.includes("database")) rollback = await this.svc.restore(value.database);
      else if (chosen.includes("preferences") || chosen.includes("templates")) {
        const rollbackFile = path.join(this.directory, `before-selective-${this.now()}-${randomUUID()}.sqlite`);
        await this.svc.db.backupTo(rollbackFile);
        rollback = rollbackFile;
        this.svc.db.transaction(() => {
          if (chosen.includes("preferences")) {
            const prefs = preferenceSchema.parse(JSON.parse(value!.entries.get("preferences.json")!.toString("utf8")));
            for (const [key, pref] of Object.entries(prefs)) this.svc.db.run("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", key, pref);
          }
          if (chosen.includes("templates")) {
            const templates = templateSchema.parse(JSON.parse(value!.entries.get("templates.json")!.toString("utf8")));
            // Merge by explicit template name; unrelated current templates remain available.
            for (const row of templates) this.svc.db.run("INSERT INTO templates VALUES(?,?) ON CONFLICT(name) DO UPDATE SET mapping=excluded.mapping", row.name, row.mapping);
          }
          this.svc.ledger.audit("backup.checkpoint.selective", ticket.id, { components: chosen });
        });
        this.svc.applyWriteSettings();
      }
      this.tickets.delete(token);
      this.lastError = null;
      return { restored: chosen, archiveCreated: value.manifest.created, restoredAt: new Date(this.now()).toISOString(), rollback, recoveredFiles };
    } catch (error) {
      if (recovered) removeTemp(recovered);
      this.lastError = this.safeError(error);
      throw error;
    } finally { if (value) this.release(value); this.inFlight = false; }
  }
  /** Called by the existing background tick. Disabled unless explicitly enabled by the owner. */
  async automatic() {
    const state = this.policyState();
    const kind = this.kind;
    // A mark from the future means the computer clock was ahead: it must not stop recovery points until that date.
    const elapsed = this.now() - state.lastAutomatic[kind];
    if (!state.policy.enabled || this.inFlight || (elapsed >= 0 && elapsed < state.policy.intervalHours * 3600000)) return null;
    const entry = await this.create([], true);
    const current = this.policyState();
    writeFileAtomicSync(this.policyFile, JSON.stringify({ policy: current.policy, lastAutomatic: { ...current.lastAutomatic, [kind]: this.now() } }, null, 2), { mode: 0o600 });
    await this.prune();
    return entry;
  }
  /** Native update and all large ledger mutations wait for a verified SQLite recovery point. */
  async beforeBulk(action: string, input: unknown) {
    const mass = new Set(["bulkPrice", "excelCommit", "pricelistApply", "smartMovePost", "bulkTransferPost", "tradeTransferPost"]);
    const manyLines = action === "post" && Array.isArray((input as { lines?: unknown } | null)?.lines) && ((input as { lines: unknown[] }).lines.length > 1);
    if (!mass.has(action) && !manyLines && action !== "before-update") return null;
    this.directoryReady();
    this.space(fs.statSync(this.svc.db.file).size * 2);
    // SQLite on Windows can reject long paths even when Node's ordinary filesystem supports them.
    const id = `bp-${this.kind === "real" ? "r" : "d"}-${this.now()}-${randomUUID().slice(0, 8)}.sqlite`;
    const target = path.join(this.directory, id);
    await this.svc.db.backupTo(target);
    // Only this class's rollback files are rotated, after the new copy verifies successfully.
    const own = new RegExp(`^bp-${this.kind === "real" ? "r" : "d"}-\\d{13}-[a-f0-9]{8}\\.sqlite$`);
    const files = fs.readdirSync(this.directory).filter(name => own.test(name)).map(name => ({ name, time: fs.lstatSync(path.join(this.directory, name)).mtimeMs })).sort((a, b) => b.time - a.time);
    for (const file of files.slice(30)) {
      const candidate = path.join(this.directory, file.name);
      if (fs.lstatSync(candidate).isFile() && !fs.lstatSync(candidate).isSymbolicLink()) fs.rmSync(candidate);
    }
    return target;
  }
  async prune() {
    const policy = this.policy();
    const files = this.list().items.filter(item => item.automatic && item.id.includes(`-${this.kind}-`));
    if (files.length) await this.verify(files[0].id);
    let count = files.length, bytes = files.reduce((sum, item) => sum + item.bytes, 0);
    for (const item of [...files].reverse()) {
      // Always retain the most recent valid automatic bundle; never delete manual, migration or rollback copies.
      if (count <= 1) break;
      const age = this.now() - fs.statSync(this.archive(item.id)).mtimeMs;
      if (count <= policy.keepCount && bytes <= policy.maxMiB * MiB && age <= policy.keepDays * 86400000) continue;
      fs.rmSync(this.archive(item.id)); count--; bytes -= item.bytes;
    }
  }
}
