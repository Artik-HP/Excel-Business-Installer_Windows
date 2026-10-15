import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { typedXlsxCell, writeTableFile } from "../src/core/table/formats";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("Types of cells written to XLSX", () => {
  it.each([
    ["12.5", 12.5],
    ["-3.25", -3.25],
    ["0.5", 0.5],
    ["true", true],
    ["false", false],
  ])("%s becomes a typed value", (text, typed) => {
    expect(typedXlsxCell(text)).toBe(typed);
  });

  it.each([
    "007", // ведущие нули — артикул
    "12345", // целое: артикул или штрихкод, остаётся текстом
    "4006381333931", // штрихкод
    "12.50", // конечный ноль потерялся бы
    "1.2.3", // номер версии
    ".5",
    "1e5",
    "TRUE",
    "Тест",
    "12,5",
    "12345678901234567.5", // больше точности числа
    "",
  ])("%s stays text", (text) => {
    expect(typedXlsxCell(text)).toBe(text);
  });

  it("keeps numbers, nulls and the text of identifiers when a file is written", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-xlsx-types-"));
    dirs.push(dir);
    const file = path.join(dir, "out.xlsx");
    await writeTableFile(file, ["SKU", "Price", "Enabled", "Qty", "Note"], [
      ["007", "12.5", "true", 5, null],
    ]);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    const row = book.worksheets[0].getRow(2);
    expect(row.getCell(1).value).toBe("007");
    expect(row.getCell(2).value).toBe(12.5);
    expect(row.getCell(3).value).toBe(true);
    expect(row.getCell(4).value).toBe(5);
    expect(["", null]).toContain(row.getCell(5).value);
  });
});
