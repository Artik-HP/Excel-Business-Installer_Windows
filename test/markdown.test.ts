import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseGuide, parseInline, plain, sectionMatches, slugOf, type Block, type Guide } from "../src/renderer/markdown";
import { ru } from "../src/renderer/i18n";

// Разбор Markdown встроенной инструкции и проверка самого файла docs/USER_GUIDE_RU.md: инструкция входит в окно
// программы (раздел «Справка»), поэтому битая ссылка или забытый раздел меню — это ошибка продукта, а не текста.
const sample = `# Название

Вступление.

## Первый раздел

Абзац с **жирным**, \`кодом\` и [ссылкой](#второй-раздел).
Вторая строка того же абзаца.

- пункт один
  продолжение пункта
- пункт два
  - вложенный а
  - вложенный б
- пункт три

1. шаг первый
2. шаг второй

> **Совет:** держите копию.

> **Важно:** не удаляйте.

> Просто заметка.

| Колонка | Значение |
|---|---|
| A | **1** |
| B | \`2\` |

---

### Подраздел

## Второй раздел

Текст.

## Второй раздел

Повтор названия.
`;

const kinds = (blocks: Block[]) => blocks.map((b) => b.kind);

describe("строки", () => {
  it("жирный, код и внутренняя ссылка", () => {
    expect(parseInline("а **б** в `г` д [е](#ж) з")).toEqual([
      { kind: "text", text: "а " },
      { kind: "bold", text: "б" },
      { kind: "text", text: " в " },
      { kind: "code", text: "г" },
      { kind: "text", text: " д " },
      { kind: "link", text: "е", id: "ж" },
      { kind: "text", text: " з" },
    ]);
  });
  it("внешняя ссылка остаётся обычным текстом: клик по ней не должен уводить окно со страницы", () => {
    const parts = parseInline("[сайт](https://example.com)");
    expect(parts.every((p) => p.kind === "text")).toBe(true);
    expect(plain(parts)).toBe("[сайт](https://example.com)");
  });
  it("идентификаторы заголовков: буквы и цифры, повтор получает номер", () => {
    const taken = new Map<string, number>();
    expect(slugOf("Склады и остатки", taken)).toBe("склады-и-остатки");
    expect(slugOf("Склады и остатки", taken)).toBe("склады-и-остатки-2");
    expect(slugOf("???", taken)).toBe("razdel");
  });
});

describe("блоки", () => {
  const guide = parseGuide(sample);
  it("заголовок книги, вступление и разделы", () => {
    expect(guide.title).toBe("Название");
    expect(kinds(guide.intro)).toEqual(["paragraph"]);
    expect(guide.sections.map((s) => s.id)).toEqual(["первый-раздел", "второй-раздел", "второй-раздел-2"]);
    expect(guide.sections[0].subsections).toEqual([{ id: "подраздел", title: "Подраздел" }]);
  });
  it("абзац склеивает строки, внутри разбирается разметка", () => {
    const paragraph = guide.sections[0].blocks[0];
    expect(paragraph.kind).toBe("paragraph");
    const text = plain((paragraph as Extract<Block, { kind: "paragraph" }>).inline);
    expect(text).toBe("Абзац с жирным, кодом и ссылкой. Вторая строка того же абзаца.");
  });
  it("списки: продолжение пункта, вложенные пункты, нумерованный список", () => {
    const lists = guide.sections[0].blocks.filter((b) => b.kind === "list") as Extract<Block, { kind: "list" }>[];
    // вложенный список живёт внутри пункта, а не отдельным блоком: в корне только маркированный и нумерованный
    expect(lists).toHaveLength(2);
    const [bullets, numbered] = lists;
    expect(bullets.ordered).toBe(false);
    expect(bullets.items.map((i) => plain(i.inline))).toEqual(["пункт один продолжение пункта", "пункт два", "пункт три"]);
    expect(bullets.items[1].children).toHaveLength(1);
    const inner = bullets.items[1].children[0] as Extract<Block, { kind: "list" }>;
    expect(inner.items.map((i) => plain(i.inline))).toEqual(["вложенный а", "вложенный б"]);
    expect(numbered.ordered).toBe(true);
    expect(numbered.items.map((i) => plain(i.inline))).toEqual(["шаг первый", "шаг второй"]);
  });
  it("цитаты: совет, предупреждение, заметка", () => {
    const notes = guide.sections[0].blocks.filter((b) => b.kind === "note") as Extract<Block, { kind: "note" }>[];
    expect(notes.map((n) => n.tone)).toEqual(["tip", "warn", "note"]);
  });
  it("таблица и горизонтальная черта", () => {
    const table = guide.sections[0].blocks.find((b) => b.kind === "table") as Extract<Block, { kind: "table" }>;
    expect(table.header.map(plain)).toEqual(["Колонка", "Значение"]);
    expect(table.rows.map((r) => r.map(plain))).toEqual([
      ["A", "1"],
      ["B", "2"],
    ]);
    expect(guide.sections[0].blocks.some((b) => b.kind === "rule")).toBe(true);
  });
  it("поиск: все слова запроса, любой регистр", () => {
    const [first, second] = guide.sections;
    expect(sectionMatches(first, "ЖИРН")).toBe(true);
    expect(sectionMatches(first, "жирным копию")).toBe(true);
    expect(sectionMatches(first, "жирным несуществующее")).toBe(false);
    expect(sectionMatches(second, "жирным")).toBe(false);
    expect(sectionMatches(second, "")).toBe(true);
  });
  it("перевод строк Windows не ломает разбор", () => {
    expect(parseGuide(sample.replace(/\n/g, "\r\n")).sections).toHaveLength(3);
  });
});

describe("инструкция docs/USER_GUIDE_RU.md", () => {
  const source = fs.readFileSync(path.resolve("docs/USER_GUIDE_RU.md"), "utf8");
  const guide: Guide = parseGuide(source);
  const allBlocks = (blocks: Block[]): Block[] =>
    blocks.flatMap((b) => (b.kind === "list" ? [b, ...b.items.flatMap((i) => allBlocks(i.children))] : [b]));
  const everything = [...guide.intro, ...guide.sections.flatMap((s) => s.blocks)];
  const headingIds = [
    ...everything.filter((b): b is Extract<Block, { kind: "heading" }> => b.kind === "heading").map((h) => h.id),
    ...guide.sections.map((s) => s.id),
  ];

  it("есть название, вступление и достаточно подробные разделы", () => {
    expect(guide.title).not.toBe("");
    expect(guide.sections.length).toBeGreaterThanOrEqual(15);
    for (const section of guide.sections) expect(section.blocks.length, section.title).toBeGreaterThan(0);
    // «очень подробная»: сотни строк текста, а не краткая памятка
    expect(source.split("\n").length).toBeGreaterThan(600);
  });
  it("идентификаторы заголовков не повторяются", () => {
    expect(new Set(headingIds).size).toBe(headingIds.length);
  });
  it("каждая внутренняя ссылка ведёт на существующий заголовок", () => {
    const links: { id: string; text: string }[] = [];
    const collect = (parts: ReturnType<typeof parseInline>) => {
      for (const p of parts) if (p.kind === "link") links.push({ id: p.id, text: p.text });
    };
    for (const block of allBlocks(everything)) {
      if (block.kind === "paragraph" || block.kind === "note") collect(block.inline);
      if (block.kind === "list") for (const item of block.items) collect(item.inline);
      if (block.kind === "table") for (const row of [block.header, ...block.rows]) for (const cell of row) collect(cell);
    }
    expect(links.length).toBeGreaterThan(5);
    const missing = links.filter((l) => !headingIds.includes(l.id));
    expect(missing).toEqual([]);
  });
  it("в тексте не осталось неразобранной разметки", () => {
    const texts: string[] = [];
    for (const block of allBlocks(everything)) {
      if (block.kind === "paragraph" || block.kind === "note") texts.push(plain(block.inline));
      if (block.kind === "list") for (const item of block.items) texts.push(plain(item.inline));
      if (block.kind === "table") for (const row of [block.header, ...block.rows]) for (const cell of row) texts.push(plain(cell));
    }
    const dirty = texts.filter((t) => /\*\*|`|\]\(|^#{1,4}\s/.test(t));
    expect(dirty).toEqual([]);
  });
  it("описан каждый раздел меню программы (новый раздел без описания в инструкции — красный тест)", () => {
    const sections = [
      "home", "products", "stock", "sales", "stores", "suppliers", "purchasing", "pricelists", "excel", "xfer",
      "smartmove", "analytics", "reports", "documents", "automation", "integrations", "assistant", "history", "settings", "help",
    ] as const;
    const text = source.toLowerCase();
    const missing = sections.filter((key) => !text.includes(ru[key].toLowerCase()));
    expect(missing).toEqual([]);
  });
});
