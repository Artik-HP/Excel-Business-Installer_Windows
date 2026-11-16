import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "../src/core/database";

// Сверка профиля до и после обновления (scripts/profile-fingerprint.mjs, план — audit-evidence/20261026-v5-0-0/08-INSTALL-UPGRADE-PLAN.md).
const script = path.resolve(__dirname, "..", "scripts", "profile-fingerprint.mjs");
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
const profile = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-fp-"));
  dirs.push(dir);
  const db = new Database(path.join(dir, "storeflow.sqlite"), { targetVersion: 11 });
  db.run("INSERT INTO settings VALUES('synthetic','kept')");
  db.run("INSERT INTO audit(created,action,entity,details) VALUES('2026-01-01T00:00:00.000Z','test','one','{}')");
  db.close();
  fs.writeFileSync(path.join(dir, "integrations.json"), "{}");
  return dir;
};
const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

describe("profile fingerprint for upgrade checks", () => {
  it("accepts a migration that only adds tables and appends to the audit log", () => {
    const dir = profile();
    const before = path.join(dir, "..", path.basename(dir) + "-before.json");
    dirs.push(before);
    const first = run(dir, "--out", before);
    expect(first.status).toBe(0);
    expect(JSON.parse(fs.readFileSync(before, "utf8")).userVersion).toBe(11);

    const next = new Database(path.join(dir, "storeflow.sqlite"));
    next.run("INSERT INTO audit(created,action,entity,details) VALUES('2026-02-01T00:00:00.000Z','db.migrate','schema','{}')");
    next.close();

    const compared = run(dir, "--compare", before, "--append-only", "audit");
    expect(compared.stdout).toContain("Схема: 11 → ");
    expect(compared.stdout).toContain("только дополнена");
    expect(compared.stdout).toContain("новая таблица «smart_move_runs»");
    expect(compared.status).toBe(0);
    // без разрешения на дополнение журнала та же сверка отказывает
    expect(run(dir, "--compare", before).status).toBe(1);
  });

  it("rejects a rewritten row even in an append-only table, and a changed settings file", () => {
    const dir = profile();
    const before = path.join(dir, "..", path.basename(dir) + "-before2.json");
    dirs.push(before);
    expect(run(dir, "--out", before).status).toBe(0);
    const db = new Database(path.join(dir, "storeflow.sqlite"));
    db.run("UPDATE settings SET value='changed' WHERE key='synthetic'");
    db.close();
    fs.writeFileSync(path.join(dir, "integrations.json"), '{"a":1}');
    // строка settings переписана (число строк прежнее), допускать только рост нельзя: прежние строки обязаны остаться теми же
    const compared = run(dir, "--compare", before, "--append-only", "settings");
    expect(compared.status).toBe(1);
    expect(compared.stdout).toContain("таблица «settings»");
    expect(compared.stdout).not.toContain("только дополнена");
    expect(compared.stdout).toContain("файл integrations.json изменился");
  });

  it("does not change the profile it reads", () => {
    const dir = profile();
    const file = path.join(dir, "storeflow.sqlite");
    const sha = () => fs.readdirSync(dir).sort().map((n) => n + ":" + fs.statSync(path.join(dir, n)).size);
    const state = sha();
    expect(run(dir).status).toBe(0);
    expect(sha()).toEqual(state);
    expect(fs.existsSync(file + "-wal")).toBe(false);
  });
});
