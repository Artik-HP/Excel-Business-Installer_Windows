import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { humanizeDbError } from "../src/core/errors";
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
