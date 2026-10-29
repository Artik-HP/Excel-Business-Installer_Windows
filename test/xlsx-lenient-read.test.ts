import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { utils, write } from "xlsx";
import { readTableFile } from "../src/core/table/formats";
import { readAttachment } from "../src/core/assistant/attachments";
import { localizeError } from "../src/shared/error-i18n";

// Выгрузки из отчётных систем содержат то, что Excel открывает спокойно, а строгое чтение (правка, перенос) отвергает:
// ячейки с пометкой «ошибка» без значения (219 тысяч таких в годовой выгрузке по магазинам, 27 793 строки) и
// объединённые заголовки разделов среди данных. Файл не прикреплялся к помощнику именно из-за этого; здесь та же
// структура воспроизведена на маленькой книге. Строгость для правки и переноса при этом не ослаблена.
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true });
});
const tmp = async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-lenient-"));
  dirs.push(dir);
  return dir;
};

const text = (value: string) => `<is><t xml:space="preserve">${value}</t></is>`;
const row = (n: number, cells: string) => `<row r="${n}">${cells}</row>`;
const s = (ref: string, value: string) => `<c r="${ref}" t="inlineStr">${text(value)}</c>`;
const header = row(1, s("A1", "SKU") + s("B1", "Название") + s("C1", "Цена"));

/** Книга с заданными строками листа и объединениями; остальные части взяты из книги, записанной ExcelJS. */
async function workbook(rows: string[], merges: string[] = []): Promise<string> {
  const base = new ExcelJS.Workbook();
  base.addWorksheet("Data").addRow(["x"]);
  const zip = await JSZip.loadAsync(Buffer.from(await base.xlsx.writeBuffer()));
  zip.file(
    "xl/worksheets/sheet1.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      `<sheetData>${rows.join("")}</sheetData>` +
      (merges.length
        ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>`
        : "") +
      "</worksheet>",
  );
  const file = path.join(await tmp(), "export.xlsx");
  await fs.writeFile(file, await zip.generateAsync({ type: "nodebuffer" }));
  return file;
}

// Пометка t="e" без значения: тремя способами, как её пишут разные выгрузки.
const blankErrors = [
  header,
  row(2, s("A2", "A-1") + s("B2", "Чай") + '<c r="C2"><v>10</v></c>'),
  row(3, s("A3", "A-2") + '<c r="B3" t="e"/>' + '<c r="C3"><v>20</v></c>'),
  row(4, s("A4", "A-3") + s("B4", "Сахар") + '<c r="C4" t="e"><v></v></c>'),
  row(5, s("A5", "A-4") + '<c r="B5" s="0" t="e"></c>' + '<c r="C5"><v>5</v></c>'),
];
const realError = [
  header,
  row(2, s("A2", "A-1") + s("B2", "Чай") + '<c r="C2" t="e"><v>#DIV/0!</v></c>'),
  row(3, s("A3", "A-2") + s("B3", "Кофе") + '<c r="C3"><v>20</v></c>'),
];

describe("ячейки с пометкой «ошибка» без значения", () => {
  it("читаются как пустые: лист не отвергается, строки и значения на месте", async () => {
    const file = await workbook(blankErrors);
    const [sheet] = (await readTableFile(file)).sheets;
    expect(sheet.headers).toEqual(["SKU", "Название", "Цена"]);
    expect(sheet.rows).toEqual([
      ["A-1", "Чай", "10"],
      ["A-2", "", "20"],
      ["A-3", "Сахар", ""],
      ["A-4", "", "5"],
    ]);
  });

  it("не мешают прикрепить файл к помощнику", async () => {
    const file = await workbook(blankErrors);
    const a = await readAttachment(file);
    expect(a).toMatchObject({ kind: "table", rows: 4, truncated: false });
    expect(a.text).toContain("A-3\tСахар");
  });
});

describe("настоящая ошибка формулы", () => {
  it("по-прежнему отклоняет лист для правки и переноса, но называет код и ячейку", async () => {
    const file = await workbook(realError);
    await expect(readTableFile(file)).rejects.toThrow("Ошибка формулы Excel: #DIV/0! (ячейка C2)");
  });

  it("при чтении «только посмотреть» остаётся текстом ячейки", async () => {
    const file = await workbook(realError);
    const [sheet] = (await readTableFile(file, { errorCells: "keep" })).sheets;
    expect(sheet.rows[0]).toEqual(["A-1", "Чай", "#DIV/0!"]);
  });

  it("не мешает прикрепить файл к помощнику, код ошибки виден модели", async () => {
    const file = await workbook(realError);
    const a = await readAttachment(file);
    expect(a).toMatchObject({ kind: "table", rows: 2 });
    expect(a.text).toContain("A-1\tЧай\t#DIV/0!");
  });
});

describe("объединённые ячейки среди данных", () => {
  // Заголовок раздела («Магазин 1») на две колонки посреди таблицы — обычная выгрузка по магазинам.
  const merged = [
    header,
    row(2, s("A2", "A-1") + s("B2", "Чай") + '<c r="C2"><v>10</v></c>'),
    row(3, s("A3", "Магазин 1") + '<c r="B3" t="e"/>'),
    row(4, s("A4", "A-2") + s("B4", "Кофе") + '<c r="C4"><v>20</v></c>'),
  ];

  it("правке и переносу отказ прежний", async () => {
    const file = await workbook(merged, ["A3:B3"]);
    await expect(readTableFile(file)).rejects.toThrow("Объединённые ячейки данных требуют разделения");
  });

  it("при чтении «только посмотреть» лист читается как есть", async () => {
    const file = await workbook(merged, ["A3:B3"]);
    const [sheet] = (await readTableFile(file, { mergedCells: "ignore" })).sheets;
    expect(sheet.rows.map((r) => r[0])).toEqual(["A-1", "Магазин 1", "A-2"]);
  });

  it("вложение чата читается целиком: пустые «ошибки», объединение и настоящая ошибка в одной книге", async () => {
    const file = await workbook(
      [...merged, row(5, s("A5", "A-3") + s("B5", "Мёд") + '<c r="C5" t="e"><v>#N/A</v></c>')],
      ["A3:B3"],
    );
    const a = await readAttachment(file);
    expect(a).toMatchObject({ kind: "table", rows: 4, truncated: false });
    expect(a.text).toContain("Магазин 1");
    expect(a.text).toContain("#N/A");
  });
});

describe("формула без сохранённого результата", () => {
  it("называет ячейку и подсказывает, что сделать", async () => {
    const file = await workbook([
      header,
      row(2, s("A2", "A-1") + s("B2", "Чай") + "<c r=\"C2\"><f>5+5</f></c>"),
    ]);
    await expect(readTableFile(file)).rejects.toThrow(
      "Формула без сохранённого результата (ячейка C2): откройте файл в Excel и сохраните его",
    );
  });
});

describe("старый формат XLS", () => {
  async function xls(): Promise<string> {
    const ws = utils.aoa_to_sheet([
      ["SKU", "Цена"],
      ["A-1", 10],
      ["A-2", 20],
    ]);
    ws["B3"] = { t: "e", v: 7, w: "#DIV/0!" };
    const wb = utils.book_new();
    utils.book_append_sheet(wb, ws, "Data");
    const file = path.join(await tmp(), "old.xls");
    await fs.writeFile(file, write(wb, { type: "buffer", bookType: "biff8" }));
    return file;
  }

  it("ошибка формулы: отказ называет ячейку, просмотр оставляет код текстом", async () => {
    const file = await xls();
    await expect(readTableFile(file)).rejects.toThrow("Ошибка формулы Excel: #DIV/0! (ячейка B3)");
    const [sheet] = (await readTableFile(file, { errorCells: "keep" })).sheets;
    expect(sheet.rows).toEqual([
      ["A-1", "10"],
      ["A-2", "#DIV/0!"],
    ]);
  });
});

describe("сообщения для украинского и английского интерфейса", () => {
  it("переводятся с подстановкой кода и адреса ячейки", () => {
    const failure = "Ошибка формулы Excel: #DIV/0! (ячейка C2)";
    expect(localizeError(failure, "en")).toBe("Excel formula error: #DIV/0! (cell C2)");
    expect(localizeError(failure, "uk")).toBe("Помилка формули Excel: #DIV/0! (клітинка C2)");
    const unsaved = "Формула без сохранённого результата (ячейка B2): откройте файл в Excel и сохраните его";
    expect(localizeError(unsaved, "en")).toBe("Formula without a saved result (cell B2): open the file in Excel and save it");
    expect(localizeError(unsaved, "uk")).toBe("Формула без збереженого результату (клітинка B2): відкрийте файл в Excel і збережіть його");
  });
});
