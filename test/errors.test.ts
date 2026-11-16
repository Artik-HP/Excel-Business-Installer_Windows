import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describeBackups, humanizeDbError, humanizeStartupError } from "../src/core/errors";
import { Service } from "../src/core/service";

const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) s.db.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const setup = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-errors-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  return svc;
};
const messageOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("ожидалась ошибка");
};

describe("Readable database errors", () => {
  it("translates the constraint messages SQLite really produces for a product", () => {
    const svc = setup();
    svc.ledger.saveProduct({ sku: "A-1", name: "Один", barcode: "4006381333931" });
    const sku = messageOf(() => svc.ledger.saveProduct({ sku: "A-1", name: "Дубль" }));
    expect(sku).toContain("UNIQUE constraint failed: products.sku");
    expect(humanizeDbError(sku)).toBe("Артикул (SKU) уже существует");
    const barcode = messageOf(() =>
      svc.ledger.saveProduct({ sku: "A-2", name: "Дубль", barcode: "4006381333931" }),
    );
    expect(humanizeDbError(barcode)).toBe("Штрихкод уже существует");
  });

  it("names a missing supplier before the database has to refuse the link", () => {
    const svc = setup();
    const message = messageOf(() =>
      svc.ledger.saveProduct({
        sku: "S-1",
        name: "С поставщиком",
        supplier: "2467197e-8489-4f17-9fb7-4939cdf0bf94",
      }),
    );
    expect(message).toBe("Поставщик не найден");
    expect(humanizeDbError(message)).toBeNull();
  });

  it.each([
    ["FOREIGN KEY constraint failed", "Связанная запись не найдена"],
    ["NOT NULL constraint failed: stores.name", "Не заполнено обязательное поле «name»"],
    ["CHECK constraint failed: price>=0", "Значение вне допустимого диапазона"],
    ["UNIQUE constraint failed: stores.name", "Такая запись уже существует (поле: name)"],
    ["UNIQUE constraint failed: lines.document, lines.product", "поле: document, product"],
    ["database is locked", "База данных занята"],
  ])("%s", (raw, expected) => {
    expect(humanizeDbError(raw)).toContain(expected);
  });

  it("leaves other messages alone", () => {
    expect(humanizeDbError("Недостаточно товара: Чай")).toBeNull();
    expect(humanizeDbError("")).toBeNull();
  });
});

describe("Readable errors when the database cannot be opened at start", () => {
  const damaged = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-bad-"));
    dirs.push(dir);
    const file = path.join(dir, "storeflow.sqlite");
    const garbage = Buffer.from("это не база данных ".repeat(300));
    fs.writeFileSync(file, garbage);
    return { dir, file, garbage };
  };
  const listing = (dir: string) =>
    fs
      .readdirSync(dir, { recursive: true })
      .map(String)
      .sort();

  it("explains a damaged file with no copies and leaves the file untouched", () => {
    const { dir, file, garbage } = damaged();
    const before = listing(dir);
    // настоящий текст SQLite для повреждённого файла
    const raw = messageOf(() => new Service(dir));
    const text = humanizeStartupError(raw, dir)!;
    expect(text).toContain("повреждён");
    expect(text).toContain("не изменён и не удалён");
    expect(text).toContain("Резервных копий в папке «backups» не найдено");
    expect(text).toContain(dir);
    expect(text).toContain(raw);
    expect(fs.readFileSync(file).equals(garbage)).toBe(true);
    expect(listing(dir)).toEqual(before);
  });

  it("names the copies it finds: how many and the newest one; nothing is created, moved or deleted", () => {
    const { dir, file, garbage } = damaged();
    const backups = path.join(dir, "backups");
    fs.mkdirSync(path.join(backups, "files"), { recursive: true });
    const old = path.join(backups, "storeflow-1000000000000.sqlite");
    const fresh = path.join(backups, "storeflow-2000000000000.sqlite");
    fs.writeFileSync(old, "старая");
    fs.writeFileSync(fresh, "свежая");
    fs.writeFileSync(path.join(backups, "заметка.txt"), "не копия");
    fs.writeFileSync(path.join(backups, "files", "storeflow-3000000000000.sqlite"), "вложенная");
    fs.utimesSync(old, new Date(2026, 0, 5, 10, 0), new Date(2026, 0, 5, 10, 0));
    fs.utimesSync(fresh, new Date(2026, 9, 17, 23, 45), new Date(2026, 9, 17, 23, 45));
    const before = listing(dir);
    const text = humanizeStartupError("file is not a database", dir)!;
    expect(text).toContain("найдено 2");
    expect(text).toContain("storeflow-2000000000000.sqlite");
    expect(text).toContain("2026-10-17 23:45");
    expect(text).not.toContain("Резервных копий в папке «backups» не найдено");
    expect(text).toContain("перенесите файл «storeflow.sqlite»");
    expect(fs.readFileSync(file).equals(garbage)).toBe(true);
    expect(listing(dir)).toEqual(before);
    expect(describeBackups(dir)).toMatchObject({ count: 2, newest: { name: "storeflow-2000000000000.sqlite" } });
  });

  it("finds no copies when the folder is missing or unreadable", () => {
    expect(describeBackups(path.join(os.tmpdir(), "sf-no-such-folder-" + Date.now()))).toEqual({ count: 0, newest: null });
  });

  it("recognises the other damage texts of SQLite", () => {
    for (const raw of ["database disk image is malformed", "malformed database schema (products)", "file is encrypted or is not a database"])
      expect(humanizeStartupError(raw, "C:\\Данные")).toContain("повреждён");
  });

  it("tells about missing access and a full disk, and leaves other messages alone", () => {
    expect(humanizeStartupError("unable to open database file", "C:\\Данные")).toContain("нет доступа");
    expect(humanizeStartupError("attempt to write a readonly database", "C:\\Данные")).toContain("защищён от записи");
    expect(humanizeStartupError("disk I/O error", "C:\\Данные")).toContain("нет доступа");
    expect(humanizeStartupError("database or disk is full", "C:\\Данные")).toContain("Не хватает места");
    expect(humanizeStartupError("что-то совсем другое", "C:\\Данные")).toBeNull();
    expect(humanizeStartupError("Версия базы несовместима с приложением: она создана более новой версией", "C:\\Данные")).toBeNull();
  });
});
