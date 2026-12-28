import { unitDirectory } from "./unit-directory";
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { replaceFile, replaceFileSync, writeFileAtomicSync } from "../src/core/atomic-file";
import { humanizeDbError, humanizeFileError } from "../src/core/errors";
import { localDay } from "../src/core/local-day";
import { saveDiagnosticReport } from "../src/core/diagnostics";
import { assertConnectionFile } from "../src/core/connections/paths";
import { Service } from "../src/core/service";
import { createTableWriter } from "../src/core/table/formats";
import { BackupCenter } from "../src/core/backup-center";
import { BackgroundSettings } from "../src/core/background";
import { backupPolicy } from "../src/shared/backups";
import { fileName } from "../src/core/documents/builders";
import type { DocModel } from "../src/shared/documents";

const services: Service[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
});
const setup = () => {
  const dir = unitDirectory("sf-rel-");
  const svc = new Service(path.join(dir, "p"));
  services.push(svc);
  return { dir, svc };
};
const refusal = (code: string) => Object.assign(new Error(code + ": operation not permitted, rename"), { code });
const UUID = "2467197e-8489-4f17-9fb7-4939cdf0bf94";

describe("Replacing a file that another program holds for a moment", () => {
  it("retries the rename and keeps the new content", async () => {
    const dir = unitDirectory("sf-rel-");
    const file = path.join(dir, "settings.json");
    fs.writeFileSync(file, "old");
    const rename = vi.spyOn(fs, "renameSync");
    for (let i = 0; i < 2; i++) rename.mockImplementationOnce(() => { throw refusal("EPERM"); });
    writeFileAtomicSync(file, "new");
    expect(rename).toHaveBeenCalledTimes(3);
    expect(fs.readFileSync(file, "utf8")).toBe("new");
    fs.writeFileSync(file + ".next", "async");
    await replaceFile(file + ".next", file);
    expect(fs.readFileSync(file, "utf8")).toBe("async");
    expect(fs.readdirSync(dir)).toEqual(["settings.json"]);
  });
  it("gives up after five attempts, keeps the previous file and leaves no temporary one", () => {
    const dir = unitDirectory("sf-rel-");
    const file = path.join(dir, "settings.json");
    fs.writeFileSync(file, "old");
    const rename = vi.spyOn(fs, "renameSync").mockImplementation(() => { throw refusal("EBUSY"); });
    expect(() => writeFileAtomicSync(file, "new")).toThrow("EBUSY");
    expect(rename).toHaveBeenCalledTimes(5);
    expect(fs.readFileSync(file, "utf8")).toBe("old");
    expect(fs.readdirSync(dir)).toEqual(["settings.json"]);
  });
  it("does not repeat an error that waiting cannot fix", () => {
    const dir = unitDirectory("sf-rel-");
    const rename = vi.spyOn(fs, "renameSync");
    expect(() => replaceFileSync(path.join(dir, "absent"), path.join(dir, "x"))).toThrow("ENOENT");
    expect(rename).toHaveBeenCalledTimes(1);
  });
});

describe("A disk failure while writing a table", () => {
  it.each(["csv", "tsv", "json", "xml", "html", "sql", "xlsx"])(
    "%s: an ordinary error instead of a crash or an endless wait",
    async (ext) => {
      const file = path.join(unitDirectory("sf-rel-"), "нет такой папки", "отчёт." + ext);
      const write = async () => {
        const writer = await createTableWriter(file, ["Код", "Название"]);
        try {
          for (let i = 0; i < 5000; i++) await writer.write([String(i), "x".repeat(40)]);
          await writer.close();
        } catch (e) {
          await writer.abort();
          throw e;
        }
      };
      await expect(write()).rejects.toThrow("ENOENT");
    },
    20_000,
  );
});

describe("Database failures", () => {
  it("reports the real cause when SQLite has already cancelled the transaction", async () => {
    const { svc } = setup();
    const insert = "INSERT OR ROLLBACK INTO settings VALUES('sample','1')";
    svc.db.run(insert);
    expect(() => svc.db.transaction(() => svc.db.run(insert))).toThrow("UNIQUE constraint failed");
    await expect(svc.db.transactionAsync(async () => svc.db.run(insert))).rejects.toThrow("UNIQUE constraint failed");
    // соединение осталось рабочим
    svc.db.transaction(() => svc.db.run("UPDATE settings SET value='2' WHERE key='sample'"));
    expect(svc.db.one<{ value: string }>("SELECT value FROM settings WHERE key='sample'")?.value).toBe("2");
  });
  it.each([
    ["database or disk is full", "Недостаточно места на диске"],
    ["disk I/O error", "Ошибка чтения или записи на диск"],
    ["attempt to write a readonly database", "только для чтения"],
  ])("explains «%s»", (raw, text) => expect(humanizeDbError(raw)).toContain(text));
  it.each([
    [`ENOSPC: no space left on device, open 'C:\\Обмен\\отчёт.csv.${UUID}.tmp'`, "«отчёт.csv»"],
    [`EBUSY: resource busy or locked, rename 'C:\\Обмен\\отчёт.csv.${UUID}.tmp' -> 'C:\\Обмен\\отчёт.csv'`, "«отчёт.csv»"],
  ])("names the user's file, not the temporary one: %s", (raw, name) => {
    const text = humanizeFileError(raw)!;
    expect(text).toContain(name);
    expect(text).not.toContain(UUID);
  });
  it("keeps the demo database open when its file cannot be replaced", async () => {
    const { svc } = setup();
    await svc.execute("demo", { enabled: true });
    vi.spyOn(fs, "renameSync").mockImplementation(() => { throw refusal("EBUSY"); });
    await expect(svc.execute("demoReset", {})).rejects.toThrow("занят другой программой");
    vi.restoreAllMocks();
    expect(svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM products")!.n).toBeGreaterThan(0);
  });
});

describe("Restoring the database while another program holds a file", () => {
  const products = (svc: Service) => svc.db.one<{ n: number }>("SELECT COUNT(*) n FROM products")!.n;
  async function copied() {
    const c = setup();
    const add = (sku: string) => c.svc.ledger.saveProduct({ sku, name: sku, cost: 100, price: 200 });
    add("A");
    const copy = path.join(c.dir, "копия.sqlite");
    await c.svc.db.backupTo(copy);
    add("B");
    return { ...c, copy };
  }
  const real = fs.renameSync;
  it("waits for a file that is held for a moment", async () => {
    const { svc, copy } = await copied();
    let refused = 0;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(from).includes(".restore-") && refused++ < 2) throw refusal("EPERM");
      real(from, to);
    });
    await svc.restore(copy);
    expect(refused).toBe(3);
    expect(products(svc)).toBe(1);
  });
  it("keeps the current database in place when neither file can be renamed", async () => {
    const { svc, copy } = await copied();
    const file = svc.db.file;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (/\.restore-|\.previous-/.test(String(from))) throw refusal("EPERM");
      real(from, to);
    });
    await expect(svc.restore(copy)).rejects.toThrow("EPERM");
    vi.restoreAllMocks();
    expect(fs.existsSync(file)).toBe(true);
    expect(products(svc)).toBe(2);
  });
});

describe("A temporary folder that cannot be removed yet", () => {
  const hold = (name: string) => {
    const remove = fs.rmSync;
    vi.spyOn(fs, "rmSync").mockImplementation((target, options) => {
      if (String(target).includes(name)) throw refusal("EBUSY");
      remove(target, options);
    });
  };
  it("does not turn a finished recovery into a failure or block the next copy", async () => {
    const { svc } = setup();
    const center = new BackupCenter(svc, {});
    const entry = await center.create();
    const preview = await center.preview(entry.id);
    hold(".verify-");
    expect((await center.restore(preview.token, ["database"], true)).restored).toEqual(["database"]);
    expect((await center.create()).bytes).toBeGreaterThan(0);
  });
  it("does not lose the background start setting after Windows accepted the task", async () => {
    const settings = new BackgroundSettings(unitDirectory("sf-rel-"), "C:\\Apps\\StoreFlow.exe", true, async (exe) => (exe === "whoami.exe" ? "DOMAIN\\Test" : "OK"));
    hold("storeflow-task-");
    await settings.set(true);
    expect(settings.enabled).toBe(true);
  });
});

describe("Automatic backups", () => {
  it("continues recovery points after the computer clock was ahead and then corrected", async () => {
    const { svc } = setup();
    let now = Date.UTC(2030, 0, 1);
    const center = new BackupCenter(svc, { now: () => now });
    center.policy(backupPolicy.parse({ enabled: true }));
    expect(await center.automatic()).not.toBeNull();
    now = Date.UTC(2026, 0, 1);
    expect(await center.automatic()).not.toBeNull();
    now += 60_000;
    expect(await center.automatic()).toBeNull();
  });
  it("still makes the daily copy when a recovery point fails, and reports the failure", async () => {
    const { svc } = setup();
    svc.db.run("INSERT INTO settings VALUES('autoBackup','daily') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
    vi.spyOn(svc.backupCenter, "automatic").mockRejectedValue(new Error("synthetic ENOSPC"));
    await expect(svc.automaticBackup()).rejects.toThrow("synthetic ENOSPC");
    expect(fs.readdirSync(path.join(svc.directory, "backups")).filter((f) => /^storeflow-\d+\.sqlite$/.test(f))).toHaveLength(1);
    expect(svc.db.one<{ value: string }>("SELECT value FROM settings WHERE key='lastAutoBackup'")?.value).toBe(localDay());
  });
  it("lists existing copies even when the schedule settings are damaged", async () => {
    const { svc } = setup();
    const center = new BackupCenter(svc, {});
    const before = center.list().items.length;
    fs.writeFileSync(path.join(svc.directory, "backup-policy.json"), "{broken");
    const list = center.list();
    expect(list.items).toHaveLength(before);
    expect(list.policy).toEqual(backupPolicy.parse({}));
    expect(list.lastError).toContain("повреждены");
  });
});

describe("Saving the diagnostic report", () => {
  const report = { format: "storeflow-diagnostics/1" };
  const saved = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
  it("creates a new file in any folder and replaces an earlier report", async () => {
    const data = unitDirectory("sf-rel-");
    const outside = path.join(unitDirectory("sf-rel-"), "отчёт.json");
    await saveDiagnosticReport(outside, data, { old: true });
    await saveDiagnosticReport(outside, data, report);
    expect(saved(outside)).toEqual(report);
    const inside = path.join(data, "diagnostics.json");
    await saveDiagnosticReport(inside, data, report);
    expect(saved(inside)).toEqual(report);
  });
  it.runIf(process.platform === "win32")("accepts a path that is not a plain local drive path, such as a network folder", async () => {
    const data = unitDirectory("sf-rel-");
    const file = "\\\\?\\" + path.join(unitDirectory("sf-rel-"), "отчёт.json");
    await expect(assertConnectionFile(file, data)).rejects.toThrow("обычный локальный файл");
    for (let i = 0; i < 2; i++) await saveDiagnosticReport(file, data, report);
    expect(saved(file)).toEqual(report);
  });
  it("never replaces settings or the database in the data folder, also through a junction", async () => {
    const data = unitDirectory("sf-rel-");
    const alias = path.join(unitDirectory("sf-rel-"), "alias");
    fs.symlinkSync(data, alias, process.platform === "win32" ? "junction" : "dir");
    for (const name of ["users.json", "storeflow.sqlite"]) {
      fs.writeFileSync(path.join(data, name), "live");
      for (const folder of [data, alias])
        await expect(saveDiagnosticReport(path.join(folder, name), data, report)).rejects.toThrow("Каталог данных StoreFlow защищён");
      expect(fs.readFileSync(path.join(data, name), "utf8")).toBe("live");
    }
    fs.unlinkSync(alias);
  });
});
describe("Local calendar day", () => {
  it("does not slip to yesterday just after midnight", () => {
    // 00:30 по местному времени восточнее Гринвича: по UTC ещё 2 ноября. Не зависит от пояса компьютера.
    const night = Object.assign(new Date(Date.UTC(2026, 10, 2, 22, 30)), { getFullYear: () => 2026, getMonth: () => 10, getDate: () => 3 });
    expect(localDay(night)).toBe("2026-11-03");
    expect(fileName({ title: "Прайс", number: "" } as DocModel, night)).toContain("2026-11-03");
  });
});

describe("Changing prices in a copy of a table", () => {
  const open = async (rows: (string | number)[][]) => {
    const { dir, svc } = setup();
    const file = path.join(dir, "цены.xlsx");
    await svc.excel.write(file, ["SKU", "Название", "Цена"], rows);
    const preview = await svc.excel.open(file);
    return (filter = "") =>
      svc.excel.transform({
        token: preview.token,
        sheet: preview.sheets[0].name,
        filter,
        deduplicate: false,
        priceColumn: "Цена",
        pricePercent: 10,
      });
  };
  it("leaves an empty price empty and returns numbers", async () => {
    const transform = await open([["A", "Чай", "1.25"], ["B", "Кофе", ""], ["C", "Сок", 2]]);
    expect(transform().rows.map((r) => r[2])).toEqual([1.38, "", 2.2]);
  });
  it("names the row of the source file with a wrong price, also after filtering", async () => {
    const transform = await open([["A", "Чай", "1.25"], ["B", "Кофе", "по запросу"]]);
    expect(() => transform()).toThrow("Строка 3: цена «по запросу» не распознана");
    expect(() => transform("Кофе")).toThrow("Строка 3:");
    expect(transform("Чай").rows).toEqual([["A", "Чай", 1.38]]);
  });
});
