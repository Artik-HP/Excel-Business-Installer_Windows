import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

// Сбой посреди записи копии (диск заполнен, флешку вынули): SQLite успевает записать часть страниц и бросает ошибку.
const failing = vi.hoisted(() => ({ on: false }));
vi.mock("node:sqlite", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:sqlite")>();
  const nodeFs = await import("node:fs");
  return {
    ...real,
    backup: (...args: Parameters<typeof real.backup>) => {
      if (!failing.on) return real.backup(...args);
      nodeFs.writeFileSync(String(args[1]), "SQLite format 3\u0000 partial pages");
      return Promise.reject(new Error("database or disk is full"));
    },
  };
});
const { Service } = await import("../src/core/service");
const { Database } = await import("../src/core/database");

let dir = "";
let svc: InstanceType<typeof Service>;
afterEach(() => {
  failing.on = false;
  if (!dir) return;
  svc.workflow.dispose();
  svc.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
  dir = "";
});
function setup() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-backup-atomic-"));
  svc = new Service(path.join(dir, "data"));
  const store = svc.ledger.saveStore({ name: "Точка", address: "", contact: "", active: true });
  const tea = svc.ledger.saveProduct({ sku: "T-1", name: "Чай", cost: 1000, price: 2000 });
  svc.ledger.post({
    id: randomUUID(),
    kind: "receipt",
    store: store.id,
    lines: [{ product: tea.id, qty: 5000, price: 1000 }],
  });
  return { store, tea };
}

it("a failed backup over an existing backup file keeps the previous backup intact and leaves no partial file", async () => {
  setup();
  const target = path.join(dir, "копия.sqlite");
  await svc.execute("backup", {}, target);
  const before = fs.readFileSync(target);
  expect(() => Database.verify(target)).not.toThrow();
  failing.on = true;
  // пользователь выбрал в диалоге то же имя («заменить»), а запись сорвалась
  await expect(svc.execute("backup", {}, target)).rejects.toThrow(/Недостаточно места на диске/);
  failing.on = false;
  expect(fs.readFileSync(target).equals(before)).toBe(true);
  expect(() => Database.verify(target)).not.toThrow();
  expect(fs.readdirSync(dir).filter((n) => n.startsWith("копия.sqlite"))).toEqual(["копия.sqlite"]);
});

it("a failed backup to a new name leaves no file that looks like a backup", async () => {
  setup();
  failing.on = true;
  const target = path.join(dir, "новая.sqlite");
  await expect(svc.execute("backup", {}, target)).rejects.toThrow(/Недостаточно места на диске/);
  expect(fs.readdirSync(dir).filter((n) => n.startsWith("новая.sqlite"))).toEqual([]);
});

it("a successful backup is a single checked file without temporary or journal files next to it", async () => {
  setup();
  const target = path.join(dir, "ok.sqlite");
  await svc.execute("backup", {}, target);
  expect(() => Database.verify(target)).not.toThrow();
  expect(fs.readdirSync(dir).filter((n) => n.startsWith("ok.sqlite"))).toEqual(["ok.sqlite"]);
});
