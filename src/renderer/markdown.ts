// Разбор Markdown для встроенной инструкции (docs/USER_GUIDE_RU.md). Поддерживается ровно то, что в ней используется:
// заголовки, абзацы, вложенные списки, таблицы, цитаты-подсказки, горизонтальная черта и в строках — **жирный**,
// `код` и внутренние ссылки [текст](#раздел). Результат — обычные данные, окно строит из них элементы React, а не HTML:
// текст инструкции никогда не попадает в разметку как код. Внешние ссылки не поддерживаются: клик по ним уводил бы окно
// программы со страницы.

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; text: string; id: string };
export type ListItem = { inline: Inline[]; children: Block[] };
export type Block =
  | { kind: "heading"; level: 1 | 2 | 3 | 4; text: string; id: string }
  | { kind: "paragraph"; inline: Inline[] }
  | { kind: "list"; ordered: boolean; items: ListItem[] }
  /** Цитата-подсказка: «Совет», «Важно» (по первому слову жирным) или обычная заметка. */
  | { kind: "note"; tone: "tip" | "warn" | "note"; inline: Inline[] }
  | { kind: "table"; header: Inline[][]; rows: Inline[][][] }
  | { kind: "rule" };
export type Section = {
  id: string;
  title: string;
  blocks: Block[];
  /** Подзаголовки третьего уровня: для оглавления. */
  subsections: { id: string; title: string }[];
  /** Весь текст раздела в нижнем регистре: по нему работает поиск. */
  text: string;
};
export type Guide = { title: string; intro: Block[]; sections: Section[] };

/** Строка со знаками разметки без самой разметки: для поиска и подписей. */
export function plain(inline: Inline[]): string {
  return inline.map((part) => part.text).join("");
}

export function parseInline(source: string): Inline[] {
  const result: Inline[] = [];
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(#([^)\s]+)\)/g;
  let last = 0;
  let found: RegExpExecArray | null;
  while ((found = pattern.exec(source))) {
    if (found.index > last) result.push({ kind: "text", text: source.slice(last, found.index) });
    if (found[1] !== undefined) result.push({ kind: "bold", text: found[1] });
    else if (found[2] !== undefined) result.push({ kind: "code", text: found[2] });
    else result.push({ kind: "link", text: found[3], id: found[4] });
    last = found.index + found[0].length;
  }
  if (last < source.length) result.push({ kind: "text", text: source.slice(last) });
  return result;
}

/** Идентификатор заголовка: буквы и цифры (в том числе кириллица) через дефис; повторы получают номер. */
export function slugOf(text: string, taken: Map<string, number>): string {
  const base =
    text
      .toLowerCase()
      .replace(/[`*_]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "") || "razdel";
  const seen = taken.get(base) ?? 0;
  taken.set(base, seen + 1);
  return seen ? `${base}-${seen + 1}` : base;
}

const LIST_LINE = /^(\s*)([-*]|\d+[.)])\s+(.*)$/;
const RULE = /^(-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const indentOf = (line: string) => line.length - line.trimStart().length;
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => parseInline(cell.trim()));

function startsBlock(line: string, next: string | undefined): boolean {
  return (
    /^#{1,4}\s/.test(line) ||
    /^>/.test(line) ||
    RULE.test(line) ||
    LIST_LINE.test(line) ||
    (line.trimStart().startsWith("|") && next !== undefined && TABLE_SEPARATOR.test(next))
  );
}

function parseBlocks(lines: string[], taken: Map<string, number>): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const text = heading[2].replace(/[`*]/g, "");
      blocks.push({ kind: "heading", level: heading[1].length as 1 | 2 | 3 | 4, text, id: slugOf(text, taken) });
      i++;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: "rule" });
      i++;
      continue;
    }
    if (line.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) quote.push(lines[i++].replace(/^>\s?/, ""));
      const text = quote.join(" ").trim();
      const tone = /^\*\*(Совет|Подсказка)/i.test(text)
        ? "tip"
        : /^\*\*(Важно|Осторожно|Внимание|Опасно)/i.test(text)
          ? "warn"
          : "note";
      blocks.push({ kind: "note", tone, inline: parseInline(text) });
      continue;
    }
    if (line.trimStart().startsWith("|") && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1])) {
      const header = cells(line);
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i].trimStart().startsWith("|")) rows.push(cells(lines[i++]));
      blocks.push({ kind: "table", header, rows });
      continue;
    }
    if (LIST_LINE.test(line)) {
      // Весь список с вложенными пунктами и продолжениями строк, включая одиночные пустые строки между пунктами.
      const region: string[] = [];
      const head = LIST_LINE.exec(line)!;
      const baseIndent = head[1].length;
      const headOrdered = /\d/.test(head[2]);
      // Другой вид маркера на том же уровне («1.» после «-») начинает новый список, а не продолжает прежний.
      const otherKind = (text: string) => {
        const m = LIST_LINE.exec(text);
        return m !== null && m[1].length <= baseIndent && /\d/.test(m[2]) !== headOrdered;
      };
      while (i < lines.length) {
        const current = lines[i];
        if (!current.trim()) {
          let k = i + 1;
          while (k < lines.length && !lines[k].trim()) k++;
          if (k < lines.length && !otherKind(lines[k]) && (LIST_LINE.test(lines[k]) || indentOf(lines[k]) >= 2)) {
            region.push("");
            i++;
            continue;
          }
          break;
        }
        if (otherKind(current)) break;
        if (LIST_LINE.test(current) || indentOf(current) >= 2) {
          region.push(current);
          i++;
          continue;
        }
        break;
      }
      blocks.push(parseList(region, taken));
      continue;
    }
    // абзац: строки до пустой строки или до начала другого блока
    const paragraph: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) paragraph.push(lines[i++].trim());
    blocks.push({ kind: "paragraph", inline: parseInline(paragraph.join(" ")) });
  }
  return blocks;
}

function parseList(region: string[], taken: Map<string, number>): Block {
  const first = LIST_LINE.exec(region.find((l) => l.trim())!)!;
  const base = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items: { text: string; child: string[] }[] = [];
  for (const line of region) {
    const item = LIST_LINE.exec(line);
    if (item && item[1].length <= base) items.push({ text: item[3], child: [] });
    else if (items.length) items[items.length - 1].child.push(line);
  }
  return {
    kind: "list",
    ordered,
    items: items.map(({ text, child }) => {
      // Продолжение текста пункта — до первого вложенного пункта; остальное разбирается как вложенные блоки.
      const split = child.findIndex((l) => LIST_LINE.test(l));
      const continuation = (split === -1 ? child : child.slice(0, split)).map((l) => l.trim()).filter(Boolean);
      const nested = split === -1 ? [] : child.slice(split);
      const strip = nested.length ? Math.min(...nested.filter((l) => l.trim()).map(indentOf)) : 0;
      return {
        inline: parseInline([text, ...continuation].join(" ")),
        children: parseBlocks(nested.map((l) => l.slice(strip)), taken),
      };
    }),
  };
}

function textOfBlock(block: Block): string {
  switch (block.kind) {
    case "heading":
      return block.text;
    case "paragraph":
    case "note":
      return plain(block.inline);
    case "list":
      return block.items.map((item) => plain(item.inline) + " " + item.children.map(textOfBlock).join(" ")).join(" ");
    case "table":
      return [block.header, ...block.rows].map((row) => row.map(plain).join(" ")).join(" ");
    default:
      return "";
  }
}

export function parseGuide(markdown: string): Guide {
  const taken = new Map<string, number>();
  const blocks = parseBlocks(markdown.replace(/\r\n?/g, "\n").split("\n"), taken);
  let title = "";
  const intro: Block[] = [];
  const sections: Section[] = [];
  for (const block of blocks) {
    if (block.kind === "heading" && block.level === 1 && !title) {
      title = block.text;
      continue;
    }
    if (block.kind === "heading" && block.level === 2) {
      sections.push({ id: block.id, title: block.text, blocks: [], subsections: [], text: "" });
      continue;
    }
    const current = sections.at(-1);
    if (!current) {
      intro.push(block);
      continue;
    }
    if (block.kind === "heading" && block.level === 3) current.subsections.push({ id: block.id, title: block.text });
    current.blocks.push(block);
  }
  for (const section of sections)
    section.text = (section.title + " " + section.blocks.map(textOfBlock).join(" ")).toLowerCase();
  return { title, intro, sections };
}

/** Раздел подходит под запрос, если в нём есть все слова запроса (в любом порядке и регистре). */
export function sectionMatches(section: Section, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.every((word) => section.text.includes(word));
}
