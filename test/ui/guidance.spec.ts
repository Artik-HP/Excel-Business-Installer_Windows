import { expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import { test } from "./profile-fixture";
import fs from "node:fs";
import path from "node:path";
import axe from "axe-core";

let app: ElectronApplication, page: Page, profile: string;
const nav = (name: string) => page.locator("nav").getByRole("button", { name, exact: true }).click();
const call = <T>(action: string, input: unknown = {}) => page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [action, input] as const);
async function launch() {
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  delete env.ELECTRON_RUN_AS_NODE;
  env.STOREFLOW_TEST_DATA = profile;
  app = await _electron.launch({ executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env });
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
}
test.beforeEach(async ({ profile: testProfile }) => {
  profile = testProfile;
  await launch();
});
test.afterEach(async () => { await app?.close(); });

async function prepareKeyboardHelp() {
  const window = await app.browserWindow(page);
  await window.evaluate(win => { win.setIgnoreMouseEvents(true); win.focus(); });
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
  await page.mouse.move(1, 1);
  return window;
}

test("first-run offer is optional, remembered and resets; lessons never change business data", async () => {
  const offer = page.getByRole("region", { name: "Как пользоваться программой?" });
  await expect(offer).toBeVisible();
  await offer.getByRole("button", { name: "Не сейчас", exact: true }).click();
  await page.reload();
  await expect(offer).toHaveCount(0);
  const before = await call("snapshot");
  await page.getByRole("button", { name: "Справка и обучение", exact: true }).click();
  await page.getByRole("button", { name: "Как найти товар", exact: true }).click();
  const lesson = page.getByRole("complementary", { name: "Как найти товар", exact: true });
  await expect(lesson).toBeVisible();
  await expect(lesson.getByRole("status")).toContainText("Шаг 1 из 3");
  await lesson.getByRole("button", { name: "Далее", exact: true }).click();
  await lesson.getByRole("button", { name: "Назад", exact: true }).click();
  await expect(lesson.getByRole("status")).toContainText("Шаг 1 из 3");
  await lesson.getByRole("button", { name: "Далее", exact: true }).click();
  await lesson.getByRole("button", { name: "Далее", exact: true }).click();
  await lesson.getByRole("button", { name: "Завершить урок", exact: true }).click();
  await expect(lesson).toHaveCount(0);
  expect(await call("snapshot")).toEqual(before);
  await nav("Настройки");
  const settings = page.getByRole("region", { name: "Подсказки и обучение", exact: true });
  await expect(settings).toContainText("Завершено уроков: 1 из 9");
  await settings.getByRole("button", { name: "Сбросить прогресс обучения" }).click();
  await settings.getByRole("button", { name: "Как пользоваться программой?" }).click();
  await page.getByRole("complementary", { name: "Как загрузить Excel" }).getByRole("button", { name: "Пропустить обучение" }).click();
  await expect(page.locator(".lesson-card")).toHaveCount(0);
});

test("field hints, placeholders, context article and keyboard popover preserve form input", async () => {
  await nav("Товары");
  await page.getByRole("button", { name: "Добавить товар", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Добавить товар", exact: true });
  const sku = dialog.getByLabel("Артикул", { exact: true });
  await expect(sku).toHaveAttribute("placeholder", "Например: TEA-001");
  await expect(sku).toHaveValue("");
  await sku.fill("ACTUAL-12");
  const initial = await dialog.locator("form").evaluate(f => { const values: [string, string][] = []; new FormData(f as HTMLFormElement).forEach((v, k) => values.push([k, String(v)])); return values; });
  const help = dialog.getByRole("button", { name: "Справка и обучение: Артикул товара", exact: true });
  await prepareKeyboardHelp();
  await help.focus();
  await expect(page.locator(".help-tooltip")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(page.locator(".help-tooltip")).toHaveCount(0);
  await expect(help).toBeFocused();
  await expect(dialog).toBeVisible();
  await help.press("F1");
  const more = page.locator(".help-tooltip").getByRole("button", { name: "Подробнее в справке" });
  await expect(more).toBeFocused();
  await page.keyboard.press("Enter");
  const article = page.getByRole("dialog", { name: "Артикул товара", exact: true });
  await expect(article).toContainText("Постоянный уникальный код");
  await page.keyboard.press("Escape");
  await expect(article).toHaveCount(0);
  await expect(page.locator(".help-tooltip")).toHaveCount(0);
  await expect(help).toBeFocused();
  expect(await dialog.locator("form").evaluate(f => { const values: [string, string][] = []; new FormData(f as HTMLFormElement).forEach((v, k) => values.push([k, String(v)])); return values; })).toEqual(initial);
});

test("simple and advanced modes, disabled tooltips and preferences survive window reload", async () => {
  await nav("Настройки");
  await page.getByLabel("Уровень пояснений", { exact: true }).selectOption("advanced");
  await page.getByLabel("Показывать всплывающие подсказки", { exact: true }).uncheck();
  await app.close();
  await launch();
  await nav("Настройки");
  await expect(page.getByLabel("Уровень пояснений", { exact: true })).toHaveValue("advanced");
  await expect(page.getByLabel("Показывать всплывающие подсказки", { exact: true })).not.toBeChecked();
  await nav("Умные перемещения");
  await page.getByRole("button", { name: "4. Стратегия и ограничения", exact: true }).click();
  await expect(page.locator(".field-hint")).toHaveCount(0);
  await expect(page.locator(".help-trigger")).toHaveCount(0);
  await nav("Настройки");
  await page.getByLabel("Показывать всплывающие подсказки", { exact: true }).check();
  await page.getByLabel("Уровень пояснений", { exact: true }).selectOption("simple");
  await nav("Умные перемещения");
  await page.getByRole("button", { name: "4. Стратегия и ограничения", exact: true }).click();
  await expect(page.getByLabel("Оставить у отправителя не менее", { exact: true })).toHaveAttribute("placeholder", "Например: 2");
  await expect(page.locator(".field-hint").first()).toBeVisible();
});

test("tooltip stays inside light/dark windows at 100%, 125%, 150%; accessible by keyboard", async ({}, testInfo) => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1120, 850));
  await nav("Умные перемещения");
  await page.getByRole("button", { name: "4. Стратегия и ограничения", exact: true }).click();
  // Exercise keyboard help independently of the physical pointer on the Windows runner.
  const window = await prepareKeyboardHelp();
  const baseScale = await page.evaluate(() => devicePixelRatio);
  for (const theme of ["light", "dark"]) {
    await call("preferences", { theme });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const zoom of [1, 1.25, 1.5]) {
      await window.evaluate((win, z) => win.webContents.setZoomFactor(z), zoom);
      await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBeCloseTo(baseScale * zoom, 2);
      const button = page.getByRole("button", { name: "Справка и обучение: Минимальный остаток отправителя", exact: true }).first();
      await button.scrollIntoViewIfNeeded();
      await button.focus();
      await expect(button).toBeFocused();
      await page.keyboard.press("F1");
      const popup = page.locator(".help-tooltip");
      await expect.poll(() => popup.evaluateAll(elements => elements.map(el => {
        const r = el.getBoundingClientRect();
        return el.matches(":popover-open") && r.width > 0 && r.height > 0 &&
          r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
      }))).toEqual([true]);
      // DevTools screenshot в Electron при 150% и прокрутке может вернуть однотонный фон.
      // NativeImage снимает фактически нарисованный viewport, не меняя метрики окна для снимка.
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      const file = testInfo.outputPath(`tooltip-${theme}-${zoom}.png`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(png, "base64"));
      await page.keyboard.press("Escape");
      await expect(popup).toHaveCount(0);
    }
  }
  await window.evaluate(win => win.webContents.setZoomFactor(1));
  await page.evaluate(axe.source);
  const violations = await page.evaluate(async () => (await (window as unknown as { axe: typeof axe }).axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations);
  expect(violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) }))).toEqual([]);
});

test("full manual search, context and main-only offline open target the shipped HTML", async () => {
  await nav("Справка");
  await page.getByRole("button", { name: "Полное руководство — 14 глав" }).click();
  const toc = page.getByRole("group", { name: "Содержание", exact: true });
  await expect(toc.getByRole("link")).toHaveCount(14);
  await page.getByRole("searchbox", { name: "Поиск по инструкции" }).fill("минимальный отправителя");
  await expect(toc).toContainText("Глава 6. Умные перемещения");
  await app.evaluate(({ shell }) => { (globalThis as unknown as { manualPath: string }).manualPath = ""; shell.openPath = async p => { (globalThis as unknown as { manualPath: string }).manualPath = p; return ""; }; });
  await page.getByRole("button", { name: "Открыть автономную HTML-справку" }).click();
  const opened = await app.evaluate(() => (globalThis as unknown as { manualPath: string }).manualPath);
  expect(opened).toMatch(/docs[\\/]USER_MANUAL_RU.html$/);
  expect(fs.existsSync(opened)).toBe(true);
  const windowPromise = app.waitForEvent("window");
  await app.evaluate(async ({ BrowserWindow }, file) => { const window = new BrowserWindow({ width: 1050, height: 800, webPreferences: { nodeIntegration: false, contextIsolation: true } }); await window.loadFile(file); }, opened);
  const offline = await windowPromise;
  try {
    await offline.context().setOffline(true);
    await offline.getByRole("searchbox", { name: "Поиск по руководству" }).fill("минимальный отправителя");
    await expect(offline.locator("article:visible").filter({ hasText: "Глава 6. Умные перемещения" })).toHaveCount(1);
    await expect(offline.getByRole("status")).toHaveText(/Найдено глав: [1-9]\d*/);
  } finally { await offline.close(); }
});

test("AI explanation uses actual plan facts and each action has details", async () => {
  await nav("AI-помощник");
  await page.getByLabel("Режим помощника", { exact: true }).selectOption("plan");
  await page.getByLabel("Что нужно сделать", { exact: true }).fill("Покажи товары, которых осталось меньше пяти");
  await page.getByRole("button", { name: "Составить план", exact: true }).click();
  const summary = page.getByText("Объяснить решение AI", { exact: true });
  await summary.click();
  await expect(page.locator(".as-explanation")).toContainText("не скрытые рассуждения");
  const before = await call("snapshot");
  await page.locator(".as-action-details summary").first().click();
  await expect(page.locator(".as-action-details").first()).toContainText("данные не изменены");
  expect(await call("snapshot")).toEqual(before);
});
