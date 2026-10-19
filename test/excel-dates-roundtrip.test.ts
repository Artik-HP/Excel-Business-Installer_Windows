import { afterEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import * as XLSX from "xlsx";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";
import { excelSerial, nativeDate } from "../src/core/table/cell-values";
import { writeTableFile } from "../src/core/table/formats";
import { excelDays } from "../src/core/table/xlsx-stream";

// Аудит 18.10 (O2): при открытии и сохранении книги редактором даты Excel превращались в текст ISO
// «2026-10-18T00:00:00.000Z» даже без единой правки. Теперь неизменённая дата остаётся датой в своём формате.
const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-dates-rt-"));
  dirs.push(dir);
  const svc = new Service(dir);
  services.push(svc);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const x = (action: string, input: unknown = {}, file?: string): Promise<any> => svc.execute(action as never, input, file) as Promise<any>;
  return { dir, svc, x };
}
const EXPIRY = Date.UTC(2026, 9, 18);
const ARRIVAL = Date.UTC(2026, 8, 1, 14, 30);
async function xlsxSource(dir: string) {
  const file = path.join(dir, "Прайс.xlsx");
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet("Лист1");
  ws.addRow(["Артикул", "Название", "Срок годности", "Цена", "Дата прихода", "Примечание"]);
  ws.addRow(["007", "Молоко", new Date(EXPIRY), 45.5, new Date(ARRIVAL), "2026-10-18T00:00:00.000Z"]);
  ws.addRow(["008", "Кефир", new Date(Date.UTC(2026, 10, 2)), 38, new Date(Date.UTC(2026, 8, 3, 9)), "обычный текст"]);
  ws.getColumn(3).numFmt = "dd.mm.yyyy";
  ws.getColumn(5).numFmt = "dd.mm.yyyy hh:mm";
  await book.xlsx.writeFile(file);
  return file;
}
async function readBack(file: string) {
  const back = new ExcelJS.Workbook();
  await back.xlsx.readFile(file);
  return back.worksheets[0];
}

describe("даты Excel переживают открытие и сохранение книги", () => {
  it("XLSX -> редактор -> XLSX: даты остаются датами с тем же значением и форматом, текст и числа не меняются", async () => {
    const { dir, x } = setup();
    const opened = await x("excelOpenPath", { path: await xlsxSource(dir) }, await xlsxSource(dir));
    // редактор по-прежнему показывает ISO-текст
    expect(opened.sheets[0].rows[0][2]).toBe("2026-10-18T00:00:00.000Z");
    const out = path.join(dir, "out.xlsx");
    await x("excelExportBook", { token: opened.token }, out);
    const ws = await readBack(out);
    const row = ws.getRow(2);
    expect(row.getCell(1).value).toBe("007");
    expect(row.getCell(3).value).toBeInstanceOf(Date);
    expect((row.getCell(3).value as Date).getTime()).toBe(EXPIRY);
    expect(row.getCell(3).numFmt).toBe("dd.mm.yyyy");
    expect(row.getCell(4).value).toBe(45.5);
    expect((row.getCell(5).value as Date).getTime()).toBe(ARRIVAL);
    expect(row.getCell(5).numFmt).toBe("dd.mm.yyyy hh:mm");
    // текст, похожий на дату, остаётся текстом: у него не было исходной даты
    expect(row.getCell(6).value).toBe("2026-10-18T00:00:00.000Z");
  });

  it("исправленная ячейка с датой становится текстом, соседние даты остаются датами", async () => {
    const { dir, x } = setup();
    const file = await xlsxSource(dir);
    const opened = await x("excelOpenPath", { path: file }, file);
    await x("excelEditRange", { token: opened.token, sheet: "Лист1", row: 0, column: 2, values: [["2026-12-31"]] });
    const out = path.join(dir, "out.xlsx");
    await x("excelExportBook", { token: opened.token }, out);
    const ws = await readBack(out);
    expect(ws.getRow(2).getCell(3).value).toBe("2026-12-31");
    expect(ws.getRow(3).getCell(3).value).toBeInstanceOf(Date);
    expect((ws.getRow(2).getCell(5).value as Date).getTime()).toBe(ARRIVAL);
  });

  it("копия листа сохраняет даты", async () => {
    const { dir, x } = setup();
    const file = await xlsxSource(dir);
    const opened = await x("excelOpenPath", { path: file }, file);
    await x("excelSheet", { token: opened.token, sheet: "Лист1", operation: "duplicate", name: "Копия" });
    const out = path.join(dir, "out.xlsx");
    await x("excelExportBook", { token: opened.token }, out);
    const back = new ExcelJS.Workbook();
    await back.xlsx.readFile(out);
    expect(back.worksheets.map((w) => w.name)).toEqual(["Лист1", "Копия"]);
    expect(back.worksheets[1].getRow(2).getCell(3).value).toBeInstanceOf(Date);
    expect((back.worksheets[1].getRow(3).getCell(5).value as Date).getTime()).toBe(Date.UTC(2026, 8, 3, 9));
  });

  it("экспорт листа в XLSX сохраняет даты и работает фильтр по тексту даты", async () => {
    const { dir, x } = setup();
    const file = await xlsxSource(dir);
    const opened = await x("excelOpenPath", { path: file }, file);
    const out = path.join(dir, "filtered.xlsx");
    await x("excelExport", { token: opened.token, sheet: "Лист1", filter: "2026-10-18" }, out);
    const ws = await readBack(out);
    expect(ws.rowCount).toBe(2); // заголовок и одна строка: у обеих строк есть 2026-10-18 только у «007»
    expect(ws.getRow(2).getCell(1).value).toBe("007");
    expect(ws.getRow(2).getCell(3).value).toBeInstanceOf(Date);
    expect(ws.getRow(2).getCell(3).numFmt).toBe("dd.mm.yyyy");
  });

  it.each(["csv", "json", "xml", "tsv"])("экспорт в %s пишет дату ISO-текстом, а не «Sun Oct …»", async (ext) => {
    const { dir, x } = setup();
    const file = await xlsxSource(dir);
    const opened = await x("excelOpenPath", { path: file }, file);
    const out = path.join(dir, "out." + ext);
    await x("excelExport", { token: opened.token, sheet: "Лист1" }, out);
    const text = fs.readFileSync(out, "utf8");
    expect(text).toContain("2026-10-18T00:00:00.000Z");
    expect(text).toContain("2026-09-01T14:30:00.000Z");
    expect(text).not.toMatch(/GMT|Sun |Mon |Tue |Wed |Thu |Fri |Sat /);
  });

  it("ODS: дата записывается датой", async () => {
    const { dir, x } = setup();
    const file = await xlsxSource(dir);
    const opened = await x("excelOpenPath", { path: file }, file);
    const out = path.join(dir, "out.ods");
    await x("excelExportBook", { token: opened.token }, out);
    const book = XLSX.read(fs.readFileSync(out), { type: "buffer", cellDates: true });
    const sheet = book.Sheets[book.SheetNames[0]];
    expect(sheet.C2.v).toBeInstanceOf(Date);
    expect(sheet.C2.t).toBe("d");
    expect(sheet.E2.v).toBeInstanceOf(Date);
    expect(sheet.D2.v).toBe(45.5);
  });

  it.each([
    ["xls", "biff8"],
    ["xlsb", "xlsb"],
  ] as const)("%s -> редактор -> XLSX: даты остаются датами", async (ext, bookType) => {
    const { dir, x } = setup();
    const source = path.join(dir, "book." + ext);
    const ws = XLSX.utils.aoa_to_sheet(
      [
        ["SKU", "Срок", "Цена"],
        ["0007", 46313, 12.5],
      ],
      { UTC: true },
    );
    ws.B2.z = "dd.mm.yyyy";
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, ws, "Данные");
    fs.writeFileSync(source, XLSX.write(book, { type: "buffer", bookType }));
    const opened = await x("excelOpenPath", { path: source }, source);
    expect(opened.sheets[0].rows[0][1]).toBe("2026-10-18T00:00:00.000Z");
    const out = path.join(dir, "out.xlsx");
    await x("excelExportBook", { token: opened.token }, out);
    const result = (await readBack(out)).getRow(2);
    expect(result.getCell(1).value).toBe("0007");
    expect(result.getCell(2).value).toBeInstanceOf(Date);
    expect((result.getCell(2).value as Date).getTime()).toBe(EXPIRY);
    expect(result.getCell(3).value).toBe(12.5);
  });

  it("книга с системой дат 1904 сохраняет те же календарные даты", async () => {
    const { dir, x } = setup();
    const source = path.join(dir, "mac.xlsx");
    const ws = XLSX.utils.aoa_to_sheet([["SKU", "Срок"], ["A", 46313 - 1462]], { UTC: true });
    ws.B2.z = "yyyy-mm-dd";
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, ws, "Данные");
    book.Workbook = { WBProps: { date1904: true } };
    fs.writeFileSync(source, XLSX.write(book, { type: "buffer", bookType: "xlsx" }));
    const opened = await x("excelOpenPath", { path: source }, source);
    expect(opened.sheets[0].rows[0][1]).toBe("2026-10-18T00:00:00.000Z");
    const out = path.join(dir, "out.xlsx");
    await x("excelExportBook", { token: opened.token }, out);
    const cell = (await readBack(out)).getRow(2).getCell(2);
    expect((cell.value as Date).getTime()).toBe(EXPIRY);
    expect(cell.numFmt).toBe("yyyy-mm-dd");
  });
});

describe("серийные номера дат Excel", () => {
  it("запись обратна чтению, включая отсутствующее 29.02.1900 (даты до 01.03.1900 на день меньше)", () => {
    for (const serial of [1, 2, 31, 58, 59, 61, 62, 25569, 46313, 46313.5, 0.5]) {
      const date = new Date(Math.round(excelDays(serial, false) * 86_400_000));
      expect(excelSerial(date)).toBeCloseTo(serial, 6);
    }
  });
});

describe("общий писатель таблиц принимает даты", () => {
  const rows = () => [["007", nativeDate(new Date(EXPIRY), "dd.mm.yyyy"), 12.5, new Date(ARRIVAL)]];
  const headers = ["SKU", "Срок", "Цена", "Приход"];
  it("потоковый XLSX: дата — датой с исходным форматом, без формата — ISO-формат по умолчанию", async () => {
    const { dir } = setup();
    const out = path.join(dir, "stream.xlsx");
    await writeTableFile(out, headers, rows());
    const row = (await readBack(out)).getRow(2);
    expect((row.getCell(2).value as Date).getTime()).toBe(EXPIRY);
    expect(row.getCell(2).numFmt).toBe("dd.mm.yyyy");
    expect((row.getCell(4).value as Date).getTime()).toBe(ARRIVAL);
    expect(row.getCell(4).numFmt).toBe("yyyy-mm-dd hh:mm:ss");
    expect(row.getCell(3).value).toBe(12.5);
  });
  it("ODS: дата — датой", async () => {
    const { dir } = setup();
    const out = path.join(dir, "writer.ods");
    await writeTableFile(out, headers, rows());
    const sheet = XLSX.read(fs.readFileSync(out), { type: "buffer", cellDates: true }).Sheets["StoreFlow"];
    expect((sheet.B2.v as Date).getTime()).toBe(EXPIRY);
    expect((sheet.D2.v as Date).getTime()).toBe(ARRIVAL);
  });
  it("CSV, JSON, SQL, HTML и XML получают ISO-текст", async () => {
    const { dir } = setup();
    for (const ext of ["csv", "json", "sql", "html", "xml"]) {
      const out = path.join(dir, "writer." + ext);
      await writeTableFile(out, headers, rows());
      const text = fs.readFileSync(out, "utf8");
      expect(text, ext).toContain("2026-10-18T00:00:00.000Z");
      expect(text, ext).not.toMatch(/GMT|Sun |Mon /);
    }
  });
});
