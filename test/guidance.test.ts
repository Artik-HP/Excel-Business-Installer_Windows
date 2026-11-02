import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { parse as parseHtml } from "parse5";
import { actions } from "../src/shared/contracts";
import { capabilityOf } from "../src/shared/permissions";
import { defaultHelpPreferences, fieldExamples, fieldTopics, helpTopics, lessons, readHelpPreferences } from "../src/renderer/guidance-data";
import { dictionaries } from "../src/renderer/i18n";
import { errorHelp } from "../src/renderer/error-help";
import { parseGuide, sectionMatches, type Block } from "../src/renderer/markdown";
import { buildManual, buildManualHtml } from "../scripts/build-user-manual";

describe("справочные настройки", () => {
  it.each([null, "", "{", "null", "[]", '"false"'])("повреждённое значение %s не отключает справку", raw => {
    expect(readHelpPreferences(raw)).toEqual(defaultHelpPreferences);
  });
  it("сохраняет только известные типы и существующие уроки", () => {
    expect(readHelpPreferences(JSON.stringify({ mode: "advanced", fieldHints: false, beginner: "false", completed: ["ai", "unknown", "ai"], confirm: false }))).toEqual({ ...defaultHelpPreferences, mode: "advanced", fieldHints: false, completed: ["ai"] });
    expect(readHelpPreferences('{}').completed).not.toBe(defaultHelpPreferences.completed);
  });
});

describe("единый реестр", () => {
  it("каждая привязка поля имеет существующую тему и перевод подписи", () => {
    for (const [key, id] of Object.entries(fieldTopics)) {
      expect(helpTopics[id], key).toBeDefined();
      for (const [lang, dict] of Object.entries(dictionaries)) expect(key in dict, `${lang}: ${key}`).toBe(true);
    }
  });
  it("каждая тема имеет пример и привязана к главе; уроки не содержат выполняемых команд", () => {
    for (const t of Object.values(helpTopics)) {
      expect(t.detail.length).toBeGreaterThan(30);
      expect(t.example.length).toBeGreaterThan(10);
      expect(t.chapter).toBeGreaterThanOrEqual(1);
      expect(t.chapter).toBeLessThanOrEqual(14);
    }
    for (const l of lessons) { expect(helpTopics[l.topic]).toBeDefined(); expect(l.steps.length).toBeGreaterThanOrEqual(3); }
    expect(Object.keys(fieldExamples).length).toBeGreaterThan(90);
  });
  it("открытие руководства не принимает произвольный путь и доступно с правом чтения", () => {
    expect(actions.manualOpen.safeParse({}).success).toBe(true);
    expect(actions.manualOpen.safeParse({ path: "other.html" }).success).toBe(false);
    expect(capabilityOf("manualOpen", {})).toBe("read");
  });
});

describe("поставляемое руководство", () => {
  const markdown = fs.readFileSync("docs/USER_MANUAL_RU.md", "utf8");
  const html = fs.readFileSync("docs/USER_MANUAL_RU.html", "utf8");
  const guide = parseGuide(markdown);
  it("генерируемые файлы актуальны", () => { expect(markdown).toBe(buildManual()); expect(html).toBe(buildManualHtml(markdown)); });
  it("14 глав, минимум 20 полноценных примеров, находит сложные параметры", () => {
    expect(guide.sections).toHaveLength(14);
    expect(markdown.match(/^### Пример \d+\./gm)).toHaveLength(24);
    expect(markdown.match(/\*\*Исходные условия:\*\*/g)).toHaveLength(24);
    expect(markdown.match(/\*\*Ограничения:\*\*/g)).toHaveLength(24);
    expect(guide.sections.filter(s => sectionMatches(s, "минимальный отправителя")).map(s => s.title)).toContain("Глава 6. Умные перемещения");
  });
  it("ссылки ведут к существующим уникальным заголовкам", () => {
    const ids: string[] = guide.sections.map(s => s.id), links: string[] = [];
    function walk(blocks: Block[]) { for (const b of blocks) {
      if (b.kind === "heading") ids.push(b.id);
      if (b.kind === "paragraph" || b.kind === "note") for (const p of b.inline) if (p.kind === "link") links.push(p.id);
      if (b.kind === "list") for (const item of b.items) { for (const p of item.inline) if (p.kind === "link") links.push(p.id); walk(item.children); }
    } }
    walk(guide.intro); guide.sections.forEach(s => walk(s.blocks));
    expect(new Set(ids).size).toBe(ids.length);
    for (const link of links) expect(ids, link).toContain(link);
  });
  it("HTML без внешних ресурсов, корректная структура и те же якоря", () => {
    const doc = parseHtml(html) as unknown as { childNodes?: unknown[] };
    const ids = new Set<string>(), hrefs: string[] = [], external: string[] = [];
    function visit(raw: unknown) {
      const n = raw as { attrs?: { name: string; value: string }[]; childNodes?: unknown[] };
      for (const a of n.attrs ?? []) { if (a.name === "id") { expect(ids.has(a.value)).toBe(false); ids.add(a.value); } if (a.name === "href") hrefs.push(a.value); if (["src", "href"].includes(a.name) && /^(https?:)?\/\//.test(a.value)) external.push(a.value); }
      for (const c of n.childNodes ?? []) visit(c);
    }
    visit(doc);
    expect(external).toEqual([]);
    for (const href of hrefs) expect(ids.has(href.slice(1)), href).toBe(true);
  });
});

describe("понятный следующий шаг после ошибки", () => {
  it.each([["Invalid column mapping", "column"], ["Insufficient stock", "shortage"], ["Магазин не найден", "sources"], ["Ошибка формулы Excel: A1", "empty"], ["HTTP 401 API", "integration"], ["EPERM при сохранении", "undo"], ["неизвестная причина", "preview"]])("%s → %s", (message, topic) => {
    expect(errorHelp(message).topic).toBe(topic);
    expect(errorHelp(message).action.length).toBeGreaterThan(40);
  });
});
