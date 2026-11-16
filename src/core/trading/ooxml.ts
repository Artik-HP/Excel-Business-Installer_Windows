import JSZip from "jszip";
import { XMLParser } from "fast-xml-parser";
import path from "node:path";
import { utils } from "xlsx";
import type { TradeCell } from "../../shared/trading.js";
import { encodeXstring } from "../table/xstring.js";

export type CellEdit = {
  sheet: string;
  row: number;
  column: number;
  value: TradeCell;
  /** Only explicit formula actions set this; ordinary imported strings stay strings. */
  formula?: string;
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
    if (
      edit.formula !== undefined &&
      (!edit.formula ||
        edit.formula.length > 8192 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(
          edit.formula,
        ))
    )
      throw new Error("Недопустимая формула XML");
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
    "@Type"?: string;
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
          // `vm` — ссылка на метаданные значения (связанные типы данных Excel 365: «Акции», «География»): ячейка с
          // новым значением больше не такой тип, и устаревшая ссылка на метаданные остаться в ней не должна.
          const attrs = existing
            ? existing[1]
                .replace(/\s+t=["'][^"']*["']/g, "")
                .replace(/\s+vm=["'][^"']*["']/g, "")
                .replace(/\/\s*$/, "")
            : ' r="' + address + '"';
          const v = edit.value;
          const cell =
            edit.formula !== undefined
              ? "<c" + attrs + "><f>" + xmlText(edit.formula) + "</f></c>"
              : v === null
                ? "<c" + attrs + "/>"
                : typeof v === "number"
                  ? "<c" + attrs + "><v>" + v + "</v></c>"
                  : typeof v === "boolean"
                    ? "<c" + attrs + ' t="b"><v>' + (v ? 1 : 0) + "</v></c>"
                    : "<c" +
                      attrs +
                      ' t="inlineStr"><is><t xml:space="preserve">' +
                      encodeXstring(v) +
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
    xml = xml.replace(
      /<dimension\b[^>]*\bref=["']([^"']+)["'][^>]*\/>/,
      (tag, ref: string) => {
        const range = utils.decode_range(ref);
        for (const edit of changes) {
          range.s.r = Math.min(range.s.r, edit.row - 1);
          range.s.c = Math.min(range.s.c, edit.column);
          range.e.r = Math.max(range.e.r, edit.row - 1);
          range.e.c = Math.max(range.e.c, edit.column);
        }
        return tag.replace(ref, utils.encode_range(range));
      },
    );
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
  // Retain iteration, precision, reference mode and other original settings.
  const updateCalc = (element: string) => {
    const end = element.indexOf(">") + 1;
    let result = element.slice(0, end);
    for (const name of ["fullCalcOnLoad", "forceFullCalc"]) {
      const attribute = new RegExp(`\\b${name}\\s*=\\s*["'][^"']*["']`);
      result = attribute.test(result)
        ? result.replace(attribute, `${name}="1"`)
        : result.replace(
            /\s*\/?>(?=[^>]*$)/,
            (closing) => ` ${name}="1"` + closing,
          );
    }
    return result + element.slice(end);
  };
  const calc = '<calcPr calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>';
  // CT_Workbook is ordered: calcPr precedes oleSize/customWorkbookViews/.../extLst.
  const following =
    /<(?:oleSize|customWorkbookViews|pivotCaches|smartTagPr|smartTagTypes|webPublishing|fileRecoveryPr|webPublishObjects|extLst)\b/;
  zip.file(
    "xl/workbook.xml",
    /<calcPr\b/.test(workbookXml)
      ? workbookXml.replace(
          /<calcPr\b[^>]*(?:\/>|>[\s\S]*?<\/calcPr>)/,
          updateCalc,
        )
      : following.test(workbookXml)
        ? workbookXml.replace(following, (start) => calc + start)
        : workbookXml.replace("</workbook>", calc + "</workbook>"),
  );
  // A stale chain must be removed with its relationships, not replaced by an empty chain.
  const chains = rels.filter(
    (r) =>
      r["@Type"]?.endsWith("/calcChain") && r["@TargetMode"] !== "External",
  );
  const removed = new Set<string>();
  for (const rel of chains) {
    const target = rel["@Target"].startsWith("/")
      ? rel["@Target"].slice(1)
      : path.posix.normalize("xl/" + rel["@Target"]);
    if (!target.startsWith("xl/"))
      throw new Error("Недопустимая ссылка цепочки вычислений");
    zip.remove(target);
    removed.add("/" + target);
  }
  if (chains.length) {
    zip.file(
      "xl/_rels/workbook.xml.rels",
      (await relsFile.async("string")).replace(
        /<Relationship\b[^>]*\/>/g,
        (tag) =>
          /\bType\s*=\s*["'][^"']*\/calcChain["']/.test(tag) ? "" : tag,
      ),
    );
    const types = zip.file("[Content_Types].xml");
    if (types)
      zip.file(
        "[Content_Types].xml",
        (await types.async("string")).replace(/<Override\b[^>]*\/>/g, (tag) =>
          removed.has(tag.match(/\bPartName\s*=\s*["']([^"']+)["']/)?.[1] ?? "")
            ? ""
            : tag,
        ),
      );
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
