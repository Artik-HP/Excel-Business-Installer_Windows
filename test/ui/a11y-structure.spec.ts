import { test, expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Проход 2, 19.10.2026: автоматическая проверка СТРУКТУРЫ доступности во всех разделах и вкладках в настоящем окне.
// Это не WCAG-аудит и не замена экранному диктору (axe-core в проекте нет, устанавливать новые зависимости я не стал): проверяется то,
// что можно проверить правилами по дереву страницы — у каждого элемента управления есть доступное имя, поля подписаны, у окон
// есть название, ровно один заголовок первого уровня без пропусков уровней, есть основная область и подписанная навигация,
// нет положительных tabindex и повторяющихся id, языковой атрибут соответствует языку интерфейса.
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-a11y-"));
  const env: Record<string, string> = {
    ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    STOREFLOW_TEST_DATA: dir,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    env,
  });
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
  page.on("dialog", (d) => void d.dismiss().catch(() => {}));
  // демонстрационные данные: у таблиц есть строки, у форм — значения
  await page.evaluate(() => window.storeflow.call("demo", { enabled: true }));
  await page.waitForTimeout(500);
});
test.afterEach(async () => {
  await app?.close().catch(() => {});
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

type Issue = { rule: string; element: string };
/** Правила проверки, выполняемые в странице. Возвращает найденные нарушения текущего вида. */
const audit = () =>
  page.evaluate((): Issue[] => {
    const issues: Issue[] = [];
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    };
    const textOf = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
    const describe = (el: Element) => {
      const cls = typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).join(".") : "";
      const label = el.getAttribute("aria-label") ?? el.getAttribute("name") ?? textOf(el).slice(0, 40);
      return `${el.tagName.toLowerCase()}${cls}[${label}]`;
    };
    const nameOf = (el: Element): string => {
      const aria = el.getAttribute("aria-label")?.trim();
      if (aria) return aria;
      const by = el.getAttribute("aria-labelledby");
      if (by) {
        const text = by
          .split(/\s+/)
          .map((id) => document.getElementById(id))
          .filter((n): n is HTMLElement => Boolean(n))
          .map(textOf)
          .join(" ")
          .trim();
        if (text) return text;
      }
      const labels = (el as HTMLInputElement).labels;
      if (labels && labels.length) {
        const text = Array.from(labels).map(textOf).join(" ").trim();
        if (text) return text;
      }
      const wrapping = el.closest("label");
      if (wrapping) {
        const text = textOf(wrapping);
        if (text) return text;
      }
      const own = textOf(el);
      if (own) return own;
      return el.getAttribute("title")?.trim() ?? "";
    };
    const controls = Array.from(document.querySelectorAll(
      "button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=checkbox], [role=switch], [role=combobox], [role=searchbox]",
    ));
    for (const el of controls) {
      if (!visible(el) || el.closest("[aria-hidden=true]")) continue;
      if (!nameOf(el)) issues.push({ rule: "у элемента управления нет доступного имени", element: describe(el) });
    }
    for (const img of Array.from(document.querySelectorAll("img"))) {
      if (visible(img) && !img.hasAttribute("alt")) issues.push({ rule: "у картинки нет alt", element: describe(img) });
    }
    const ids = new Map<string, number>();
    for (const el of Array.from(document.querySelectorAll("[id]"))) ids.set(el.id, (ids.get(el.id) ?? 0) + 1);
    for (const [id, n] of ids) if (n > 1) issues.push({ rule: "повторяющийся id", element: `#${id} ×${n}` });
    for (const d of Array.from(document.querySelectorAll("dialog[open], [role=dialog]"))) {
      if (!d.getAttribute("aria-label") && !d.getAttribute("aria-labelledby")) issues.push({ rule: "у окна нет названия", element: describe(d) });
    }
    const h1 = Array.from(document.querySelectorAll("h1")).filter(visible);
    if (h1.length !== 1) issues.push({ rule: "на странице должен быть ровно один видимый заголовок первого уровня", element: `найдено ${h1.length}` });
    let previous = 0;
    for (const h of Array.from(document.querySelectorAll("h1, h2, h3, h4, h5, h6"))) {
      if (!visible(h)) continue;
      const level = Number(h.tagName[1]);
      if (previous && level > previous + 1) issues.push({ rule: "пропущен уровень заголовка", element: `${describe(h)} после h${previous}` });
      previous = level;
    }
    const mains = Array.from(document.querySelectorAll("main, [role=main]")).filter(visible);
    if (mains.length !== 1) issues.push({ rule: "должна быть ровно одна основная область (main)", element: `найдено ${mains.length}` });
    for (const nav of Array.from(document.querySelectorAll("nav, [role=navigation]"))) {
      if (visible(nav) && !nav.getAttribute("aria-label") && !nav.getAttribute("aria-labelledby")) issues.push({ rule: "у навигации нет названия", element: describe(nav) });
    }
    for (const el of Array.from(document.querySelectorAll("[tabindex]"))) {
      if (Number(el.getAttribute("tabindex")) > 0) issues.push({ rule: "положительный tabindex ломает естественный порядок обхода", element: describe(el) });
    }
    for (const el of Array.from(document.querySelectorAll("[aria-hidden=true]"))) {
      if (el.matches("button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])") && visible(el))
        issues.push({ rule: "фокусируемый элемент скрыт от вспомогательных технологий", element: describe(el) });
    }
    for (const table of Array.from(document.querySelectorAll("table"))) {
      if (visible(table) && !table.querySelector("th")) issues.push({ rule: "в таблице нет ячеек заголовка", element: describe(table) });
    }
    const lang = document.documentElement.lang;
    if (!["ru", "uk", "en"].includes(lang)) issues.push({ rule: "атрибут lang не соответствует языкам интерфейса", element: `lang="${lang}"` });
    if (!document.title.trim()) issues.push({ rule: "у страницы нет заголовка", element: "title" });
    return issues;
  });

test("every section and tab: controls are named, fields labelled, headings ordered, landmarks present", async () => {
  const sections = await page.locator("nav button").evaluateAll((els) => [...new Set(els.map((e) => (e.textContent ?? "").trim()).filter(Boolean))]);
  expect(sections.length).toBeGreaterThanOrEqual(15);
  const found: Record<string, Issue[]> = {};
  let views = 0;
  for (const section of sections) {
    await page.locator("nav").getByRole("button", { name: section, exact: true }).first().click();
    await page.waitForTimeout(350);
    const tabs = await page.evaluate(() => Array.from(document.querySelectorAll("[role=tab]")).map((t) => (t.textContent ?? "").trim()));
    for (const view of [null, ...tabs]) {
      if (view) {
        await page.locator("[role=tab]").filter({ hasText: view }).first().click();
        await page.waitForTimeout(300);
      }
      views++;
      const issues = await audit();
      if (issues.length) found[`${section}${view ? " › " + view : ""}`] = issues;
    }
  }
  const report = JSON.stringify({ views, sections: sections.length, found }, null, 1);
  fs.mkdirSync("test-results", { recursive: true });
  fs.writeFileSync(path.join("test-results", "a11y-structure.json"), report);
  expect(views).toBeGreaterThan(sections.length);
  expect(found, report).toEqual({});
});

test("language switch updates the lang attribute; every section keeps its structure in English and Ukrainian", async () => {
  for (const [code, settings] of [["en", "Settings"], ["uk", "Налаштування"]] as const) {
    // язык переключается в самом окне (запрос из теста не обновил бы интерфейс)
    await page.locator("nav").getByRole("button", { name: /^(Настройки|Settings|Налаштування)$/ }).first().click();
    await page.getByLabel(/^(Язык|Language|Мова)$/).first().selectOption(code);
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe(code);
    await page.waitForTimeout(400);
    const sections = await page.locator("nav button").evaluateAll((els) => [...new Set(els.map((e) => (e.textContent ?? "").trim()).filter(Boolean))]);
    expect(sections.length).toBeGreaterThanOrEqual(15);
    expect(sections).toContain(settings);
    const found: Record<string, Issue[]> = {};
    for (const section of sections) {
      await page.locator("nav").getByRole("button", { name: section, exact: true }).first().click();
      await page.waitForTimeout(300);
      const issues = await audit();
      if (issues.length) found[section] = issues;
    }
    expect(found, code + ": " + JSON.stringify(found)).toEqual({});
  }
});

test("self-test: the checker really reports an unnamed control, an unlabelled field, a bare dialog, a duplicate id, a positive tabindex and a skipped heading", async () => {
  await page.evaluate(() => {
    const box = document.createElement("div");
    box.id = "a11y-selftest";
    box.innerHTML = [
      '<button type="button"></button>',
      '<input type="text">',
      '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">',
      '<dialog open><p>без названия</p></dialog>',
      '<span id="dup"></span><span id="dup"></span>',
      '<a href="#x" tabindex="3">со положительным tabindex</a>',
      "<h6>заголовок через несколько уровней</h6>",
      "<table><tbody><tr><td>без заголовков</td></tr></tbody></table>",
    ].join("");
    document.body.append(box);
  });
  const rules = new Set((await audit()).map((i) => i.rule));
  for (const expected of [
    "у элемента управления нет доступного имени",
    "у картинки нет alt",
    "повторяющийся id",
    "у окна нет названия",
    "положительный tabindex ломает естественный порядок обхода",
    "пропущен уровень заголовка",
    "в таблице нет ячеек заголовка",
  ])
    expect(rules, expected).toContain(expected);
});
