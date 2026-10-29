import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { patchWorkbook } from "../src/core/trading/ooxml";
import {
  exportFormulaCopy,
  exportOriginal,
  inspectTradeCompatibility,
  openTradeFiles,
} from "../src/core/trading/workbook";

// Книги, сохранённые Excel в составе Microsoft 365, отличаются от книг прежних выпусков: пространства имён xr/x14ac с
// mc:Ignorable, часть xl/metadata.xml (динамические массивы), атрибуты cm и vm у ячеек, функции с префиксом _xlfn.
// Настоящего Excel 365 на этой машине нет, поэтому книга собрана вручную по тому, как Excel её записывает: проверяется,
// что программа такие книги читает, не теряет эти части при правке и честно отказывает там, где правка небезопасна.
// Это проверка сохранности структуры, а не открытия в самом Excel 365.
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    const real = await fs.realpath(dir);
    if (!path.basename(real).startsWith("sf-365-")) throw new Error("Unexpected test directory");
    await fs.rm(real, { recursive: true, force: true });
  }
});
async function root() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-365-"));
  dirs.push(dir);
  return dir;
}

const SHEET_NS =
  'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x14ac xr xr2 xr3" ' +
  'xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac" xmlns:xr="http://schemas.microsoft.com/office/spreadsheetml/2014/revision" ' +
  'xr:uid="{6A0D52E4-0000-4000-8000-000000000001}"';
const METADATA =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<metadata xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray">' +
  '<metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes>' +
  '<futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata>' +
  '<cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>';
const text = (value: string) => `<is><t xml:space="preserve">${value}</t></is>`;

/** Книга «как из Microsoft 365». dynamic — добавляет формулу динамического массива E2:E3 (cm="1", t="array"). */
async function book365(dynamic: boolean): Promise<Buffer> {
  const base = new ExcelJS.Workbook();
  base.addWorksheet("Data").addRow(["x"]);
  const zip = await JSZip.loadAsync(Buffer.from(await base.xlsx.writeBuffer()));
  const row = (n: number, cells: string) => `<row r="${n}" spans="1:5" x14ac:dyDescent="0.25">${cells}</row>`;
  const sheet =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    `<worksheet ${SHEET_NS}><dimension ref="A1:${dynamic ? "E" : "D"}3"/><sheetData>` +
    row(
      1,
      `<c r="A1" t="inlineStr">${text("SKU")}</c><c r="B1" t="inlineStr">${text("Stock")}</c><c r="C1" t="inlineStr">${text("Code")}</c><c r="D1" t="inlineStr">${text("Card")}</c>` +
        (dynamic ? `<c r="E1" t="inlineStr">${text("Active")}</c>` : ""),
    ) +
    row(
      2,
      `<c r="A2" t="inlineStr">${text("007")}</c><c r="B2"><v>3</v></c>` +
        '<c r="C2" t="str"><f>_xlfn.XLOOKUP(A2,A2:A3,A3:A3)</f><v>008</v></c><c r="D2"><v>1</v></c>' +
        (dynamic ? '<c r="E2" cm="1" t="str"><f t="array" ref="E2:E3">_xlfn._xlws.FILTER(A2:A3,B2:B3&gt;0)</f><v>007</v></c>' : ""),
    ) +
    row(
      3,
      `<c r="A3" t="inlineStr">${text("008")}</c><c r="B3"><v>4</v></c><c r="C3"><v>9</v></c><c r="D3" vm="1" t="e"><v>#VALUE!</v></c>` +
        (dynamic ? '<c r="E3" t="str"><v>008</v></c>' : ""),
    ) +
    '</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>';
  zip.file("xl/worksheets/sheet1.xml", sheet);
  zip.file("xl/metadata.xml", METADATA);
  zip.file(
    "[Content_Types].xml",
    (await zip.file("[Content_Types].xml")!.async("string")).replace(
      "</Types>",
      '<Override PartName="/xl/metadata.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheetMetadata+xml"/></Types>',
    ),
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    (await zip.file("xl/_rels/workbook.xml.rels")!.async("string")).replace(
      "</Relationships>",
      '<Relationship Id="rIdMeta" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sheetMetadata" Target="metadata.xml"/></Relationships>',
    ),
  );
  return zip.generateAsync({ type: "nodebuffer" });
}
async function open(dynamic: boolean) {
  const dir = await root();
  const source = path.join(dir, "microsoft365.xlsx");
  const bytes = await book365(dynamic);
  await fs.writeFile(source, bytes);
  const session = await openTradeFiles([source]);
  return { dir, source, bytes, session, id: session.tables[0].id };
}
const sheetXml = async (bytes: Buffer) => (await (await JSZip.loadAsync(bytes)).file("xl/worksheets/sheet1.xml")!.async("string"));

describe("книга, сохранённая Microsoft 365", () => {
  it("читается; современные функции проходят проверку профиля 365 и отмечаются в старых выпусках", async () => {
    const { session, id } = await open(false);
    expect(session.tables[0].headers).toEqual(["SKU", "Stock", "Code", "Card"]);
    expect(inspectTradeCompatibility(session, "365", id)).toMatchObject({ formulaCount: 1, unsupported: [], unknown: [] });
    expect(inspectTradeCompatibility(session, "2019", id).unsupported).toEqual([
      expect.objectContaining({ cell: "C2", name: "XLOOKUP", since: 2021 }),
    ]);
    expect(inspectTradeCompatibility(session, "2021", id).unsupported).toEqual([]);
  });

  it("копия без правок побайтно равна исходной: метаданные динамических массивов и атрибуты не теряются", async () => {
    for (const dynamic of [false, true]) {
      const { dir, bytes, session, id } = await open(dynamic);
      const output = path.join(dir, "copy.xlsx");
      await exportOriginal(session, id, output, "365");
      expect(await fs.readFile(output), `dynamic=${dynamic}`).toEqual(bytes);
    }
  });

  it("правка обычной ячейки через экспорт исходной книги сохраняет остальные части Microsoft 365", async () => {
    const { dir, bytes, session, id } = await open(false);
    session.tables[0].rows[0][1] = 5; // «Stock» первой строки: 3 → 5
    const output = path.join(dir, "edited.xlsx");
    await exportOriginal(session, id, output, "365");
    const before = await JSZip.loadAsync(bytes);
    const after = await JSZip.loadAsync(await fs.readFile(output));
    expect(Object.keys(after.files).sort()).toEqual(Object.keys(before.files).sort());
    expect(await after.file("xl/metadata.xml")!.async("string")).toBe(METADATA);
    expect(await after.file("[Content_Types].xml")!.async("string")).toContain('PartName="/xl/metadata.xml"');
    expect(await after.file("xl/_rels/workbook.xml.rels")!.async("string")).toContain("sheetMetadata");
    const xml = await after.file("xl/worksheets/sheet1.xml")!.async("string");
    expect(xml).toContain('mc:Ignorable="x14ac xr xr2 xr3"');
    expect(xml).toContain('xr:uid="{6A0D52E4-0000-4000-8000-000000000001}"');
    expect(xml.match(/x14ac:dyDescent="0\.25"/g)).toHaveLength(3);
    expect(xml).toContain("<f>_xlfn.XLOOKUP(A2,A2:A3,A3:A3)</f>");
    expect(xml).toMatch(/<c r="B2"><v>5<\/v><\/c>/);
    // кэш результата формулы устарел и убран: Excel пересчитает её при открытии (workbook.xml получает fullCalcOnLoad)
    expect(xml).toContain('<c r="C2" t="str"><f>_xlfn.XLOOKUP(A2,A2:A3,A3:A3)</f></c>');
    expect(await after.file("xl/workbook.xml")!.async("string")).toContain('fullCalcOnLoad="1"');
  });

  it("функция новее Excel 2021: экспорт исходной книги разрешён только для профиля 365, отказ называет причину", async () => {
    const dir = await root(),
      source = path.join(dir, "split.xlsx"),
      book = new ExcelJS.Workbook();
    book.addWorksheet("Data").addRows([
      ["SKU", "Parts"],
      ["007-A", { formula: '_xlfn.TEXTBEFORE(A2,"-")', result: "007" }],
    ]);
    await book.xlsx.writeFile(source);
    const session = await openTradeFiles([source]),
      id = session.tables[0].id;
    expect(inspectTradeCompatibility(session, "2021", id).unsupported[0]).toMatchObject({ name: "TEXTBEFORE", since: 2024 });
    await expect(exportOriginal(session, id, path.join(dir, "old.xlsx"), "2021")).rejects.toThrow(
      "Data!B2: TEXTBEFORE требует Microsoft 365, выбран Excel 2021",
    );
    await exportOriginal(session, id, path.join(dir, "new.xlsx"), "365");
    expect(await fs.readFile(path.join(dir, "new.xlsx"))).toEqual(await fs.readFile(source));
  });

  it("у переписанной ячейки снимается vm — ссылка на метаданные связанного типа данных", async () => {
    const original = await book365(false);
    expect(await sheetXml(original)).toContain('<c r="D3" vm="1" t="e">');
    const patched = await patchWorkbook(original, [{ sheet: "Data", row: 3, column: 3, value: 5 }]);
    const xml = await sheetXml(patched);
    expect(xml).toContain('<c r="D3"><v>5</v></c>');
    expect(xml).not.toContain("vm=");
  });

  it("с формулой динамического массива: копия сохранена, а правка значений и вставка формулы отклоняются", async () => {
    const { dir, source, bytes, session, id } = await open(true);
    expect(session.raw.get(id)!.source.arrayFormulas).toBe(true);
    // без правок — побайтно та же книга (проверено выше); со вставкой формулы или правкой значений — отказ с понятной причиной
    await expect(exportFormulaCopy(session, id, path.join(dir, "formula.xlsx"), "F2", "IFERROR(1,0)", "365")).rejects.toThrow(/формулы массива|array formulas/);
    session.tables[0].rows[0][1] = 5;
    await expect(exportOriginal(session, id, path.join(dir, "edited.xlsx"), "365")).rejects.toThrow(/формулы массива/);
    await expect(fs.access(path.join(dir, "formula.xlsx"))).rejects.toThrow();
    await expect(fs.access(path.join(dir, "edited.xlsx"))).rejects.toThrow();
    expect(await fs.readFile(source)).toEqual(bytes); // исходник не тронут
    // сама запись поверх ячейки с формулой массива тоже запрещена
    await expect(patchWorkbook(bytes, [{ sheet: "Data", row: 2, column: 4, value: 1 }])).rejects.toThrow(/поверх формулы/);
  });
});
