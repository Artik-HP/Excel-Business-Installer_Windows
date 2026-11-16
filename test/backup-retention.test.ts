import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AUTO_BACKUPS_KEPT, Service } from "../src/core/service";

const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) s.db.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

it("keeps the newest automatic backups and never touches other files in the folder", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-retention-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  svc.db.run("INSERT INTO settings VALUES('autoBackup','daily') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  const backups = path.join(dir, "backups");
  fs.mkdirSync(backups);
  const old = Array.from({ length: AUTO_BACKUPS_KEPT + 6 }, (_, i) => `storeflow-${1_700_000_000_000 + i}.sqlite`);
  for (const name of old) fs.writeFileSync(path.join(backups, name), "x");
  // это не автокопии: ручная копия, копия перед восстановлением и перед миграцией, копия демо, чужой файл
  const keep = [
    "before-restore-1700000000000.sqlite",
    "pre-migration-v1-to-v10-2026-01-01T00-00-00-000Z-storeflow.sqlite",
    "demo-1700000000000.sqlite",
    "my-manual-copy.sqlite",
    "storeflow-notes.txt",
    "storeflow-123.sqlite", // слишком короткая метка времени — не наша
  ];
  for (const name of keep) fs.writeFileSync(path.join(backups, name), "x");

  await svc.automaticBackup();

  const files = fs.readdirSync(backups);
  const auto = files.filter((f) => /^storeflow-\d{10,}\.sqlite$/.test(f));
  expect(auto).toHaveLength(AUTO_BACKUPS_KEPT);
  // самые старые удалены, самые новые (и свежая копия) остались
  expect(files).not.toContain(old[0]);
  expect(files).not.toContain(old[5]);
  expect(files).toContain(old[old.length - 1]);
  expect(auto.some((f) => !old.includes(f))).toBe(true);
  for (const name of keep) expect(files).toContain(name);
});

it("does nothing when there are fewer copies than the limit", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-retention2-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  svc.db.run("INSERT INTO settings VALUES('autoBackup','daily') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  const backups = path.join(dir, "backups");
  fs.mkdirSync(backups);
  fs.writeFileSync(path.join(backups, "storeflow-1700000000000.sqlite"), "x");
  await svc.automaticBackup();
  expect(fs.readdirSync(backups).filter((f) => f.startsWith("storeflow-"))).toHaveLength(2);
});
