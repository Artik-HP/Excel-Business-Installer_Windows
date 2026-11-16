import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import ExcelJS from "exceljs";
import * as XLSX from "xlsx";
import { createRequire } from "node:module";
import JSZip from "jszip";
import {
  openRowStream,
  createTableWriter,
  readTableFile,
  writeTableFile,
} from "../src/core/table/formats";
import { describeFile } from "../src/core/table/session";
const dirs: string[] = [];
const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-commercial-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});

describe("legacy Excel input", () => {
  it("decodes BIFF5 Windows-1251 using the bundled codepage tables", async () => {
    const writer = createRequire(import.meta.url)("xlsx") as typeof XLSX;
    const book = writer.utils.book_new();
    writer.utils.book_append_sheet(
      book,
      writer.utils.aoa_to_sheet([
        ["SKU", "Name"],
        // SheetJS writes BIFF5 ASCII only. Patch a three-byte LABEL payload
        // and the CodePage record to construct a real Windows-1251 fixture.
        ["007", "QZX"],
      ]),
      "Data",
    );
    const file = path.join(tmp(), "cp1251.xls");
    const binary = writer.write(book, {
      type: "buffer",
      bookType: "biff5",
    }) as Buffer;
    const codepage = binary.indexOf(Buffer.from([0x42, 0, 2, 0, 0xe4, 4]));
    expect(codepage).toBeGreaterThanOrEqual(0);
    binary.writeUInt16LE(1251, codepage + 4);
    const label = binary.indexOf(Buffer.from("QZX"));
    expect(label).toBeGreaterThanOrEqual(0);
    expect(binary.indexOf(Buffer.from("QZX"), label + 3)).toBe(-1);
    Buffer.from([0xd7, 0xe0, 0xe9]).copy(binary, label);
    fs.writeFileSync(file, binary);
    expect((await readTableFile(file)).sheets[0].rows[0]).toEqual([
      "007",
      "Чай",
    ]);
  });
  it.each(["xls", "xlsb"] as const)(
    "reads real %s binary with dates, blanks, cached formulas and Unicode",
    async (ext) => {
      const file = path.join(tmp(), "book." + ext);
      const book = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet(
        [
          ["SKU", "Название", "Дата", "Цена", "Пусто"],
          ["0007", "Чай — Україна", new Date("2026-10-15T00:00:00Z"), 12.5, ""],
        ],
        { cellDates: false, UTC: true },
      );
      sheet.D2 = { t: "n", f: "10+2.5", v: 12.5 };
      XLSX.utils.book_append_sheet(book, sheet, "Товары");
      fs.writeFileSync(
        file,
        XLSX.write(book, {
          type: "buffer",
          bookType: ext === "xls" ? "biff8" : "xlsb",
        }),
      );
      const result = await readTableFile(file);
      expect(result.sheets[0].rows[0]).toEqual([
        "0007",
        "Чай — Україна",
        "2026-10-15T00:00:00.000Z",
        "12.5",
        "",
      ]);
      expect(result.warnings.join()).toContain("Макросы");
    },
  );
  it("refuses corrupt input and unsupported writes without altering files", async () => {
    const file = path.join(tmp(), "broken.xls");
    fs.writeFileSync(file, "not an Excel workbook");
    await expect(readTableFile(file)).rejects.toThrow("Повреждённая");
    await expect(writeTableFile(file, ["A"], [["B"]])).rejects.toThrow(
      "не поддерживается",
    );
    expect(fs.readFileSync(file, "utf8")).toBe("not an Excel workbook");
  });
});

describe("streaming XLSX", () => {
  it("waits for pending filesystem opens before aborting CSV and structured output", async () => {
    for (const ext of ["csv", "json", "xml"]) {
      const dir = tmp();
      for (let i = 0; i < 15; i++) {
        const output = path.join(dir, `out-${i}.${ext}`);
        const writer = await createTableWriter(output, ["SKU", "Name"]);
        await writer.abort();
      }
      expect(fs.readdirSync(dir)).toEqual([]);
    }
  });
  it("streams more than the editor limit and reports progress without reading the file with readFile", async () => {
    const file = path.join(tmp(), "large.xlsx");
    const writer = new ExcelJS.stream.xlsx.WorkbookWriter({
      filename: file,
      useSharedStrings: false,
    });
    const sheet = writer.addWorksheet("Data");
    sheet.addRow(["SKU", "Name"]).commit();
    for (let i = 0; i < 51000; i++)
      sheet.addRow([String(i).padStart(6, "0"), "Item " + i]).commit();
    await writer.commit();
    let progress = 0;
    const stream = await openRowStream(file, { progress: () => progress++ });
    let count = 0;
    for await (const row of stream.rows) {
      if (!count) expect(row.cells).toEqual(["000000", "Item 0"]);
      count++;
    }
    expect(count).toBe(51000);
    expect(progress).toBeGreaterThan(1);
    await expect(readTableFile(file)).rejects.toThrow("конструкторе переноса");
    const preview = await describeFile("id", file, {});
    expect(preview.sheets[0].sample).toHaveLength(20);
    expect(preview.sheets[0].count).toBeNull();
  }, 30000);
  it("resolves shared strings, rich text, dates, empty cells, sparse row numbers and cached formula values", async () => {
    const file = path.join(tmp(), "types.xlsx");
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Types");
    sheet.addRow(["SKU", "Название", "Дата", "Расчёт", "Пусто"]);
    sheet.getRow(4).values = [
      "007",
      { richText: [{ text: "Чай " }, { text: "Зелёный" }] },
      new Date("2026-10-15T00:00:00Z"),
      { formula: "1+2", result: 3 },
      "",
    ];
    await book.xlsx.writeFile(file);
    const stream = await openRowStream(file);
    const rows = [];
    for await (const row of stream.rows) rows.push(row);
    expect(rows).toEqual([
      {
        number: 4,
        cells: ["007", "Чай Зелёный", "2026-10-15T00:00:00.000Z", "3", ""],
      },
    ]);
  });
  it("rejects uncached formulas and merged data while allowing merged headings", async () => {
    for (const kind of ["formula", "merged", "heading"] as const) {
      const file = path.join(tmp(), kind + ".xlsx");
      const book = new ExcelJS.Workbook();
      const s = book.addWorksheet("Data");
      s.addRow(["SKU", "Name"]);
      s.addRow(["007", "Tea"]);
      if (kind === "formula") s.getCell("B2").value = { formula: "1+2" };
      if (kind === "merged") s.mergeCells("A2:B2");
      if (kind === "heading") {
        s.spliceRows(1, 0, ["Title", ""]);
        s.mergeCells("A1:B1");
      }
      await book.xlsx.writeFile(file);
      const read = async () => {
        const stream = await openRowStream(file);
        for await (const _row of stream.rows) void _row;
      };
      if (kind === "heading") await expect(read()).resolves.toBeUndefined();
      else
        await expect(read()).rejects.toThrow(
          kind === "formula" ? "Формула без" : "Объединённые",
        );
    }
  });
  it("supports cancellation and rejects DTD, truncated ZIP and invalid shared string references", async () => {
    const dir = tmp();
    const file = path.join(dir, "book.xlsx");
    await writeTableFile(file, ["SKU", "Name"], [["A", "Tea"]]);
    await expect(
      openRowStream(file, { cancelled: () => true }),
    ).rejects.toThrow("отменена");
    const zip = await JSZip.loadAsync(fs.readFileSync(file));
    zip.file(
      "xl/workbook.xml",
      '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///secret">]><a>&x;</a>',
    );
    const unsafe = path.join(dir, "unsafe.xlsx");
    fs.writeFileSync(unsafe, await zip.generateAsync({ type: "nodebuffer" }));
    await expect(openRowStream(unsafe)).rejects.toThrow("DOCTYPE");
    fs.writeFileSync(unsafe, fs.readFileSync(file).subarray(0, 30));
    await expect(openRowStream(unsafe)).rejects.toThrow("Повреждённый");
    const missing = await JSZip.loadAsync(fs.readFileSync(file));
    const xml = await missing.file("xl/worksheets/sheet1.xml")!.async("string");
    missing.file(
      "xl/worksheets/sheet1.xml",
      xml.replace(
        '<c r="A2" t="str"><v>A</v></c>',
        '<c r="A2" t="s"><v>99999</v></c>',
      ),
    );
    fs.writeFileSync(
      unsafe,
      await missing.generateAsync({ type: "nodebuffer" }),
    );
    const read = async () => {
      const stream = await openRowStream(unsafe);
      for await (const _row of stream.rows) void _row;
    };
    await expect(read()).rejects.toThrow("индекс");
  });
});
