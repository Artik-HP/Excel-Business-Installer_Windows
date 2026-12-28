import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import ExcelJS from "exceljs";
import { assertDocumentOutput } from "../database.js";
import type {
  DocBlock,
  DocCell,
  DocModel,
  DocNumber,
  DocTable,
} from "../../shared/documents.js";
import { label } from "./strings.js";
import { removeStaleSiblingTemps } from "../table/stale-temps.js";
import { replaceFile } from "../atomic-file.js";

// Документ → книга XLSX: шапка, стороны, таблицы с настоящими числами (а не строками), итоги.
const GREEN = "FF205E58";
const NUMBER_FORMAT: Record<DocNumber["fmt"], string> = {
  money: "#,##0.00",
  qty: "#,##0.###",
  int: "#,##0",
  percent: "0.0%",
};

/** Имя листа: до 31 знака без символов, запрещённых в Excel. */
const sheetName = (title: string) =>
  title
    .replace(/[\][:*?/\\]/g, " ")
    .trim()
    .slice(0, 31) || "StoreFlow";
const textOf = (c: DocCell) => (typeof c === "string" ? c : c.text);

export async function writeModelXlsx(
  model: DocModel,
  file: string,
  profileDirectory: string,
): Promise<void> {
  assertDocumentOutput(file, profileDirectory, ".xlsx");
  const book = new ExcelJS.Workbook();
  book.creator = "StoreFlow";
  book.title = model.title;
  const sheet = book.addWorksheet(sheetName(model.title), {
    pageSetup: {
      paperSize: 9,
      orientation: model.page.landscape ? "landscape" : "portrait",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });
  const widths: number[] = [];
  const track = (column: number, text: string) => {
    widths[column] = Math.max(
      widths[column] ?? 10,
      Math.min(60, text.length + 2),
    );
  };
  const put = (
    values: (string | number | null)[],
    style: Partial<ExcelJS.Font> = {},
  ) => {
    const row = sheet.addRow(values);
    row.font = { name: "Calibri", size: 11, ...style };
    values.forEach((v, i) => {
      if (typeof v === "string") track(i, v);
    });
    return row;
  };
  const blank = () => sheet.addRow([]);

  if (model.company.name) put([model.company.name], { bold: true, size: 13 });
  for (const line of model.company.lines)
    put([line], { color: { argb: "FF555555" } });
  if (model.company.name || model.company.lines.length) blank();
  put(
    [
      model.title,
      [model.number ? `№ ${model.number}` : "", model.date]
        .filter(Boolean)
        .join(" · "),
    ],
    { bold: true, size: 15, color: { argb: GREEN } },
  );
  blank();
  for (const party of model.parties) {
    put([party.label, party.lines.join(", ")], { bold: false });
    sheet.lastRow!.getCell(1).font = { bold: true };
  }
  for (const m of model.meta) {
    put([m.label, m.value]);
    sheet.lastRow!.getCell(1).font = { bold: true };
  }
  if (model.parties.length || model.meta.length) blank();

  const writeTable = (t: DocTable) => {
    if (t.title)
      put([t.title], { bold: true, size: 12, color: { argb: GREEN } });
    const head = put(
      t.columns.map((c) => c.label),
      { bold: true, color: { argb: "FFFFFFFF" } },
    );
    head.eachCell((cell) => {
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: GREEN },
      };
    });
    t.columns.forEach((c, i) => track(i, c.label));
    const writeRow = (cells: DocCell[], bold: boolean) => {
      const row = sheet.addRow(
        cells.map((c) => (typeof c === "string" ? c : c.n)),
      );
      row.font = { name: "Calibri", size: 11, bold };
      cells.forEach((c, i) => {
        const cell = row.getCell(i + 1);
        track(i, textOf(c));
        if (typeof c !== "string") {
          cell.numFmt = NUMBER_FORMAT[c.fmt];
          cell.alignment = { horizontal: "right" };
        } else if (t.columns[i]?.align === "right") {
          cell.alignment = { horizontal: "right" };
        }
        if (bold)
          cell.border = { top: { style: "thin" }, bottom: { style: "thin" } };
      });
    };
    for (const r of t.rows) writeRow(r, false);
    if (t.totals) writeRow(t.totals, true);
    blank();
  };
  const writeBlock = (b: DocBlock) => {
    switch (b.type) {
      case "table":
        return writeTable(b.table);
      case "kpis":
        for (const k of b.items) put([k.label, k.value, k.delta ?? ""]);
        blank();
        return;
      case "text":
        if (b.title) put([b.title], { bold: true });
        put([b.text]);
        blank();
        return;
      case "tags":
        return writeTable({
          columns: (["name", "price", "sku", "unit", "barcode"] as const).map(
            (key) => ({ label: label(model.lang, key) }),
          ),
          rows: b.tags.map((tag) => [
            tag.name,
            tag.price,
            tag.sku,
            tag.unit,
            tag.code?.value ?? "",
          ]),
        });
    }
  };
  model.blocks.forEach(writeBlock);

  for (const s of model.summary) {
    const row = sheet.addRow([
      s.label,
      typeof s.value === "string" ? s.value : s.value.n,
    ]);
    row.font = { name: "Calibri", size: 11, bold: !!s.strong };
    if (typeof s.value !== "string") {
      row.getCell(2).numFmt = NUMBER_FORMAT[s.value.fmt];
      row.getCell(2).alignment = { horizontal: "right" };
    }
    track(0, s.label);
  }
  if (model.summary.length) blank();
  if (model.notes) {
    put([model.notes]);
    blank();
  }
  model.signatures.forEach((s) => put([s + ": ______________________"]));
  if (model.footer)
    put([model.footer], { italic: true, color: { argb: "FF666666" } });
  if (model.disclaimer)
    put([model.disclaimer], {
      italic: true,
      size: 9,
      color: { argb: "FF666666" },
    });

  widths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
  // Длинные одиночные строки (примечания, оговорка) не должны растягивать первый столбец.
  sheet.getColumn(1).width = Math.min(sheet.getColumn(1).width ?? 10, 40);

  // Старые «…<uuid>.tmp» от прерванной записи этого же файла (src/core/table/stale-temps.ts).
  await removeStaleSiblingTemps(file);
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    await book.xlsx.writeFile(temp);
    assertDocumentOutput(file, profileDirectory, ".xlsx");
    await replaceFile(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}
