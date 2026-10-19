import { afterEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";

// Выгрузка торговых таблиц в CSV должна следовать настройкам программы (разделитель, кодировка, десятичный
// знак), как отчёты и каталог: иначе русский Excel принимает «12.5» за дату.
const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (svc: Service, a: string, i: unknown = {}, file?: string, files?: string[]): Promise<any> => svc.execute(a as never, i, file, undefined, files) as Promise<any>;
const base = { language: "ru", theme: "light", currency: "UAH", autoBackup: "off" };

async function open() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-trade-csv-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  const file = path.join(dir, "остатки.xlsx");
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet("Остатки");
  ws.addRow(["SKU", "Store", "Stock", "Note"]);
  ws.addRow(["007", "Склад", 12.5, "12.5"]);
  ws.addRow(["008", "Магазин", 0, "=1+1"]);
  ws.addRow(["009", "Магазин", 3, ""]);
  await book.xlsx.writeFile(file);
  const view = await call(svc, "tradeOpen", {}, undefined, [file]);
  return { dir, svc, session: view.session as string, table: view.tables[0].id as string };
}
const exportCsv = async (ctx: Awaited<ReturnType<typeof open>>, name: string) => {
  const out = path.join(ctx.dir, name);
  await call(ctx.svc, "tradeExport", { session: ctx.session, kind: "tables", table: ctx.table }, out);
  return fs.readFileSync(out, "utf8").replace(/^﻿/, "").split("\r\n");
};

describe("выгрузка торговых таблиц в CSV следует настройкам", () => {
  it("по умолчанию («;» и автоматический режим) числа получают запятую, текст остаётся как есть", async () => {
    const ctx = await open();
    const lines = await exportCsv(ctx, "a.csv");
    expect(lines[0]).toBe("SKU;Store;Stock;Note");
    expect(lines[1]).toBe("007;Склад;12,5;12.5"); // число — с запятой, текст «12.5» и артикул «007» не тронуты
    expect(lines[3]).toBe("009;Магазин;3;");
  });

  it("явная точка, запятая-разделитель и TSV", async () => {
    const ctx = await open();
    await call(ctx.svc, "settings", { ...base, csvDelimiter: ";", csvDecimal: "dot" });
    expect((await exportCsv(ctx, "b.csv"))[1]).toBe("007;Склад;12.5;12.5");
    await call(ctx.svc, "settings", { ...base, csvDelimiter: ",", csvDecimal: "comma" });
    expect((await exportCsv(ctx, "c.csv"))[1]).toBe('007,Склад,"12,5",12.5');
    await call(ctx.svc, "settings", { ...base, csvDelimiter: ";", csvDecimal: "auto" });
    expect((await exportCsv(ctx, "d.tsv"))[1]).toBe("007\tСклад\t12.5\t12.5");
  });

  it("формула в ячейке-тексте не превращается в формулу CSV", async () => {
    const ctx = await open();
    const lines = await exportCsv(ctx, "e.csv");
    expect(lines[2].startsWith("008;Магазин;0;")).toBe(true);
    expect(lines[2]).not.toMatch(/;=1\+1$/); // начинается с «=» — нейтрализовано апострофом
  });

  it("кодировка настроек применяется: windows-1251 даёт читаемую кириллицу", async () => {
    const ctx = await open();
    await call(ctx.svc, "settings", { ...base, csvDelimiter: ";", csvEncoding: "windows-1251", csvDecimal: "auto" });
    const out = path.join(ctx.dir, "f.csv");
    await call(ctx.svc, "tradeExport", { session: ctx.session, kind: "tables", table: ctx.table }, out);
    const bytes = fs.readFileSync(out);
    expect(bytes.includes(Buffer.from([0xd1, 0xea, 0xeb, 0xe0, 0xe4]))).toBe(true); // «Склад» в windows-1251
    expect(new TextDecoder("windows-1251").decode(bytes)).toContain("007;Склад;12,5;12.5");
  });
});
