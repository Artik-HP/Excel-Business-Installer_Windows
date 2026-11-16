import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import * as XLSX from "xlsx";
import { friendlyReadError } from "../src/core/table/read-errors";
import { openRowStream, readTableFile } from "../src/core/table/formats";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "sf-read-errors-"));
  dirs.push(d);
  return d;
};

describe("Damaged files give a readable message", () => {
  it("wraps foreign (English) errors and leaves our own Russian ones alone", () => {
    const wrapped = friendlyReadError(new TypeError("Cannot read properties of undefined"), "C:\\x\\book.xls");
    expect(wrapped.message).toContain("«book.xls»");
    expect(wrapped.message).toContain("повреждён");
    expect(wrapped.message).toContain("Cannot read properties");
    const ours = new Error("Лист не найден");
    expect(friendlyReadError(ours)).toBe(ours);
    expect(friendlyReadError("boom").message).toContain("boom");
  });

  it("a truncated XLSX is reported as a damaged file, not as a library error", async () => {
    const dir = temp();
    const file = path.join(dir, "book.xlsx");
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet("Data");
    sheet.addRow(["SKU", "Name"]);
    for (let i = 0; i < 50; i++) sheet.addRow([`S${i}`, `Товар ${i}`]);
    await wb.xlsx.writeFile(file);
    const bytes = fs.readFileSync(file);
    fs.writeFileSync(file, bytes.subarray(0, Math.floor(bytes.length / 2)));
    const error = await readTableFile(file).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/[А-Яа-я]/);
    expect((error as Error).message).not.toMatch(/^(Cannot|TypeError|The encoded)/);
  });

  it("damaged XLS, ODS and XML are reported in Russian too", async () => {
    const dir = temp();
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["a", "b"], [1, 2]]), "Data");
    for (const [type, ext] of [["biff8", ".xls"], ["ods", ".ods"]] as const) {
      const file = path.join(dir, "book" + ext);
      const bytes = Buffer.from(XLSX.write(book, { type: "buffer", bookType: type }));
      fs.writeFileSync(file, bytes.subarray(0, Math.floor(bytes.length * 0.6)));
      const error = await readTableFile(file).catch((e: Error) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/[А-Яа-я]/);
    }
    const xml = path.join(dir, "broken.xml");
    fs.writeFileSync(xml, "<rows><row><a>1</a></row><row><a>");
    const error = await readTableFile(xml).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
  });

  it("good files still open, also through the row stream", async () => {
    const dir = temp();
    const file = path.join(dir, "ok.csv");
    fs.writeFileSync(file, "a;b\r\n1;2\r\n3;4\r\n");
    expect((await readTableFile(file)).sheets[0].rows).toHaveLength(2);
    const stream = await openRowStream(file);
    const seen: string[][] = [];
    for await (const row of stream.rows) seen.push(row.cells);
    expect(seen).toEqual([["1", "2"], ["3", "4"]]);
  });
});
