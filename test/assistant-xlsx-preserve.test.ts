import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import type { ExcelSheet } from "../src/shared/contracts";
import { preserveXlsx } from "../src/core/assistant/xlsx-preserve";
import {
  cellText,
  nativeRows,
  rememberCellValues,
  type NativeCell,
} from "../src/core/table/cell-values";

const SHEET = "xl/worksheets/sheet1.xml";
const BOOK = "xl/workbook.xml";
function table(
  name: string,
  headers: string[],
  values: NativeCell[][],
  headerRow: number,
  rowNumbers: number[],
): ExcelSheet {
  const sheet = {
    name,
    headers,
    rows: values.map((r) => r.map(cellText)),
    headerRow,
    rowNumbers,
  };
  rememberCellValues(sheet, new Map(rowNumbers.map((n, i) => [n, values[i]])));
  return sheet;
}
function copy(sheets: ExcelSheet[]): ExcelSheet[] {
  return sheets.map((s) =>
    table(
      s.name,
      s.headers.slice(),
      nativeRows(s),
      s.headerRow ?? 1,
      s.rowNumbers?.slice() ?? s.rows.map((_, i) => i + 2),
    ),
  );
}
async function fixture(date1904 = false) {
  const book = new ExcelJS.Workbook();
  book.properties.date1904 = date1904;
  book.calcProperties.fullCalcOnLoad = false;
  const ws = book.addWorksheet("Товары & цены", {
    views: [{ state: "frozen", ySplit: 3 }],
  });
  ws.getCell("A1").value = "Заголовок до таблицы";
  ws.mergeCells("A1:E1");
  ws.getRow(3).values = ["Артикул", "Количество", "Ссылка", "Дата", "Итого"];
  const date = new Date("2026-10-25T12:30:00Z");
  ws.getRow(4).values = [
    "007",
    2,
    { text: "сайт", hyperlink: "https://example.com/?a=1&b=2" },
    date,
    { formula: "B4+1", result: 3 },
  ];
  ws.getRow(7).values = [
    "008",
    5,
    "текст",
    date,
    { formula: "B7+1", result: 6 },
  ];
  ws.getCell("B4").style = {
    font: { name: "Arial", bold: true, color: { argb: "FF112233" } },
    fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFFF0000" } },
    border: { bottom: { style: "double", color: { argb: "FF123456" } } },
    alignment: { horizontal: "right", wrapText: true },
    numFmt: "0.00",
    protection: { locked: false },
  };
  ws.getCell("D4").numFmt = "dd.mm.yyyy hh:mm";
  ws.getCell("D7").numFmt = "dd.mm.yyyy hh:mm";
  ws.getCell("E4").numFmt = "0.000";
  ws.getColumn(1).width = 22;
  ws.getColumn(2).width = 16;
  ws.getColumn(3).hidden = true;
  ws.getRow(4).height = 31;
  ws.getRow(7).hidden = true;
  ws.pageSetup = {
    orientation: "landscape",
    paperSize: 9,
    printArea: "A1:E7",
    fitToPage: true,
  };
  ws.headerFooter.oddHeader = "&CСклад";
  ws.getCell("B4").dataValidation = {
    type: "whole",
    operator: "greaterThan",
    formulae: [0],
  };
  const image = book.addImage({
    base64:
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZfQAAAAASUVORK5CYII=",
    extension: "png",
  });
  ws.addImage(image, "G1:H2");
  const other = book.addWorksheet("Другой лист");
  other.addRow(["Ключ", "Значение"]);
  other.addRow(["x", { formula: "'Товары & цены'!E4", result: 3 }]);
  const zip = await JSZip.loadAsync(await book.xlsx.writeBuffer());
  zip.file("custom/preserved.bin", Buffer.from([0, 255, 17, 88]), {
    compression: "STORE",
  });
  zip.file(
    "xl/charts/chart1.xml",
    "<chartSpace><!-- untouched chart --></chartSpace>",
  );
  zip.file(
    "xl/printerSettings/printerSettings1.bin",
    Buffer.from([1, 2, 0, 4]),
  );
  const before = [
    table(
      ws.name,
      ["Артикул", "Количество", "Ссылка", "Дата", "Итого"],
      [
        ["007", 2, "сайт", date, 3],
        ["008", 5, "текст", date, 6],
      ],
      3,
      [4, 7],
    ),
    table(other.name, ["Ключ", "Значение"], [["x", 3]], 1, [2]),
  ];
  return {
    source: await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
    }),
    before,
    original: book,
  };
}
async function read(source: Buffer) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(
    source as unknown as Parameters<typeof book.xlsx.load>[0],
  );
  return book;
}
async function xml(source: Buffer, name = SHEET) {
  return (await JSZip.loadAsync(source)).file(name)!.async("string");
}
async function modify(
  source: Buffer,
  name: string,
  edit: (text: string) => string,
) {
  const zip = await JSZip.loadAsync(source);
  zip.file(name, edit(await zip.file(name)!.async("string")));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
const rawCell = (text: string, ref: string) =>
  text.match(
    new RegExp(`<c\\b[^>]*\\br="${ref}"[^>]*(?:/>|>[\\s\\S]*?</c>)`),
  )?.[0];

describe("preserveXlsx: адресные правки исходного OOXML", () => {
  it("сохраняет нетронутые ZIP-части, XML ячеек, формулы с кэшем и оформление после правок", async () => {
    const { source, before } = await fixture();
    const after = copy(before);
    after[0].rows[0][0] = "  0009 <&> \"' 😀\r\nновая строка  ";
    const values = nativeRows(after[0]);
    values[0][1] = 12.5;
    after[0].rows[0][1] = "12.5";
    rememberCellValues(
      after[0],
      new Map([
        [4, values[0]],
        [7, values[1]],
      ]),
    );
    const output = await preserveXlsx(source, before, after);
    const oldZip = await JSZip.loadAsync(source),
      newZip = await JSZip.loadAsync(output);
    expect(Object.keys(newZip.files).sort()).toEqual(
      Object.keys(oldZip.files).sort(),
    );
    for (const name of Object.keys(oldZip.files).filter(
      (n) => n !== BOOK && n !== SHEET && !oldZip.files[n].dir,
    )) {
      expect(await newZip.file(name)!.async("nodebuffer"), name).toEqual(
        await oldZip.file(name)!.async("nodebuffer"),
      );
    }
    const oldXml = await xml(source),
      newXml = await xml(output);
    expect(newXml).toBe(
      oldXml
        .replace(rawCell(oldXml, "A4")!, () => rawCell(newXml, "A4")!)
        .replace(rawCell(oldXml, "B4")!, () => rawCell(newXml, "B4")!),
    );
    for (const ref of [
      "A1",
      "A3",
      "B3",
      "C4",
      "D4",
      "E4",
      "A7",
      "B7",
      "C7",
      "D7",
      "E7",
    ])
      expect(rawCell(newXml, ref), ref).toBe(rawCell(oldXml, ref));
    expect(newXml).toContain("&lt;&amp;&gt; &quot;&apos;");
    expect(newXml).toContain("&#13;\n");
    const result = await read(output),
      ws = result.worksheets[0],
      old = (await read(source)).worksheets[0];
    expect(ws.getCell("A4").value).toBe(after[0].rows[0][0]);
    expect(ws.getCell("B4").value).toBe(12.5);
    expect(ws.getCell("E4").value).toEqual({ formula: "B4+1", result: 3 });
    expect(result.worksheets[1].getCell("B2").value).toEqual({
      formula: "'Товары & цены'!E4",
      result: 3,
    });
    expect(ws.getCell("B4").style).toEqual(old.getCell("B4").style);
    expect(ws.getCell("E4").style).toEqual(old.getCell("E4").style);
    expect(ws.getColumn(1).width).toBe(22);
    expect(ws.getColumn(3).hidden).toBe(true);
    expect(ws.getRow(4).height).toBe(31);
    expect(ws.getRow(7).hidden).toBe(true);
    expect(ws.getCell("B1").master.address).toBe("A1");
    expect(ws.getCell("C4").hyperlink).toBe("https://example.com/?a=1&b=2");
    expect(ws.pageSetup.orientation).toBe("landscape");
    expect(ws.getImages()).toHaveLength(1);
    const workbook = await xml(output, BOOK);
    expect(workbook).toMatch(/fullCalcOnLoad="1"/);
    expect(workbook).toMatch(/forceFullCalc="1"/);
    expect(workbook).toMatch(/calcMode="auto"/);
  });

  it("возвращает исходный буфер без изменений для неизменённой книги", async () => {
    const { source, before } = await fixture();
    expect(await preserveXlsx(source, before, copy(before))).toBe(source);
  });

  it.each(["signature-path", "content-type", "origin-relationship"])(
    "отклоняет изменения подписанного пакета (%s), но разрешает no-op",
    async (marker) => {
      const { source, before } = await fixture();
      const zip = await JSZip.loadAsync(source);
      if (marker === "signature-path")
        zip.file(
          "_xmlsignatures/sig1.xml",
          '<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"/>',
        );
      if (marker === "content-type") {
        const types = await zip.file("[Content_Types].xml")!.async("string");
        zip.file(
          "[Content_Types].xml",
          types.replace(
            "</Types>",
            '<Override PartName="/custom/signature.xml" ContentType="application/vnd.openxmlformats-package.digital-signature-xmlsignature+xml"/></Types>',
          ),
        );
        zip.file(
          "custom/signature.xml",
          '<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"/>',
        );
      }
      if (marker === "origin-relationship") {
        const rels = await zip.file("_rels/.rels")!.async("string");
        zip.file(
          "_rels/.rels",
          rels.replace(
            "</Relationships>",
            '<Relationship Id="signatureOrigin" Type="http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin" Target="custom/origin.sigs"/></Relationships>',
          ),
        );
        zip.file("custom/origin.sigs", "");
      }
      const signed = await zip.generateAsync({ type: "nodebuffer" });
      expect(await preserveXlsx(signed, before, copy(before))).toBe(signed);
      const after = copy(before);
      after[0].rows[0][0] = "009";
      await expect(preserveXlsx(signed, before, after)).rejects.toThrow(
        /цифровую подпись/,
      );
    },
  );

  it("не обходит защиту листа, разрешает no-op и правки другого незащищённого листа", async () => {
    const { before, original } = await fixture();
    await original.worksheets[0].protect("test-only", { spinCount: 1 });
    const protectedZip = await JSZip.loadAsync(
      await original.xlsx.writeBuffer(),
    );
    const source = await protectedZip.generateAsync({ type: "nodebuffer" });
    expect(await preserveXlsx(source, before, copy(before))).toBe(source);
    const after = copy(before);
    after[0].rows[0][0] = "009";
    await expect(preserveXlsx(source, before, after)).rejects.toThrow(
      /защищённого листа/,
    );
    // B4 is explicitly unlocked in the fixture: range permissions still fail closed.
    const unlockedEdit = copy(before);
    unlockedEdit[0].rows[0][1] = "9";
    await expect(preserveXlsx(source, before, unlockedEdit)).rejects.toThrow(
      /защищённого листа/,
    );
    const otherEdit = copy(before);
    otherEdit[1].rows[0][0] = "другой ключ";
    const output = await preserveXlsx(source, before, otherEdit);
    expect(await xml(output)).toBe(await xml(source));
    expect((await read(output)).worksheets[1].getCell("A2").value).toBe(
      "другой ключ",
    );
  });

  it("сохраняет защиту структуры/окон книги дословно при допустимой правке значения", async () => {
    const { source, before } = await fixture();
    const protection =
      '<workbookProtection lockStructure="1" lockWindows="1" workbookPassword="ABCD"/>';
    const protectedSource = await modify(source, BOOK, (s) =>
      s.replace("<sheets>", protection + "<sheets>"),
    );
    const after = copy(before);
    after[0].rows[0][0] = "009";
    const output = await preserveXlsx(protectedSource, before, after);
    expect(await xml(output, BOOK)).toContain(protection);
    expect((await read(output)).worksheets[0].getCell("A4").value).toBe("009");
  });

  it("отклоняет изменения книги с активной защитой исправлений", async () => {
    const { source, before } = await fixture();
    const protectedSource = await modify(source, BOOK, (s) =>
      s.replace(
        "<sheets>",
        '<workbookProtection lockRevision="1" revisionsPassword="ABCD"/><sheets>',
      ),
    );
    expect(await preserveXlsx(protectedSource, before, copy(before))).toBe(
      protectedSource,
    );
    const after = copy(before);
    after[0].rows[0][0] = "009";
    await expect(preserveXlsx(protectedSource, before, after)).rejects.toThrow(
      /защитой исправлений/,
    );
  });

  it("пишет добавленные текстовые/числовые столбцы в физические строки с пропусками", async () => {
    const { source, before } = await fixture();
    const after = copy(before);
    const s = after[0],
      values = nativeRows(s);
    s.headers.push("Новая <колонка>", "Число");
    s.rows = values.map((r, i) => [
      ...r.map(cellText),
      i ? "_x0041_" : "=1+1",
      String(i ? 0 : 17.25),
    ]);
    rememberCellValues(
      s,
      new Map(
        s.rowNumbers!.map((n, i) => [
          n,
          [...values[i], i ? "_x0041_" : "=1+1", i ? 0 : 17.25],
        ]),
      ),
    );
    const output = await preserveXlsx(source, before, after);
    const ws = (await read(output)).worksheets[0];
    expect(ws.getCell("F3").value).toBe("Новая <колонка>");
    expect(ws.getCell("F4").value).toBe("=1+1");
    // ExcelJS does not decode ST_Xstring escapes in inline strings; SheetJS does.
    expect(XLSX.read(output, { type: "buffer" }).Sheets[s.name].F7.v).toBe(
      "_x0041_",
    );
    expect(ws.getCell("G4").value).toBe(17.25);
    expect(ws.getCell("G7").value).toBe(0);
    expect(ws.getCell("F5").value).toBeNull();
    expect(await xml(output)).toContain('ref="A1:G7"');
  });

  it.each([false, true])(
    "сохраняет тип Date и числовой формат, система date1904=%s",
    async (date1904) => {
      const { source, before } = await fixture(date1904);
      const after = copy(before),
        s = after[0],
        values = nativeRows(s);
      const date = new Date("2027-01-02T06:45:00Z");
      values[0][3] = date;
      s.rows[0][3] = cellText(date);
      rememberCellValues(
        s,
        new Map(s.rowNumbers!.map((n, i) => [n, values[i]])),
      );
      const output = await preserveXlsx(source, before, after);
      const cell = (await read(output)).worksheets[0].getCell("D4");
      expect(cell.value).toEqual(date);
      expect(cell.numFmt).toBe("dd.mm.yyyy hh:mm");
    },
  );

  it("учитывает смену только native-типа и пишет boolean", async () => {
    const { source, before } = await fixture();
    const after = copy(before),
      s = after[0],
      values = nativeRows(s);
    values[0][0] = false;
    s.rows[0][0] = "false";
    values[0][1] = "2";
    rememberCellValues(s, new Map(s.rowNumbers!.map((n, i) => [n, values[i]])));
    const ws = (await read(await preserveXlsx(source, before, after)))
      .worksheets[0];
    expect(ws.getCell("A4").value).toBe(false);
    expect(ws.getCell("B4").value).toBe("2");
  });

  it("отклоняет замену обычной формулы", async () => {
    const { source, before } = await fixture();
    const after = copy(before);
    after[0].rows[0][4] = "99";
    await expect(preserveXlsx(source, before, after)).rejects.toThrow(
      /формулой.*E4/,
    );
  });

  it.each([
    '<f t="shared" si="0"/>',
    '<f t="array" ref="E4:E7"/>',
    '<f t="dataTable" ref="E4:E7"/>',
  ])("защищает пустой self-closing элемент формулы %s", async (formula) => {
    const { source, before } = await fixture();
    const changed = await modify(source, SHEET, (s) =>
      s.replace("<f>B4+1</f>", formula),
    );
    const after = copy(before);
    after[0].rows[0][4] = "100";
    await expect(preserveXlsx(changed, before, after)).rejects.toThrow(
      /формулой/,
    );
  });

  it("защищает дочернюю ячейку диапазона массивной формулы без собственного f", async () => {
    const { source, before } = await fixture();
    const changed = await modify(source, SHEET, (s) =>
      s
        .replace("<f>B4+1</f>", '<f t="array" ref="E4:E7">B4:B7+1</f>')
        .replace("<f>B7+1</f>", ""),
    );
    const after = copy(before);
    after[0].rows[1][4] = "100";
    await expect(preserveXlsx(changed, before, after)).rejects.toThrow(
      /формулой.*E7/,
    );
  });

  it("защищает вычисляемый столбец таблицы даже без f в целевой ячейке", async () => {
    const book = new ExcelJS.Workbook(),
      ws = book.addWorksheet("Data");
    ws.addTable({
      name: "DataTable",
      ref: "A1",
      headerRow: true,
      columns: [{ name: "A" }, { name: "B" }],
      rows: [[1, 2]],
    });
    const zip = await JSZip.loadAsync(await book.xlsx.writeBuffer());
    const tableXml = await zip.file("xl/tables/table1.xml")!.async("string");
    zip.file(
      "xl/tables/table1.xml",
      tableXml.replace(
        /(<tableColumn\b[^>]*name="B"[^>]*)(\/>)/,
        "$1><calculatedColumnFormula>A*2</calculatedColumnFormula></tableColumn>",
      ),
    );
    const source = await zip.generateAsync({ type: "nodebuffer" });
    const before = [table("Data", ["A", "B"], [[1, 2]], 1, [2])],
      after = copy(before);
    after[0].rows[0][1] = "10";
    await expect(preserveXlsx(source, before, after)).rejects.toThrow(
      /формулой.*B2/,
    );
  });

  it("разрешает правку anchor объединения и отклоняет скрытую правку остальных ячеек", async () => {
    const { source, before } = await fixture();
    const merged = await modify(source, SHEET, (s) =>
      s.replace(
        '<mergeCells count="1">',
        '<mergeCells count="2"><mergeCell ref="A7:B7"/>',
      ),
    );
    const after = copy(before);
    after[0].rows[1][1] = "нельзя";
    await expect(preserveXlsx(merged, before, after)).rejects.toThrow(
      /объединённой.*B7/,
    );
    after[0].rows[1][1] = before[0].rows[1][1];
    after[0].rows[1][0] = "можно";
    expect(
      (
        await read(await preserveXlsx(merged, before, after))
      ).worksheets[0].getCell("A7").value,
    ).toBe("можно");
  });

  it.each([
    (s: ExcelSheet[]) => {
      s.reverse();
    },
    (s: ExcelSheet[]) => {
      s[0].name = "Переименован";
    },
    (s: ExcelSheet[]) => {
      s.pop();
    },
    (s: ExcelSheet[]) => {
      s.push({ name: "Новый", headers: [], rows: [] });
    },
    (s: ExcelSheet[]) => {
      s[0].rows.reverse();
      s[0].rowNumbers!.reverse();
    },
    (s: ExcelSheet[]) => {
      s[0].rows.pop();
      s[0].rowNumbers!.pop();
    },
    (s: ExcelSheet[]) => {
      s[0].rowNumbers = [4, 8];
    },
    (s: ExcelSheet[]) => {
      s[0].headerRow = 2;
    },
    (s: ExcelSheet[]) => {
      s[0].headers.reverse();
    },
    (s: ExcelSheet[]) => {
      s[0].headers[0] = "Новый артикул";
    },
    (s: ExcelSheet[]) => {
      s[0].headers.pop();
    },
  ])("отклоняет структурные изменения %#", async (mutate) => {
    const { source, before } = await fixture(),
      after = copy(before);
    mutate(after);
    await expect(preserveXlsx(source, before, after)).rejects.toThrow(
      /запрещен|запрещён|структур|физические/,
    );
  });

  it("не доверяет именам листов before, не совпадающим с исходным ZIP", async () => {
    const { source, before } = await fixture();
    before[0].name = "Не тот лист";
    await expect(preserveXlsx(source, before, copy(before))).rejects.toThrow(
      /исходной книгой/,
    );
  });

  it.each(["\0", "\uD800", "\uFFFF"])(
    "отклоняет недопустимые XML-символы %j",
    async (value) => {
      const { source, before } = await fixture(),
        after = copy(before);
      after[0].rows[0][0] = value;
      await expect(preserveXlsx(source, before, after)).rejects.toThrow(
        /символ XML/,
      );
    },
  );

  it("проверяет общий распакованный размер всех частей до декомпрессии", async () => {
    const { source, before } = await fixture(),
      bad = Buffer.from(source);
    // Forged central-directory metadata avoids allocating a huge test archive.
    const central = bad.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    bad.writeUInt32LE(100 * 1024 * 1024, central + 24);
    await expect(preserveXlsx(bad, before, copy(before))).rejects.toThrow(
      /100 МБ/,
    );
  });

  it("ограничивает реальный размер распаковки при заниженном размере в ZIP", async () => {
    const { source, before } = await fixture(),
      bad = Buffer.from(source);
    let central = bad.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    while (central >= 0) {
      const length = bad.readUInt16LE(central + 28);
      if (
        bad.subarray(central + 46, central + 46 + length).toString() === BOOK
      ) {
        bad.writeUInt32LE(1, central + 24);
        break;
      }
      central = bad.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), central + 4);
    }
    expect(central).toBeGreaterThanOrEqual(0);
    await expect(preserveXlsx(bad, before, copy(before))).rejects.toThrow(
      /превышает заявленный/,
    );
  });

  it("правит namespace-prefixed лист с комментариями и сохраняет формулу дословно", async () => {
    const { source, before } = await fixture();
    const changed = await modify(source, SHEET, (s) =>
      s
        .replace(/xmlns="([^"]+)"/, 'xmlns:p="$1"')
        .replace(/<(\/?)([A-Za-z][\w]*)(?=[\s/>])/g, "<$1p:$2")
        .replace(
          "<p:sheetData>",
          '<p:sheetData><!-- <c r="A4"><f>fake</f></c> -->',
        ),
    );
    const after = copy(before);
    after[0].rows[0][0] = "новое";
    const output = await preserveXlsx(changed, before, after);
    const oldXml = await xml(changed),
      newXml = await xml(output);
    expect(newXml).toContain(
      '<p:c r="A4" t="inlineStr"><p:is><p:t xml:space="preserve">новое</p:t></p:is></p:c>',
    );
    expect(newXml.match(/<p:c r="E4"[\s\S]*?<\/p:c>/)?.[0]).toBe(
      oldXml.match(/<p:c r="E4"[\s\S]*?<\/p:c>/)?.[0],
    );
    expect(newXml).toContain('<!-- <c r="A4"><f>fake</f></c> -->');
  });

  it("добавляет calcPr перед extLst и сохраняет исходную цепочку вычислений", async () => {
    const { source, before } = await fixture();
    const changed = await modify(source, BOOK, (s) =>
      s
        .replace(/<calcPr[^>]*\/>/, "")
        .replace(
          "</workbook>",
          '<extLst><ext uri="preserve"/></extLst></workbook>',
        ),
    );
    const zip = await JSZip.loadAsync(changed);
    const chain =
      '<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="E4" i="1"/></calcChain>';
    zip.file("xl/calcChain.xml", chain);
    const after = copy(before);
    after[0].rows[0][0] = "009";
    const output = await preserveXlsx(
      await zip.generateAsync({ type: "nodebuffer" }),
      before,
      after,
    );
    expect(await xml(output, "xl/calcChain.xml")).toBe(chain);
    expect(await xml(output, BOOK)).toMatch(/<calcPr[^>]*\/><extLst>/);
  });

  it("вставляет отсутствующую ячейку между исходными, сохраняя порядок адресов", async () => {
    const { source, before } = await fixture();
    const changed = await modify(source, SHEET, (s) =>
      s.replace(rawCell(s, "C7")!, ""),
    );
    before[0].rows[1][2] = "";
    const after = copy(before);
    after[0].rows[1][2] = "вставлено";
    const output = await preserveXlsx(changed, before, after);
    expect((await read(output)).worksheets[0].getCell("C7").value).toBe(
      "вставлено",
    );
    const text = await xml(output);
    expect(text.indexOf('r="B7"')).toBeLessThan(text.indexOf('r="C7"'));
    expect(text.indexOf('r="C7"')).toBeLessThan(text.indexOf('r="D7"'));
    expect(rawCell(text, "D7")).toBe(rawCell(await xml(changed), "D7"));
  });

  it("сохраняет кэш и прочие свойства calcPr, устанавливает auto и полный пересчёт", async () => {
    const { source, before } = await fixture();
    const changed = await modify(source, BOOK, (s) =>
      s.replace(
        /<calcPr[^>]*\/>/,
        '<calcPr calcMode="manual" iterate="1" iterateCount="77" fullCalcOnLoad="0" forceFullCalc="0"/>',
      ),
    );
    const after = copy(before);
    after[0].rows[0][0] = "009";
    const output = await preserveXlsx(changed, before, after);
    expect(await xml(output, BOOK)).toContain('iterate="1" iterateCount="77"');
    expect(await xml(output, BOOK)).toContain('calcMode="auto"');
    expect(rawCell(await xml(output), "E4")).toBe(
      rawCell(await xml(changed), "E4"),
    );
  });
});
