import { test, expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import axe from "axe-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Проход 3, 20.10.2026: проверка доступности по правилам WCAG 2.1 A/AA (axe-core) в настоящем окне — каждый раздел меню
// с демо-данными, светлая и тёмная тема. Дополняет структурную проверку a11y-structure.spec.ts (заголовки, подписи, id).
// Отчёт целиком можно сохранить: STOREFLOW_AXE_REPORT=<файл.json>. axe-core внедряется через протокол отладки (page.evaluate),
// а не тегом <script>: окно защищено CSP, а интеграция @axe-core/playwright в Electron не работает (ей нужна новая вкладка).
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-axe-"));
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
});
test.afterEach(async () => {
  await app?.close().catch(() => {});
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

type Found = { section: string; theme: string; id: string; impact: string | null | undefined; help: string; nodes: string[] };
async function scan(section: string, theme: string): Promise<Found[]> {
  if (!(await page.evaluate(() => "axe" in window))) await page.evaluate(axe.source);
  const result = await page.evaluate(
    (tags) => (window as unknown as { axe: typeof axe }).axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] }),
    ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
  );
  return result.violations.map((v) => ({
    section,
    theme,
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ") + " :: " + (n.failureSummary ?? "").split("\n").slice(1, 2).join(" ").slice(0, 160)),
  }));
}

test("every section has no WCAG 2.1 A/AA violations found by axe-core, in the light and the dark theme", async () => {
  test.setTimeout(480_000);
  // демонстрационные данные: у таблиц есть строки, у форм — значения (как в a11y-structure.spec.ts)
  await page.evaluate(() => window.storeflow.call("demo", { enabled: true }));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
  const found: Found[] = [];
  let views = 0;
  for (const theme of ["light", "dark"]) {
    await page.locator("nav").getByRole("button", { name: "Настройки", exact: true }).click();
    await page.getByRole("main").getByLabel("Тема", { exact: true }).selectOption(theme);
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
    const sections = await page.locator("nav button").evaluateAll((els) => [...new Set(els.map((e) => (e.textContent ?? "").trim()).filter(Boolean))]);
    expect(sections.length).toBeGreaterThanOrEqual(15);
    for (const section of sections) {
      await page.locator("nav").getByRole("button", { name: section, exact: true }).first().click();
      await page.waitForTimeout(350);
      // каждая вкладка раздела (как в a11y-structure.spec.ts), а не только первый вид
      const tabs = await page.evaluate(() => Array.from(document.querySelectorAll("[role=tab]")).map((t) => (t.textContent ?? "").trim()));
      for (const view of [null, ...tabs]) {
        if (view) {
          await page.locator("[role=tab]").filter({ hasText: view }).first().click();
          await page.waitForTimeout(300);
        }
        views++;
        found.push(...(await scan(view ? `${section} › ${view}` : section, theme)));
      }
    }
  }
  if (process.env.STOREFLOW_AXE_REPORT) fs.writeFileSync(process.env.STOREFLOW_AXE_REPORT, JSON.stringify(found, null, 1));
  const summary = found.map((f) => `${f.theme} · ${f.section} · ${f.id} (${f.impact}): ${f.help} — ${f.nodes.join(" | ")}`);
  expect(views).toBeGreaterThan(60);
  expect(summary).toEqual([]);
});

test("self-test: axe-core really runs in the window and reports an unnamed button and an image without alt text", async () => {
  // Правило контраста на настоящих элементах проверено разведкой (первый прогон нашёл 36 нарушений, они исправлены); для
  // искусственного блока поверх окна axe относит контраст к «неопределённым», поэтому самопроверка берёт однозначные правила.
  await page.evaluate(() => {
    const box = document.createElement("div");
    box.id = "axe-selftest";
    box.innerHTML = '<button type="button"></button><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="8" height="8">';
    document.querySelector("main")!.append(box);
  });
  const found = await scan("самопроверка", "light");
  expect([...new Set(found.map((f) => f.id))].sort(), JSON.stringify(found)).toEqual(["button-name", "image-alt"]);
});

test("an overflowing table can be scrolled with the keyboard", async () => {
  const wrapper = page.locator(".table-wrap:not(.virtual)").first();
  await wrapper.evaluate((node) => {
    node.style.maxWidth = "160px";
    node.querySelector("table")!.style.minWidth = "600px";
  });
  await expect(wrapper).toHaveAttribute("tabindex", "0");
  await wrapper.focus();
  await expect(wrapper).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => wrapper.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
});
