import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import { Service } from "../src/core/service";
import { BackupCenter } from "../src/core/backup-center";
import { backupCenterActions, backupPolicy } from "../src/shared/backups";
import { Database } from "../src/core/database";

const root = path.resolve("local-work/stages/20261102-commercial/bt");
fs.mkdirSync(root, { recursive: true });
const services: Service[] = [];
const directories: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const service of services.splice(0)) { service.workflow.dispose(); service.db.close(); }
  for (const dir of directories.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
function setup() {
  const dir = fs.mkdtempSync(path.join(root, "p-")); directories.push(dir);
  const svc = new Service(path.join(dir, "p")); services.push(svc);
  let now = Date.UTC(2026, 10, 2, 10);
  const center = new BackupCenter(svc, { now: () => now });
  const product = svc.ledger.saveProduct({ sku: "TEA", name: "Синтетический чай", cost: 100, price: 200 });
  const store = svc.ledger.saveStore({ name: "Синтетический склад", address: "", contact: "", active: true });
  svc.ledger.post({ id: randomUUID(), kind: "receipt", store: store.id, lines: [{ product: product.id, qty: 3000, price: 100 }] });
  svc.db.run("INSERT INTO templates VALUES(?,?)", "Мой импорт", JSON.stringify({ sku: "Артикул" }));
  svc.db.run("INSERT INTO settings VALUES('theme','dark') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  const file = (id: string) => path.join(svc.directory, "backups", id);
  return { dir, svc, center, product, store, file, advance: (ms: number) => { now += ms; } };
}
async function mutate(file: string, change: (zip: JSZip) => void | Promise<void>) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  await change(zip);
  fs.writeFileSync(file, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
}

describe("verified checkpoints and recovery", () => {
  it.skipIf(process.platform !== "win32")("backs up to a long Windows filename within the SQLite path budget", async () => {
    const t = setup();
    const directory = path.dirname(t.svc.db.file);
    const suffix = ".sqlite";
    const filename = "b".repeat(235 - directory.length - 1 - suffix.length) + suffix;
    const target = path.join(directory, filename);
    await t.svc.db.backupTo(target);
    expect(Database.diagnose(target).issues).toEqual([]);
  });
  it("creates a self-contained bundle and verifies schema, ledger and SHA round trip", async () => {
    const t = setup();
    const entry = await t.center.create();
    expect(entry.bytes).toBeGreaterThan(0);
    expect((await t.center.verify(entry.id)).ok).toBe(true);
    const preview = await t.center.preview(entry.id);
    expect(preview.counts).toMatchObject({ products: 1, documents: 1, templates: 1, files: 0 });
    expect(preview.kind).toBe("real");
    expect(preview.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it("excludes vault files, license anchors, endpoints and unselected external tables", async () => {
    const t = setup();
    fs.writeFileSync(path.join(t.svc.directory, "connections.json"), "VAULT_SECRET_SENTINEL");
    fs.writeFileSync(path.join(t.svc.directory, "license.json"), "PRIVATE_KEY_SENTINEL");
    fs.writeFileSync(path.join(t.svc.directory, "integrations.json"), JSON.stringify({ items: { llm: { secret: "TOKEN_SENTINEL", config: { baseUrl: "https://secret-endpoint.invalid" } } } }));
    fs.writeFileSync(path.join(t.dir, "external.csv"), "UNSELECTED_FILE_SENTINEL");
    const entry = await t.center.create();
    const zip = await JSZip.loadAsync(fs.readFileSync(t.file(entry.id)));
    const contents = await Promise.all(Object.values(zip.files).filter(f => !f.dir).map(f => f.async("nodebuffer")));
    const all = Buffer.concat(contents).toString("utf8");
    for (const secret of ["VAULT_SECRET_SENTINEL", "PRIVATE_KEY_SENTINEL", "TOKEN_SENTINEL", "secret-endpoint", "UNSELECTED_FILE_SENTINEL"]) expect(all).not.toContain(secret);
    expect(JSON.parse(await zip.file("manifest.json")!.async("string")).integrationMetadata).toEqual([{ id: "llm", configured: true }]);
  });
  it("restores explicitly selected tables to short new paths and leaves originals intact", async () => {
    const t = setup(); const source = path.join(t.dir, "Очень длинное исходное имя таблицы.csv");
    fs.writeFileSync(source, "Артикул;Остаток\nTEA;3");
    const entry = await t.center.create([source]);
    fs.writeFileSync(source, "user changed the original");
    t.advance(1200);
    const preview = await t.center.preview(entry.id);
    expect(Date.parse(preview.verifiedAt) - Date.parse(preview.created)).toBe(1200);
    t.advance(500);
    const result = await t.center.restore(preview.token, ["files"], true);
    expect(result).toMatchObject({ restored: ["files"], archiveCreated: preview.created });
    expect(Date.parse(result.restoredAt) - Date.parse(preview.verifiedAt)).toBe(500);
    expect(result.recoveredFiles).toHaveLength(1);
    expect(result.recoveredFiles[0].length).toBeLessThanOrEqual(230);
    expect(fs.readFileSync(result.recoveredFiles[0], "utf8")).toContain("TEA;3");
    expect(fs.readFileSync(source, "utf8")).toBe("user changed the original");
    expect(fs.readFileSync(path.join(path.dirname(result.recoveredFiles[0]), "index.json"), "utf8")).toContain(path.basename(source));
    expect(result.rollback).toBeNull();
  });
  it("selectively merges preferences and import schemas while retaining current ledger data", async () => {
    const t = setup(); const entry = await t.center.create();
    t.svc.db.run("UPDATE settings SET value='light' WHERE key='theme'");
    t.svc.db.run("UPDATE templates SET mapping='{}'");
    t.svc.db.run("INSERT INTO templates VALUES('Other','{}')");
    t.svc.ledger.saveProduct({ sku: "AFTER", name: "After backup" });
    const preview = await t.center.preview(entry.id);
    const result = await t.center.restore(preview.token, ["preferences", "templates"], true);
    expect(t.svc.db.one<{ value: string }>("SELECT value FROM settings WHERE key='theme'")?.value).toBe("dark");
    expect(t.svc.db.one<{ mapping: string }>("SELECT mapping FROM templates WHERE name='Мой импорт'")?.mapping).toContain("Артикул");
    expect(t.svc.db.one("SELECT 1 FROM templates WHERE name='Other'")).toBeDefined();
    expect(t.svc.db.one("SELECT 1 FROM products WHERE sku='AFTER'")).toBeDefined();
    expect(result.rollback).toBeTruthy(); expect(() => Database.verify(result.rollback!)).not.toThrow();
  });
  it("fully restores ledger data and retains a checked pre-restore rollback", async () => {
    const t = setup(); const entry = await t.center.create();
    t.svc.ledger.saveProduct({ sku: "AFTER", name: "After backup" });
    const preview = await t.center.preview(entry.id);
    const result = await t.center.restore(preview.token, ["database"], true);
    expect(t.svc.db.one("SELECT 1 FROM products WHERE sku='AFTER'")).toBeUndefined();
    expect(t.svc.db.one("SELECT 1 FROM products WHERE sku='TEA'")).toBeDefined();
    expect(() => Database.verify(result.rollback!)).not.toThrow();
    expect(t.svc.localTransfers.snapshot()).toEqual([]);
  });
  it("accepts legacy verified SQLite backups with a database-only preview", async () => {
    const t = setup(); const id = "legacy.sqlite"; fs.mkdirSync(path.dirname(t.file(id)), { recursive: true });
    await t.svc.db.backupTo(t.file(id));
    expect((await t.center.preview(id)).components).toEqual(["database"]);
    const preview = await t.center.preview(id);
    await expect(t.center.restore(preview.token, ["preferences"], true)).rejects.toThrow("только полное");
  });
  it("requires a distinct confirmation and never mutates data when it is absent", async () => {
    const t = setup(); const preview = await t.center.preview((await t.center.create()).id);
    await expect(t.center.restore(preview.token, ["database"], false)).rejects.toThrow("подтверждение");
    expect(t.svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM products")?.n).toBe(1);
  });
  it("expires restore authority after five minutes", async () => {
    const t = setup(); const preview = await t.center.preview((await t.center.create()).id);
    t.advance(5 * 60 * 1000);
    await expect(t.center.restore(preview.token, ["database"], true)).rejects.toThrow("устарел");
  });
  it("consumes successful restore tickets to prevent repeated application", async () => {
    const t = setup(); const preview = await t.center.preview((await t.center.create()).id);
    await t.center.restore(preview.token, ["preferences"], true);
    await expect(t.center.restore(preview.token, ["preferences"], true)).rejects.toThrow("устарел");
  });
  it("refuses archive changes after preview even if the replacement is valid", async () => {
    const t = setup(); const entry = await t.center.create(); const preview = await t.center.preview(entry.id);
    await mutate(t.file(entry.id), async zip => {
      const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
      manifest.created = "2026-11-02T10:00:01.000Z";
      zip.file("manifest.json", JSON.stringify(manifest));
    });
    await expect(t.center.restore(preview.token, ["database"], true)).rejects.toThrow("изменилась");
  });
  it("invalidates previews when the current real/demo mode changes", async () => {
    const t = setup(); const preview = await t.center.preview((await t.center.create()).id);
    t.svc.demo = true;
    await expect(t.center.restore(preview.token, ["database"], true)).rejects.toThrow("Режим данных изменился");
    t.svc.demo = false;
  });
  it("refuses a valid demo checkpoint in the real profile", async () => {
    const t = setup(); await t.svc.execute("demo", { enabled: true });
    const entry = await t.center.create(); await t.svc.execute("demo", { enabled: false });
    const preview = await t.center.preview(entry.id);
    expect(preview.warnings.join(" ")).toContain("Тип копии отличается");
    await expect(t.center.restore(preview.token, ["database"], true)).rejects.toThrow("несовместимы");
  });
});

describe("untrusted archive and filesystem failures", () => {
  it("refuses traversal and paths outside its own backup directory", async () => {
    const t = setup();
    for (const id of ["../other.sqlite", "C:\\data.sqlite", "/tmp/data.sqlite", "..\\other.sqlite"]) await expect(t.center.verify(id)).rejects.toThrow("идентификатор");
  });
  it("rejects unknown ZIP members before extraction", async () => {
    const t = setup(); const entry = await t.center.create();
    await mutate(t.file(entry.id), zip => { zip.file("unexpected.json", "secret"); });
    await expect(t.center.verify(entry.id)).rejects.toThrow("неожиданный");
  });
  it("rejects an absent manifest", async () => {
    const t = setup(); const entry = await t.center.create();
    await mutate(t.file(entry.id), zip => { zip.remove("manifest.json"); });
    await expect(t.center.verify(entry.id)).rejects.toThrow("манифест");
  });
  it("rejects a changed payload whose SHA no longer matches", async () => {
    const t = setup(); const entry = await t.center.create();
    await mutate(t.file(entry.id), zip => { zip.file("preferences.json", JSON.stringify({ theme: "light" })); });
    await expect(t.center.verify(entry.id)).rejects.toThrow("Контрольная сумма");
  });
  it("rejects a truncated ZIP without changing the live database", async () => {
    const t = setup(); const entry = await t.center.create(); const original = fs.readFileSync(t.file(entry.id));
    fs.writeFileSync(t.file(entry.id), original.subarray(0, 60));
    await expect(t.center.verify(entry.id)).rejects.toThrow("повреждена");
    expect(t.svc.db.one("SELECT 1 FROM products WHERE sku='TEA'")).toBeDefined();
  });
  it("rejects secret-shaped preferences even when their content hashes match", async () => {
    const t = setup(); const entry = await t.center.create();
    await mutate(t.file(entry.id), async zip => {
      const data = Buffer.from(JSON.stringify({ token: "not allowed" })); zip.file("preferences.json", data);
      const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
      const pref = manifest.entries.find((e: { name: string }) => e.name === "preferences.json");
      pref.bytes = data.length; pref.sha256 = createHash("sha256").update(data).digest("hex");
      zip.file("manifest.json", JSON.stringify(manifest));
    });
    await expect(t.center.verify(entry.id)).rejects.toThrow();
  });
  it("never publishes a successful-looking archive when disk space is insufficient", async () => {
    const t = setup();
    const center = new BackupCenter(t.svc, { checkSpace: () => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); } });
    await expect(center.create()).rejects.toThrow("disk full");
    expect(center.list().items).toEqual([]);
    expect(center.list().lastError).toContain("Недостаточно места");
  });
  it("keeps the database usable and allows a retry after a failed snapshot write", async () => {
    const t = setup(); const method = vi.spyOn(t.svc.db, "backupTo").mockRejectedValueOnce(new Error("synthetic interrupted write"));
    await expect(t.center.create()).rejects.toThrow("interrupted write");
    expect(t.center.list().items).toEqual([]);
    expect(fs.readdirSync(path.dirname(t.file("x.sqlite"))).filter(name => name.startsWith(".checkpoint-") || name.startsWith(".verify-"))).toEqual([]);
    method.mockRestore();
    expect((await t.center.verify((await t.center.create()).id)).ok).toBe(true);
    expect(t.center.list().lastError).toBeNull();
  });
  it("rejects unsupported optional files and never reads arbitrary vault files", async () => {
    const t = setup(); const file = path.join(t.dir, "credentials.json"); fs.writeFileSync(file, "secret");
    await expect(t.center.create([file])).rejects.toThrow("таблицы");
    expect(t.center.list().items).toEqual([]);
  });
  it("does not expose directories as usable backup files", async () => {
    const t = setup(); fs.mkdirSync(t.file("not-a-file.sqlite"), { recursive: true });
    expect(t.center.list().items).toEqual([]);
    await expect(t.center.verify("not-a-file.sqlite")).rejects.toThrow("обычным файлом");
  });
  it("leaves the current database intact if full restore fails after preview", async () => {
    const t = setup(); const preview = await t.center.preview((await t.center.create()).id);
    vi.spyOn(t.svc, "restore").mockRejectedValueOnce(new Error("synthetic restore failure"));
    await expect(t.center.restore(preview.token, ["database"], true)).rejects.toThrow("restore failure");
    expect(t.svc.db.one("SELECT 1 FROM products WHERE sku='TEA'")).toBeDefined();
  });
  it("cleans recovered table staging if the database restore subsequently fails", async () => {
    const t = setup(); const source = path.join(t.dir, "stock.csv"); fs.writeFileSync(source, "SKU;qty\nTEA;3");
    const preview = await t.center.preview((await t.center.create([source])).id);
    vi.spyOn(t.svc, "restore").mockRejectedValueOnce(new Error("synthetic replacement failure"));
    await expect(t.center.restore(preview.token, ["database", "files"], true)).rejects.toThrow("replacement failure");
    expect(fs.readdirSync(path.join(t.svc.directory, "recovered"))).toEqual([]);
    expect(fs.readFileSync(source, "utf8")).toContain("TEA;3");
  });
});

describe("schedule, retention and mass-operation protection", () => {
  it("is disabled by default", async () => {
    const t = setup(); expect(await t.center.automatic()).toBeNull(); expect(t.center.list().items).toHaveLength(0);
  });
  it("honors the configured interval and preserves state across service objects", async () => {
    const t = setup(); t.center.policy(backupPolicy.parse({ enabled: true, intervalHours: 2 }));
    expect(await t.center.automatic()).toBeTruthy();
    expect(await t.center.automatic()).toBeNull();
    t.advance(2 * 3600000 - 1); expect(await t.center.automatic()).toBeNull();
    t.advance(1); expect(await t.center.automatic()).toBeTruthy();
    expect(new BackupCenter(t.svc).policy().intervalHours).toBe(2);
  });
  it("rotates only its own automatic bundles and keeps manual and rollback copies", async () => {
    const t = setup(); t.center.policy(backupPolicy.parse({ enabled: true, intervalHours: 1, keepCount: 1 }));
    const manual = await t.center.create(); await t.svc.db.backupTo(t.file("before-restore-123.sqlite"));
    const first = await t.center.automatic(); t.advance(3600000); const second = await t.center.automatic();
    const ids = t.center.list().items.map(item => item.id);
    expect(ids).toContain(manual.id); expect(ids).toContain("before-restore-123.sqlite"); expect(ids).toContain(second!.id); expect(ids).not.toContain(first!.id);
  });
  it("refuses retention cleanup when the newest automatic archive is corrupt", async () => {
    const t = setup(); t.center.policy(backupPolicy.parse({ keepCount: 1 }));
    const first = await t.center.create([], true); t.advance(1000); const newest = await t.center.create([], true);
    fs.writeFileSync(t.file(newest.id), "corrupt");
    const future = new Date(Date.now() + 5000); fs.utimesSync(t.file(newest.id), future, future);
    await expect(t.center.prune()).rejects.toThrow();
    expect(fs.existsSync(t.file(first.id))).toBe(true);
  });
  it("keeps the last checked automatic copy even above a storage quota", async () => {
    const t = setup(); const entry = await t.center.create([], true);
    t.center.policy(backupPolicy.parse({ keepCount: 1, maxMiB: 32 }));
    await t.center.prune(); expect(fs.existsSync(t.file(entry.id))).toBe(true);
  });
  it("fails closed on a damaged policy and preserves its original bytes", () => {
    const t = setup(); const file = path.join(t.svc.directory, "backup-policy.json"); fs.writeFileSync(file, "{broken");
    expect(() => t.center.policy()).toThrow("повреждены");
    expect(() => t.center.policy(backupPolicy.parse({ enabled: true }))).toThrow("повреждены");
    expect(fs.readFileSync(file, "utf8")).toBe("{broken");
  });
  it("creates a checked rollback before a bulk ledger mutation", async () => {
    const t = setup(); await t.svc.execute("bulkPrice", { ids: [t.product.id], price: 900 });
    const copies = t.center.list().items.filter(item => item.id.startsWith("bp-r-")); expect(copies).toHaveLength(1);
    expect(() => Database.verify(t.file(copies[0].id))).not.toThrow();
    expect(t.svc.db.one<{ price: number }>("SELECT price FROM products WHERE id=?", t.product.id)?.price).toBe(900);
  });
  it("blocks a bulk mutation if its required rollback cannot be written", async () => {
    const t = setup(); vi.spyOn(t.svc.db, "backupTo").mockRejectedValueOnce(new Error("synthetic ENOSPC"));
    await expect(t.svc.execute("bulkPrice", { ids: [t.product.id], price: 900 })).rejects.toThrow("ENOSPC");
    expect(t.svc.db.one<{ price: number }>("SELECT price FROM products WHERE id=?", t.product.id)?.price).toBe(200);
  });
  it("backs up before update without changing the database", async () => {
    const t = setup(); const file = await t.center.beforeBulk("before-update", {});
    expect(file).toBeTruthy(); expect(() => Database.verify(file!)).not.toThrow();
    expect(t.svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM products")?.n).toBe(1);
  });
  it("validates restoration authority and schedule limits at the renderer boundary", () => {
    expect(backupCenterActions.backupCenterRestore.safeParse({ token: randomUUID(), components: ["database"], confirmed: false }).success).toBe(false);
    expect(backupCenterActions.backupCenterCreate.safeParse({ includeFiles: true, files: ["C:/vault.json"] }).success).toBe(false);
    expect(backupCenterActions.backupCenterPolicy.safeParse({ policy: { enabled: true, intervalHours: 0 } }).success).toBe(false);
    expect(backupCenterActions.backupCenterVerify.safeParse({ id: "../live.sqlite" }).success).toBe(false);
  });
});
