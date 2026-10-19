import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { humanizeDbError, humanizeFileError } from "../src/core/errors";
import { friendlyReadError } from "../src/core/table/read-errors";
import { readTableFile } from "../src/core/table/formats";
import { Service } from "../src/core/service";

// Аудит 19.10: файл, открытый в Excel, и отсутствующий файл показывались как «файл повреждён», а при записи —
// сырым английским текстом с полными путями («EBUSY: resource busy or locked, copyfile …»).
describe("системные ошибки файлов по-русски", () => {
  it("файл занят: называется файл пользователя, а не временный и не копия", () => {
    const text = humanizeFileError(
      "EBUSY: resource busy or locked, copyfile 'C:\\Users\\a\\Прайс.xlsx' -> 'C:\\Users\\a\\app\\backups\\files\\1-Прайс.xlsx'",
    );
    expect(text).toContain("«Прайс.xlsx»");
    expect(text).toContain("занят другой программой");
    expect(text).toContain("данные не изменены");
    expect(text).not.toContain("backups");
    expect(text).not.toContain("C:\\");
  });

  it("переименование временного файла в результат: называется результат", () => {
    const text = humanizeFileError(
      "EPERM: operation not permitted, rename 'D:\\out\\Остатки.xlsx.3f2a.tmp' -> 'D:\\out\\Остатки.xlsx'",
    );
    expect(text).toContain("«Остатки.xlsx»");
    expect(text).not.toContain(".tmp");
    expect(text).toMatch(/Нет доступа/);
  });

  it.each([
    ["ENOENT: no such file or directory, stat 'D:\\Проекты\\missing.csv'", /«missing\.csv».*не найдены/],
    ["EACCES: permission denied, open 'C:\\Windows\\x.csv'", /Нет доступа к файлу «x\.csv»/],
    ["ENOSPC: no space left on device, write", /Недостаточно места на диске/],
    ["EISDIR: illegal operation on a directory, read 'C:\\data'", /папка, а не файл/],
    ["ENOTDIR: not a directory, open 'C:\\a.csv\\b'", /не на папку/],
    ["EMFILE: too many open files, open 'x'", /Слишком много одновременно открытых файлов/],
    ["ENAMETOOLONG: name too long, open 'C:\\verylong'", /Слишком длинный путь/],
    ["EROFS: read-only file system, open 'E:\\a.csv'", /только для чтения/],
    ["EEXIST: file already exists, mkdir 'C:\\out'", /уже существует/],
    ["EIO: i/o error, read", /Ошибка чтения или записи диска/],
  ])("%s", (message, expected) => {
    expect(humanizeFileError(message)).toMatch(expected);
  });

  it("чужие и обычные сообщения не трогаются", () => {
    expect(humanizeFileError("Недостаточно товара")).toBeNull();
    expect(humanizeFileError("EXDEV: cross-device link not permitted, rename 'a' -> 'b'")).toBeNull();
    expect(humanizeFileError("something EBUSY inside")).toBeNull();
    expect(humanizeFileError("")).toBeNull();
  });

  it("общий переводчик ошибок учитывает и базу, и файлы", () => {
    expect(humanizeDbError("UNIQUE constraint failed: products.sku")).toBe("Артикул (SKU) уже существует");
    expect(humanizeDbError("EBUSY: resource busy or locked, open 'C:\\x\\book.csv'")).toContain("«book.csv»");
    expect(humanizeDbError("Обычное русское сообщение")).toBeNull();
  });
});

describe("чтение таблицы: причина названа верно", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  it("отсутствующий файл — «не найдены», а не «повреждён»", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-ferr-"));
    dirs.push(dir);
    await expect(readTableFile(path.join(dir, "нет-такого.csv"))).rejects.toThrow(/«нет-такого\.csv».*не найдены/);
    await expect(readTableFile(path.join(dir, "нет-такого.csv"))).rejects.not.toThrow(/повреждён/);
  });
  it("кириллический путь в сообщении Node не выдаёт его за «нашу» русскую ошибку", () => {
    const error = Object.assign(new Error("ENOENT: no such file or directory, stat 'D:\\Проекты\\a.csv'"), { code: "ENOENT" });
    const friendly = friendlyReadError(error, "D:\\Проекты\\a.csv");
    expect(friendly.message).toMatch(/не найдены/);
    expect(friendly.message).not.toContain("stat");
    expect((friendly.cause as Error).message).toContain("ENOENT");
  });
  it("настоящий повреждённый файл по-прежнему называется повреждённым", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-ferr-"));
    dirs.push(dir);
    const file = path.join(dir, "broken.xlsx");
    fs.writeFileSync(file, Buffer.from(Array.from({ length: 500 }, (_, i) => (i * 31) % 256)));
    await expect(readTableFile(file)).rejects.toThrow(/Повреждённый|повреждён/);
  });
  it("собственные русские ошибки проходят как есть", () => {
    const own = new Error("Лимит редактора: 50 000 строк");
    expect(friendlyReadError(own)).toBe(own);
  });
});

describe("запись в занятый файл через службу", () => {
  it("выгрузка отчёта в файл, открытый в Excel, объясняет причину и не оставляет временных файлов", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-ferr-"));
    const svc = new Service(dir);
    try {
      const target = path.join(dir, "Остатки.csv");
      fs.writeFileSync(target, "прежнее содержимое");
      const spy = vi.spyOn(fsp, "rename").mockImplementation(async (from) => {
        throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${String(from)}' -> '${target}'`), { code: "EBUSY" });
      });
      await expect(svc.execute("export", { report: "catalog" }, target)).rejects.toThrow(/Файл «Остатки\.csv» занят другой программой/);
      spy.mockRestore();
      expect(fs.readFileSync(target, "utf8")).toBe("прежнее содержимое");
      expect(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    } finally {
      vi.restoreAllMocks();
      svc.workflow.dispose();
      svc.db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
