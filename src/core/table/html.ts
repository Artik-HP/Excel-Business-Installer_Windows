import { parse } from "parse5";
import { LIMITS } from "./sheet.js";

// HTML → таблицы. parse5 только строит дерево: скрипты не выполняются, ресурсы не загружаются.
type Node = {
  nodeName: string;
  tagName?: string;
  value?: string;
  childNodes?: Node[];
  attrs?: { name: string; value: string }[];
  content?: Node;
};
const kids = (n: Node): Node[] => n.childNodes ?? n.content?.childNodes ?? [];
const attr = (n: Node, name: string) =>
  n.attrs?.find((a) => a.name === name)?.value;

function textOf(node: Node): string {
  if (node.nodeName === "#text") return node.value ?? "";
  if (node.tagName === "br") return " ";
  if (node.tagName === "script" || node.tagName === "style") return "";
  return kids(node).map(textOf).join("");
}
function rowsOf(table: Node): Node[] {
  const rows: Node[] = [];
  const walk = (n: Node) => {
    for (const child of kids(n)) {
      if (child.tagName === "tr") rows.push(child);
      else if (
        child.tagName === "thead" ||
        child.tagName === "tbody" ||
        child.tagName === "tfoot"
      )
        walk(child);
    }
  };
  walk(table);
  return rows;
}
export type HtmlTable = { name: string; matrix: string[][] };

export function readHtmlTables(html: string): HtmlTable[] {
  if (html.length > LIMITS.maxStructuredBytes)
    throw new Error("Максимальный размер HTML — 100 МБ");
  const document = parse(html) as unknown as Node;
  const tables: Node[] = [];
  const find = (n: Node) => {
    for (const child of kids(n)) {
      if (child.tagName === "table") tables.push(child);
      find(child); // вложенные таблицы тоже находятся, но пустые отбрасываются ниже
    }
  };
  find(document);
  const result: HtmlTable[] = [];
  for (const table of tables) {
    const rows = rowsOf(table);
    const matrix: string[][] = [];
    // rowspan: значение остаётся в первой строке, ниже — пустые ячейки
    const pending: number[] = [];
    for (const row of rows) {
      const all: Node[] = [];
      for (const child of kids(row))
        if (child.tagName === "td" || child.tagName === "th") all.push(child);
      const line: string[] = [];
      let column = 0;
      const fillPending = () => {
        while (pending[column] > 0) {
          line.push("");
          pending[column]--;
          column++;
        }
      };
      for (const cell of all) {
        fillPending();
        line.push(textOf(cell).replace(/\s+/g, " ").trim());
        const rowspan = Number(attr(cell, "rowspan") ?? 1);
        const colspan = Math.min(Number(attr(cell, "colspan") ?? 1), 100);
        if (rowspan > 1) pending[column] = rowspan - 1;
        for (let k = 1; k < colspan; k++) line.push("");
        column += Math.max(colspan, 1);
      }
      fillPending();
      if (line.some((c) => c)) matrix.push(line);
      if (matrix.length > LIMITS.maxRows)
        throw new Error(`Лимит: ${LIMITS.maxRows} строк данных`);
    }
    if (matrix.length) {
      const caption = kids(table).find((c) => c.tagName === "caption");
      const label = caption ? textOf(caption).trim() : "";
      result.push({
        name: label ? label.slice(0, 31) : `Таблица ${result.length + 1}`,
        matrix,
      });
    }
  }
  if (!result.length) throw new Error("В HTML не найдено таблиц");
  return result;
}

// ---------- запись ----------
const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export function htmlHeader(title: string, headers: string[]): string {
  return `<!doctype html>
<html lang="ru"><head><meta charset="UTF-8"><title>${escapeHtml(title)}</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;font-size:13px}table{border-collapse:collapse}th,td{border:1px solid #bbb;padding:4px 8px;text-align:left}th{background:#205e58;color:#fff}</style>
</head><body><table><thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>
`;
}
export const htmlRow = (row: (string | number | boolean | null)[]) =>
  `<tr>${row.map((c) => `<td>${escapeHtml(String(c ?? ""))}</td>`).join("")}</tr>\n`;
export const htmlFooter = "</tbody></table></body></html>\n";
