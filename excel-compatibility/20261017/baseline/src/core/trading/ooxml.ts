import JSZip from "jszip";
import { XMLParser } from "fast-xml-parser";
import path from "node:path";
import { utils } from "xlsx";
import type { TradeCell } from "../../shared/trading.js";

export type CellEdit = {
  sheet: string;
  row: number;
  column: number;
  value: TradeCell;
};
const xmlText = (v: string) =>
  v
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
const array = <T>(v: T | T[] | undefined): T[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  parseTagValue: false,
  processEntities: true,
});

/** Patch only changed cell values, leaving every other OOXML part in place.
 * No formula evaluation, external-link refresh, drawing reconstruction or macro execution.
 */
export async function patchWorkbook(
  buffer: Buffer,
  edits: CellEdit[],
): Promise<Buffer> {
  if (!edits.length) return buffer;
  for (const edit of edits) {
    if (typeof edit.value === "number" && !Number.isFinite(edit.value))
      throw new Error("Неконечное число в ячейке");
    if (
      typeof edit.value === "string" &&
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(edit.value)
    )
      throw new Error("Недопустимый символ XML в ячейке");
  }
  const zip = await JSZip.loadAsync(buffer);
  const workbookFile = zip.file("xl/workbook.xml"),
    relsFile = zip.file("xl/_rels/workbook.xml.rels");
  if (!workbookFile || !relsFile) throw new Error("Не найдена структура XLSX");
  const workbookXml = await workbookFile.async("string");
  const workbook = parser.parse(workbookXml).workbook;
  if (!workbook || !workbookXml.includes("</workbook>"))
    throw new Error(
      "Не поддерживается XML-пространство имён книги; экспортируйте торговые таблицы",
    );
  const rels = array<{
    "@Id": string;
    "@Target": string;
    "@TargetMode"?: string;
  }>(parser.parse(await relsFile.async("string")).Relationships?.Relationship);
  const files = new Map<string, string>();
  for (const sheet of array<{ "@name": string; "@r:id": string }>(
    workbook.sheets?.sheet,
  )) {
    const rel = rels.find((r) => r["@Id"] === sheet["@r:id"]);
    if (!rel || rel["@TargetMode"] === "External") continue;
    const entry = rel["@Target"].startsWith("/")
      ? rel["@Target"].slice(1)
      : path.posix.normalize("xl/" + rel["@Target"]);
    if (!entry.startsWith("xl/")) throw new Error("Недопустимая ссылка листа");
    files.set(sheet["@name"], entry);
  }
  const groups = new Map<string, CellEdit[]>();
  for (const edit of edits) {
    const file = files.get(edit.sheet);
    if (!file) throw new Error("Не найден XML листа");
    const rows = groups.get(file) ?? [];
    rows.push(edit);
    groups.set(file, rows);
  }
  for (const [file, changes] of groups) {
    const part = zip.file(file);
    if (!part) throw new Error("Отсутствует XML листа");
    let xml = await part.async("string");
    // Only existing data rows are edited; structural changes use a separate table export.
    const byRow = new Map<number, CellEdit[]>();
    for (const change of changes) {
      const row = byRow.get(change.row) ?? [];
      row.push(change);
      byRow.set(change.row, row);
    }
    xml = xml.replace(
      /<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g,
      (whole, attributes: string, body: string | undefined) => {
        const rowNumber = Number(attributes.match(/\br=["'](\d+)["']/)?.[1]);
        const rowChanges = byRow.get(rowNumber);
        if (!rowChanges) return whole;
        if (whole.startsWith("<") && /^<\w+:/.test(whole))
          throw new Error(
            "Правка namespace-prefixed строк пока не поддерживается; экспортируйте торговую таблицу",
          );
        byRow.delete(rowNumber);
        let contents = body ?? "";
        if (/<\w+:c\b/.test(contents))
          throw new Error(
            "Правка namespace-prefixed ячеек пока не поддерживается; экспортируйте торговую таблицу",
          );
        for (const edit of rowChanges) {
          const address = utils.encode_cell({
            r: edit.row - 1,
            c: edit.column,
          });
          const pattern = new RegExp(
            "<c\\b([^>]*\\br=[\"\\']" +
              address +
              "[\"\\'][^>]*)(?:\\/>|>([\\s\\S]*?)<\\/c>)",
          );
          const existing = contents.match(pattern);
          if (existing && /<(?:\w+:)?f\b/.test(existing[2] ?? ""))
            throw new Error("Запись поверх формулы запрещена");
          const attrs = existing
            ? existing[1]
                .replace(/\s+t=["'][^"']*["']/g, "")
                .replace(/\/\s*$/, "")
            : ' r="' + address + '"';
          const v = edit.value;
          const cell =
            v === null
              ? "<c" + attrs + "/>"
              : typeof v === "number"
                ? "<c" + attrs + "><v>" + v + "</v></c>"
                : typeof v === "boolean"
                  ? "<c" + attrs + ' t="b"><v>' + (v ? 1 : 0) + "</v></c>"
                  : "<c" +
                    attrs +
                    ' t="inlineStr"><is><t xml:space="preserve">' +
                    xmlText(v) +
                    "</t></is></c>";
          if (existing) contents = contents.replace(pattern, () => cell);
          else {
            let inserted = false;
            contents = contents.replace(
              /<c\b[^>]*\br=["']([A-Z]+\d+)["'][^>]*(?:\/>|>[\s\S]*?<\/c>)/g,
              (part, ref: string) => {
                if (!inserted && utils.decode_cell(ref).c > edit.column) {
                  inserted = true;
                  return cell + part;
                }
                return part;
              },
            );
            if (!inserted) contents += cell;
          }
        }
        return "<row" + attributes + ">" + contents + "</row>";
      },
    );
    if (byRow.size)
      throw new Error("Не найдена исходная строка для безопасной правки");
    zip.file(file, xml);
  }
  // All formula caches are stale after any edit, including cross-sheet dependencies.
  for (const file of files.values()) {
    const entry = zip.file(file);
    if (!entry) continue;
    let changed = false;
    const xml = (await entry.async("string")).replace(
      /<(?:\w+:)?c\b[^>]*?(?:\/>|>[\s\S]*?<\/(?:\w+:)?c>)/g,
      (cell) => {
        if (!/<(?:\w+:)?f\b/.test(cell)) return cell;
        changed = true;
        return cell.replace(
          /<(?:\w+:)?v\b[^>]*(?:\/>|>[\s\S]*?<\/(?:\w+:)?v>)/g,
          "",
        );
      },
    );
    if (changed) zip.file(file, xml);
  }
  const calc = '<calcPr calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>';
  zip.file(
    "xl/workbook.xml",
    /<calcPr\b/.test(workbookXml)
      ? workbookXml.replace(/<calcPr\b[^>]*(?:\/>|>[\s\S]*?<\/calcPr>)/, calc)
      : workbookXml.replace("</workbook>", calc + "</workbook>"),
  );
  // Calculation chain is stale, so Excel rebuilds it. Preserve the relationship and an empty valid chain.
  if (zip.file("xl/calcChain.xml"))
    zip.file(
      "xl/calcChain.xml",
      '<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>',
    );
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
