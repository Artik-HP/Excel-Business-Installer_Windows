import { describe, it, expect, afterEach } from "vitest";
import { Database } from "../src/core/database";

const open: Database[] = [];
afterEach(() => {
  for (const db of open.splice(0)) {
    try {
      db.close();
    } catch {
      /* already closed */
    }
  }
});
function memory() {
  const db = new Database(":memory:");
  open.push(db);
  db.db.exec(
    "CREATE TABLE t(id INTEGER PRIMARY KEY, a TEXT NOT NULL CHECK(length(a)>0))",
  );
  return db;
}
/** Размер кеша подготовленных запросов (поле закрытое, смотрим только в тесте). */
const cached = (db: Database) =>
  (db as unknown as { statements: Map<string, unknown> }).statements;

describe("Prepared statement cache", () => {
  it("reuses one statement for the same SQL and keeps results per call", () => {
    const db = memory();
    const before = cached(db).size;
    for (let i = 1; i <= 5; i++)
      db.run("INSERT INTO t(id,a) VALUES(?,?)", i, "v" + i);
    expect(cached(db).size).toBe(before + 1);
    expect(db.one<{ a: string }>("SELECT a FROM t WHERE id=?", 3)?.a).toBe(
      "v3",
    );
    expect(db.one<{ a: string }>("SELECT a FROM t WHERE id=?", 5)?.a).toBe(
      "v5",
    );
    expect(db.one("SELECT a FROM t WHERE id=?", 99)).toBeUndefined();
    expect(db.all("SELECT * FROM t")).toHaveLength(5);
  });

  it("stays bounded when SQL text keeps changing and still answers correctly", () => {
    const db = memory();
    for (let i = 0; i < 600; i++)
      expect(db.one<{ n: number }>(`SELECT ${i} AS n`)?.n).toBe(i);
    expect(cached(db).size).toBeLessThanOrEqual(256);
    // Недавний запрос ещё в кеше, вытесненный готовится заново без ошибок.
    expect(cached(db).has("SELECT 599 AS n")).toBe(true);
    expect(db.one<{ n: number }>("SELECT 0 AS n")?.n).toBe(0);
  });

  it("sees a changed schema through a cached SELECT *", () => {
    const db = memory();
    db.run("INSERT INTO t(id,a) VALUES(1,'x')");
    expect(Object.keys(db.one("SELECT * FROM t")!)).toEqual(["id", "a"]);
    db.db.exec("ALTER TABLE t ADD COLUMN b TEXT NOT NULL DEFAULT 'new'");
    expect(db.one("SELECT * FROM t")).toEqual({ id: 1, a: "x", b: "new" });
  });

  it("a failed statement leaves the cached one usable, also after ROLLBACK", () => {
    const db = memory();
    const insert = "INSERT INTO t(id,a) VALUES(?,?)";
    expect(() => db.run(insert, 1, "")).toThrow();
    db.run(insert, 1, "ok");
    expect(() =>
      db.transaction(() => {
        db.run(insert, 2, "inside");
        db.run(insert, 3, "");
      }),
    ).toThrow();
    expect(db.all("SELECT id FROM t")).toEqual([{ id: 1 }]);
    db.run(insert, 2, "after");
    expect(db.all("SELECT id FROM t ORDER BY id")).toEqual([
      { id: 1 },
      { id: 2 },
    ]);
  });

  it("is per connection and cleared on close", () => {
    const first = memory();
    const second = memory();
    first.run("INSERT INTO t(id,a) VALUES(1,'a')");
    second.run("INSERT INTO t(id,a) VALUES(1,'b')");
    expect(cached(first)).not.toBe(cached(second));
    first.close();
    expect(cached(first).size).toBe(0);
    expect(second.one<{ a: string }>("SELECT a FROM t")?.a).toBe("b");
  });
});
