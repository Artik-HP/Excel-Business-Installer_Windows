import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  csvLine,
  parseDecimalSetting,
  parseCsv,
  resolveDecimal,
} from "../src/core/table/csv";
import { writeTableFile } from "../src/core/table/formats";
import { scaled } from "../src/core/numbers";
import { Service } from "../src/core/service";

// Регрессия независимого аудита 18.10.2026: CSV с «;» (формат русского Excel) писал дроби через точку,
// и Excel читал «10.5» как дату или текст.
describe("выбор десятичного разделителя", () => {
  it("автоматически: запятая только при «;», иначе точка", () => {
    expect(resolveDecimal("auto", ";")).toBe(",");
    expect(resolveDecimal(undefined, ";")).toBe(",");
    expect(resolveDecimal("auto", ",")).toBe(".");
    expect(resolveDecimal("auto", "|")).toBe(".");
    expect(resolveDecimal("auto", "\t")).toBe(".");
  });
  it("явный выбор сильнее разделителя", () => {
    expect(resolveDecimal("comma", ",")).toBe(",");
    expect(resolveDecimal("comma", "\t")).toBe(",");
    expect(resolveDecimal("dot", ";")).toBe(".");
  });
  it("неизвестное значение настройки — «автоматически»", () => {
    expect(parseDecimalSetting("comma")).toBe("comma");
    expect(parseDecimalSetting("dot")).toBe("dot");
    expect(parseDecimalSetting("auto")).toBe("auto");
    expect(parseDecimalSetting(undefined)).toBe("auto");
    expect(parseDecimalSetting(",")).toBe("auto");
    expect(parseDecimalSetting(null)).toBe("auto");
  });
});

describe("запись чисел в строку CSV", () => {
  const comma = (cells: (string | number | boolean | null | undefined)[], delimiter = ";") =>
    csvLine(cells, delimiter, true, ",");
  it.each([
    [120.5, "120,5"],
    [0.75, "0,75"],
    [-15.25, "-15,25"],
    [1000.99, "1000,99"],
    [0, "0"],
    [10, "10"],
    [90071992547.4, "90071992547,4"],
    [1.5e-7, "1,5e-7"],
  ])("число %s записывается как %s", (value, expected) => {
    expect(comma([value])).toBe(expected);
  });
  it("точка остаётся по умолчанию и при явном выборе точки", () => {
    expect(csvLine([120.5, 0.75], ";", true)).toBe("120.5;0.75");
    expect(csvLine([120.5], ";", true, ".")).toBe("120.5");
  });
  it("пустые значения не становятся нулями", () => {
    expect(comma([null, undefined, "", 1.5])).toBe(";;;1,5");
  });
  it("строки не меняются: артикулы, названия и идентификаторы с точками остаются как есть", () => {
    expect(comma(["12.5", "1.2.3", "Чай 0.5 л", "SKU-1.0", 12.5])).toBe("12.5;1.2.3;Чай 0.5 л;SKU-1.0;12,5");
    expect(comma(["007", 7.5])).toBe("007;7,5");
  });
  it("защита от формул не ослаблена: отрицательные числа остаются числами, текст с «=» обезвреживается", () => {
    expect(comma([-5.5])).toBe("-5,5");
    expect(comma(["=1+1", "+7", "@cmd"])).toBe("'=1+1;+7;'@cmd"); // «+7» — число-текст, прежнее правило его не трогает
    expect(comma(["-15.25"])).toBe("-15.25"); // текст, похожий на число, остаётся текстом без замены разделителя
  });
  it("запятая в числе не ломает столбцы: при разделителе-запятой число берётся в кавычки", () => {
    expect(csvLine([120.5, "a"], ",", true, ",")).toBe('"120,5",a');
    expect(csvLine([120.5, "a"], ";", true, ",")).toBe("120,5;a");
  });
  it("кавычки, переносы и пробелы по краям экранируются как раньше", () => {
    expect(comma(['он сказал "да"', "две\nстроки", " край", 2.5])).toBe('"он сказал ""да""";"две\nстроки";" край";2,5');
  });
});

describe("файлы CSV, TSV и TXT и повторный разбор", () => {
  const dirs: string[] = [];
  const services: Service[] = [];
  afterEach(() => {
    for (const s of services.splice(0)) {
      s.workflow.dispose();
      s.db.close();
    }
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  const temp = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-csvdec-"));
    dirs.push(dir);
    return dir;
  };
  const rows = [
    ["Молоко", 120.5, 10],
    ["Хлеб", 0.75, 0],
    ["Возврат", -15.25, 2.5],
    ["Набор", 1000.99, 1],
    ["Крупа", 90071992547.4, 1e-3],
  ];

  it("писатель CSV/TSV учитывает параметр, а TSV всегда разделён табуляцией", async () => {
    const dir = temp();
    const defaults = { delimiter: ";", encoding: "utf-8" as const, bom: false };
    const csv = path.join(dir, "a.csv");
    await writeTableFile(csv, ["Товар", "Цена", "Количество"], rows, { ...defaults, decimal: "," });
    expect(fs.readFileSync(csv, "utf8").split("\r\n")[1]).toBe("Молоко;120,5;10");
    const tsv = path.join(dir, "a.tsv");
    await writeTableFile(tsv, ["Товар", "Цена"], [["Молоко", 120.5]], { ...defaults, decimal: "." });
    // настройка разделителя CSV («;») не превращает TSV в файл с точкой с запятой
    expect(fs.readFileSync(tsv, "utf8").split("\r\n")[1]).toBe("Молоко\t120.5");
  });

  it("значения сохраняются при выгрузке и повторном чтении, в том числе с суммами в копейках", async () => {
    const dir = temp();
    const file = path.join(dir, "back.csv");
    await writeTableFile(file, ["Товар", "Цена", "Количество"], rows, { delimiter: ";", encoding: "utf-8", bom: false, decimal: "," });
    const parsed = parseCsv(fs.readFileSync(file, "utf8"), ";");
    const body = parsed.slice(1);
    expect(body.map((r) => r[0])).toEqual(rows.map((r) => r[0]));
    // деньги: «120,5» → 12050 копеек, «-15,25» отрицательное число читается как есть
    expect(scaled(body[0][1], 2)).toBe(12050);
    expect(scaled(body[1][1], 2)).toBe(75);
    expect(scaled(body[3][1], 2)).toBe(100099);
    expect(Number(body[2][1].replace(",", "."))).toBe(-15.25);
    expect(Number(body[4][1].replace(",", "."))).toBe(90071992547.4);
    expect(Number(body[4][2].replace(",", "."))).toBe(0.001);
  });

  it("служба: настройка применяется к выгрузкам, сохраняется после перезапуска и совместима со старыми базами", async () => {
    const dir = temp();
    const first = new Service(dir);
    services.push(first);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const call = (svc: Service, a: string, i: unknown = {}, file?: string): Promise<any> => svc.execute(a as never, i, file) as Promise<any>;
    const store = await call(first, "storeSave", { name: "Магазин" });
    const product = await call(first, "productSave", { sku: "D-1", name: "Товар", price: 19990, cost: 12050, unit: "kg" });
    await call(first, "post", { id: randomUUID(), kind: "receipt", store: store.id, lines: [{ product: product.id, qty: 2500, price: 12050 }] });
    const base = { language: "ru", theme: "light", currency: "UAH", autoBackup: "off" };
    const catalog = async (svc: Service, name: string) => {
      const file = path.join(dir, name);
      await call(svc, "export", { report: "catalog" }, file);
      return fs.readFileSync(file, "utf8").replace(/^﻿/, "").split("\r\n")[1];
    };
    // старая база без настройки: «авто» → запятая при «;»
    expect((await call(first, "snapshot", {})).settings.csvDecimal).toBeUndefined();
    expect(await catalog(first, "a.csv")).toBe("D-1;Товар;;;kg;120,5;199,9;0;1;0;;0;0;0;0;;");
    // явная точка
    await call(first, "settings", { ...base, csvDelimiter: ";", csvDecimal: "dot" });
    expect(await catalog(first, "b.csv")).toBe("D-1;Товар;;;kg;120.5;199.9;0;1;0;;0;0;0;0;;");
    // автоматический режим с запятой как разделителем столбцов: числа с точкой
    await call(first, "settings", { ...base, csvDelimiter: ",", csvDecimal: "auto" });
    expect(await catalog(first, "c.csv")).toBe("D-1,Товар,,,kg,120.5,199.9,0,1,0,,0,0,0,0,,");
    // явная запятая при разделителе «,»: числа берутся в кавычки
    await call(first, "settings", { ...base, csvDelimiter: ",", csvDecimal: "comma" });
    expect(await catalog(first, "d.csv")).toBe('D-1,Товар,,,kg,"120,5","199,9",0,1,0,,0,0,0,0,,');
    // TSV: табуляция, автоматически — точка; явная запятая действует и здесь
    await call(first, "settings", { ...base, csvDelimiter: ";", csvDecimal: "auto" });
    expect(await catalog(first, "e.tsv")).toBe("D-1\tТовар\t\t\tkg\t120.5\t199.9\t0\t1\t0\t\t0\t0\t0\t0\t\t");
    await call(first, "settings", { ...base, csvDelimiter: ";", csvDecimal: "comma" });
    expect(await catalog(first, "f.tsv")).toBe("D-1\tТовар\t\t\tkg\t120,5\t199,9\t0\t1\t0\t\t0\t0\t0\t0\t\t");
    // перезапуск: настройка читается из базы
    first.workflow.dispose();
    first.db.close();
    services.splice(0);
    const second = new Service(dir);
    services.push(second);
    expect((await call(second, "snapshot", {})).settings.csvDecimal).toBe("comma");
    expect(second.excel.decimalSetting).toBe("comma");
    expect(await catalog(second, "g.csv")).toBe("D-1;Товар;;;kg;120,5;199,9;0;1;0;;0;0;0;0;;");
    // значение вне перечня схема отвергает
    await expect(call(second, "settings", { ...base, csvDecimal: "," })).rejects.toThrow();
  });
});
