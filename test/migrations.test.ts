import { describe, it, expect, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "../src/core/database";
import { Ledger } from "../src/core/ledger";
import { Service } from "../src/core/service";
import { LATEST_VERSION, migrations } from "../src/core/migrations";
import type { DbInfo, IntegrityReport } from "../src/shared/system";

// v1-demo.sqlite создан кодом baseline 0.1.0 (тег baseline-0.1.0): демо + списание,
// возврат поставщику, инвентаризация и открытое перемещение «в пути».
const fixture = path.resolve("test/fixtures/v1-demo.sqlite");
const expected = JSON.parse(
  fs.readFileSync("test/fixtures/v1-demo.json", "utf8"),
) as {
  products: number;
  documents: number;
  movements: number;
  audit: number;
  stockValue: number;
  transitDoc: string;
};
const dirs: string[] = [];
const open: Database[] = [];
afterEach(() => {
  for (const db of open.splice(0)) {
    try {
      db.close();
    } catch {
      /* already closed */
    }
  }
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});
function temp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-mig-"));
  dirs.push(dir);
  return dir;
}
function copyFixture(name = "storeflow.sqlite") {
  const dir = temp();
  const file = path.join(dir, name);
  fs.copyFileSync(fixture, file);
  return { dir, file };
}
const count = (db: Database, table: string) =>
  db.one<{ n: number }>(`SELECT COUNT(*) n FROM ${table}`)!.n;

describe("Migration framework", () => {
  it("builds a fresh database at the latest version with the whole chain", () => {
    const db = new Database(":memory:");
    open.push(db);
    expect(
      db.one<{ user_version: number }>("PRAGMA user_version")!.user_version,
    ).toBe(LATEST_VERSION);
    expect(LATEST_VERSION).toBe(
      Math.max(1, ...migrations.map((m) => m.version)),
    );
    expect(
      new Set(migrations.map((m) => m.version)).size,
      "versions are unique",
    ).toBe(migrations.length);
    const names = db
      .all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='trigger'",
      )
      .map((r) => r.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "documents_immutable",
        "lines_no_update",
        "audit_no_delete",
      ]),
    );
  });

  it("migrates a real schema-v1 database made by 0.1.0 without losing data", () => {
    const { dir, file } = copyFixture();
    const db = new Database(file);
    open.push(db);
    expect(db.migratedFrom).toBe(1);
    expect(
      db.one<{ user_version: number }>("PRAGMA user_version")!.user_version,
    ).toBe(LATEST_VERSION);
    expect(count(db, "products")).toBe(expected.products);
    expect(count(db, "documents")).toBe(expected.documents);
    expect(count(db, "movements")).toBe(expected.movements);
    expect(count(db, "audit")).toBe(expected.audit);
    expect(db.one<{ n: number }>("SELECT SUM(value) n FROM balances")!.n).toBe(
      expected.stockValue,
    );
    expect(
      db.one<{ value: string }>(
        "SELECT value FROM settings WHERE key='language'",
      )!.value,
    ).toBe("uk");
    // the migrated live database passes the same strict diagnostics as a backup
    expect(Database.diagnose(file, true)).toEqual({
      version: LATEST_VERSION,
      issues: [],
    });
    // a copy was made BEFORE migrating, it is still a valid v1 database
    const copy = db.migrationBackupFile!;
    expect(copy.startsWith(path.join(dir, "backups"))).toBe(true);
    expect(Database.diagnose(copy).version).toBe(1);
    expect(Database.diagnose(copy).issues).toEqual([]);
    const old = new Database(copy, {
      targetVersion: 1,
      migrationBackup: false,
    });
    open.push(old);
  });

  it("does not migrate twice and does not copy again on the second open", () => {
    const { dir, file } = copyFixture();
    new Database(file).close();
    const second = new Database(file);
    open.push(second);
    expect(second.migratedFrom).toBeUndefined();
    expect(fs.readdirSync(path.join(dir, "backups"))).toHaveLength(1);
  });

  it("refuses a database created by a newer application version", () => {
    const { file } = copyFixture();
    const raw = new Database(file);
    raw.db.exec(`PRAGMA user_version=${LATEST_VERSION + 5}`);
    raw.close();
    expect(() => new Database(file)).toThrow("более новой");
    expect(Database.diagnose(file).issues[0]).toContain("более новой");
  });

  it("keeps working data when a migration fails half-way (transaction rollback)", () => {
    const { file } = copyFixture();
    const bad = {
      version: LATEST_VERSION + 1,
      name: "broken",
      sql: "CREATE TABLE tmp_ok(x); INSERT INTO no_such_table VALUES(1);",
    };
    migrations.push(bad);
    try {
      expect(
        () => new Database(file, { targetVersion: LATEST_VERSION + 1 }),
      ).toThrow();
    } finally {
      migrations.pop();
    }
    const check = new Database(file, {
      targetVersion: LATEST_VERSION,
      migrationBackup: false,
    });
    open.push(check);
    expect(
      check.one("SELECT name FROM sqlite_master WHERE name='tmp_ok'"),
    ).toBeUndefined();
    expect(
      check.one<{ user_version: number }>("PRAGMA user_version")!.user_version,
    ).toBe(LATEST_VERSION);
    expect(count(check, "documents")).toBe(expected.documents);
  });
});

describe("Immutable history enforced by the database", () => {
  function migrated() {
    const { file } = copyFixture();
    const db = new Database(file);
    open.push(db);
    return db;
  }
  it.each([
    ["UPDATE documents SET total=total+1", "неизменяем"],
    ["UPDATE documents SET note='x'", "неизменяем"],
    ["DELETE FROM documents", "нельзя удалять"],
    ["UPDATE lines SET qty=qty+1", "неизменяемы"],
    ["DELETE FROM lines", "нельзя удалять"],
    ["UPDATE movements SET qty=qty+1", "неизменяемы"],
    ["DELETE FROM movements", "нельзя удалять"],
    ["UPDATE audit SET details='{}'", "неизменяем"],
    ["DELETE FROM audit", "нельзя удалять"],
  ])("blocks %s", (sql, message) => {
    const db = migrated();
    const before = count(db, "movements");
    expect(() => db.run(sql)).toThrow(message);
    expect(count(db, "movements")).toBe(before);
  });
  it("allows only the transit -> received transition of a transfer, atomically with stock", () => {
    const db = migrated();
    const ledger = new Ledger(db);
    const doc = ledger.document(expected.transitDoc);
    expect(doc.status).toBe("transit");
    const targetBefore = ledger.balance(
      doc.target!,
      ledger.lines(doc.id)[0].product,
    );
    const received = ledger.receiveTransfer(doc.id);
    expect(received.status).toBe("received");
    expect(
      ledger.balance(doc.target!, ledger.lines(doc.id)[0].product).qty,
    ).toBe(targetBefore.qty + ledger.lines(doc.id)[0].qty);
    expect(() =>
      db.run("UPDATE documents SET status='transit' WHERE id=?", doc.id),
    ).toThrow();
    expect(Database.diagnose(db.file, true).issues).toEqual([]);
  });
  it("normal bookkeeping keeps working after migration (sale, return, receipt)", () => {
    const db = migrated();
    const ledger = new Ledger(db);
    const store = db.one<{ id: string }>(
      "SELECT id FROM stores WHERE active=1 ORDER BY name",
    )!.id;
    const product = db.one<{ id: string; price: number }>(
      "SELECT p.id,p.price FROM products p JOIN balances b ON b.product=p.id AND b.store=? WHERE b.qty>=5000 AND p.active=1 LIMIT 1",
      store,
    )!;
    const sale = ledger.post({
      id: randomUUID(),
      kind: "sale",
      store,
      lines: [{ product: product.id, qty: 2000 }],
    });
    expect(sale.total).toBe(product.price * 2);
    ledger.returnSale({
      id: randomUUID(),
      sale: sale.id,
      lines: [{ line: ledger.lines(sale.id)[0].id, qty: 1000 }],
    });
    expect(Database.diagnose(db.file, true).issues).toEqual([]);
  });
});

describe("Restore of an old-version backup", () => {
  it("verifies, restores and migrates a v1 backup, keeping a recovery copy", async () => {
    const dir = temp();
    const svc = new Service(dir);
    open.push(svc.db);
    await svc.execute("demo", { enabled: true });
    open.push(svc.db);
    const marker = svc.ledger.saveProduct({
      sku: "AFTER-1",
      name: "Создан после копии",
    });
    const backupFile = path.join(dir, "from-v1.sqlite");
    fs.copyFileSync(fixture, backupFile);
    expect(Database.diagnose(backupFile)).toEqual({ version: 1, issues: [] });
    const rollback = await svc.restore(backupFile);
    open.push(svc.db);
    expect(
      svc.db.one<{ user_version: number }>("PRAGMA user_version")!.user_version,
    ).toBe(LATEST_VERSION);
    expect(count(svc.db, "documents")).toBe(expected.documents);
    expect(
      svc.db.one("SELECT id FROM products WHERE id=?", marker.id),
    ).toBeUndefined();
    expect(Database.diagnose(rollback).issues).toEqual([]);
    // the product created after the backup still lives in the recovery copy
    const recovered = new Database(rollback, { migrationBackup: false });
    open.push(recovered);
    expect(
      recovered.one("SELECT id FROM products WHERE id=?", marker.id),
    ).toBeDefined();
  });
  it("rejects a backup that is newer than the application", async () => {
    const dir = temp();
    const svc = new Service(dir);
    open.push(svc.db);
    const file = path.join(dir, "future.sqlite");
    await svc.db.backupTo(file);
    const raw = new Database(file, { migrationBackup: false });
    raw.db.exec(`PRAGMA user_version=${LATEST_VERSION + 1}`);
    raw.close();
    await expect(svc.restore(file)).rejects.toThrow("более новой");
  });
});

describe("System module", () => {
  it("reports the schema version, tables and a clean integrity check", async () => {
    const dir = temp();
    const svc = new Service(dir);
    open.push(svc.db);
    const info = (await svc.execute("dbInfo", {})) as DbInfo;
    expect(info).toMatchObject({
      version: LATEST_VERSION,
      latest: LATEST_VERSION,
      kind: "real",
    });
    expect(info.tables.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "documents",
        "lines",
        "movements",
        "balances",
        "audit",
      ]),
    );
    const report = (await svc.execute("integrityCheck", {})) as IntegrityReport;
    expect(report).toMatchObject({
      ok: true,
      version: LATEST_VERSION,
      issues: [],
    });
  });
  it("describes the last migration and its pre-migration copy", async () => {
    const { dir } = copyFixture();
    const svc = new Service(dir);
    open.push(svc.db);
    const info = (await svc.execute("dbInfo", {})) as DbInfo;
    expect(info.lastMigrationBackup).toMatch(
      new RegExp(
        `^pre-migration-v1-to-v${LATEST_VERSION}-.*storeflow\\.sqlite$`,
      ),
    );
    expect(
      svc.db.one<{ details: string }>(
        "SELECT details FROM audit WHERE action='db.migrate'",
      ),
    ).toBeDefined();
  });
  it("finds real problems in the live database without changing it", async () => {
    const { dir, file } = copyFixture();
    new Database(file).close(); // migrate
    const forge = new Database(file, { migrationBackup: false });
    const trigger = forge.one<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE name='documents_immutable'",
    )!.sql;
    forge.run("DROP TRIGGER documents_immutable");
    forge.run(
      "UPDATE documents SET total=total+7 WHERE id=(SELECT id FROM documents LIMIT 1)",
    );
    forge.db.exec(trigger);
    forge.close();
    const before = fs.readFileSync(file);
    const svc = new Service(dir);
    open.push(svc.db);
    const report = (await svc.execute("integrityCheck", {})) as IntegrityReport;
    expect(report.ok).toBe(false);
    expect(report.issues.join(" ")).toContain("Итоги документов базы данных");
    svc.db.close();
    // the diagnosis itself writes nothing to the database file contents beyond WAL bookkeeping
    expect(Database.diagnose(file, true).issues).toHaveLength(1);
    expect(fs.readFileSync(file).length).toBe(before.length);
  });
});
