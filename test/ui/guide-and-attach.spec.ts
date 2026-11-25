import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";

// Оформление 5.1 в настоящем окне: группы меню и строка «зачем этот раздел», «Быстрый старт» на пустой базе, раздел
// «Справка» с поиском, и два сценария прикрепления файла к помощнику: книга из отчётной системы (пустые ячейки с
// пометкой «ошибка», объединённые заголовки разделов) прикрепляется, а настоящая ошибка показывается один раз.
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-guide-"));
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
    ),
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
  await app?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});
const nav = (name: string) => page.locator("nav").getByRole("button", { name, exact: true });
const call = (action: string, input: unknown) =>
  page.evaluate(([a, i]) => window.storeflow.call(a as never, i), [action, input] as const);

test("menu is grouped, the first nine sections keep their order and every page explains itself", async () => {
  for (const [label, first] of [
    ["Обзор", "Главная"],
    ["Учёт", "Товары"],
    ["Закупки и цены", "Закупки"],
    ["Данные и перемещения", "Excel"],
    ["Анализ и документы", "Аналитика"],
    ["Автоматизация и помощник", "Автоматизация"],
    ["Сервис", "История операций"],
  ] as const) {
    const group = page.getByRole("group", { name: label, exact: true });
    await expect(group).toBeVisible();
    await expect(group.getByRole("button", { name: first, exact: true })).toBeVisible();
  }
  // Ctrl+1…Ctrl+9 открывают разделы по номеру в этом порядке: его нельзя менять вместе с группами
  const names = await page.locator("nav button").evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()));
  expect(names.slice(0, 9)).toEqual([
    "Главная",
    "Товары",
    "Склады и остатки",
    "Продажи",
    "Магазины",
    "Поставщики",
    "Закупки",
    "Прайс-листы",
    "Excel",
  ]);
  expect(names.at(-1)).toBe("Справка");
  await page.keyboard.press("Control+3");
  await expect(page.getByRole("heading", { name: "Склады и остатки", exact: true }).first()).toBeVisible();
  await expect(page.locator(".page-intro")).toContainText("Сколько товара где лежит");
  await nav("Продажи").click();
  await expect(page.locator(".page-intro")).toContainText("Журнал продаж и возвратов");
});

test("quick start follows the data, opens the sections and can be hidden", async () => {
  const card = page.getByRole("region", { name: "Быстрый старт" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("status")).toHaveText("Выполнено: 0 из 4");
  await expect(card.getByText("Магазины → Добавить магазин")).toBeVisible();
  await expect(card.getByText("Склады и остатки → Складская операция → Поступление")).toBeVisible();

  await nav("Магазины").click();
  await page.getByRole("button", { name: "Добавить магазин" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Название", { exact: true }).fill("Центр");
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(dialog).not.toBeVisible();

  await nav("Главная").click();
  await expect(card.getByRole("status")).toHaveText("Выполнено: 1 из 4");
  await expect(card.getByText("Готово", { exact: true })).toHaveCount(1);
  await card.getByRole("button", { name: "Открыть: Добавьте товары" }).click();
  await expect(page.getByRole("heading", { name: "Товары", exact: true }).first()).toBeVisible();

  await nav("Главная").click();
  await card.getByRole("button", { name: "Открыть инструкцию" }).click();
  await expect(page.getByRole("heading", { name: "Справка", exact: true }).first()).toBeVisible();

  await nav("Главная").click();
  await card.getByRole("button", { name: "Скрыть" }).click();
  await expect(page.getByRole("region", { name: "Быстрый старт" })).toHaveCount(0);
  await nav("Магазины").click();
  await nav("Главная").click();
  await expect(page.getByRole("region", { name: "Быстрый старт" })).toHaveCount(0);
});

test("beginner exercise: receive five packs in demo, sell two and find the remaining three", async () => {
  await nav("Настройки").click();
  await page.getByRole("button", { name: "Открыть демо", exact: true }).click();
  await expect(page.getByRole("button", { name: "Вернуться к рабочей базе" })).toBeVisible();
  await nav("Товары").click();
  await page.getByRole("button", { name: "Добавить товар", exact: true }).click();
  const card = page.locator("dialog[open]");
  await card.getByLabel("Артикул", { exact: true }).fill("TEA-005");
  await card.getByLabel("Название", { exact: true }).fill("Чай учебный");
  await card.getByLabel("Закупочная цена", { exact: true }).fill("80");
  await card.getByLabel("Розничная цена", { exact: true }).fill("120");
  await card.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(card).toHaveCount(0);

  let shop = "";
  for (const [section, action, qty, expected] of [
    ["Склады и остатки", "Складская операция", "5", "5 шт"],
    ["Продажи", "Новая продажа", "2", "3 шт"],
  ]) {
    await nav(section).click();
    await page.getByRole("button", { name: action, exact: true }).click();
    const form = page.getByRole("dialog", { name: action, exact: true });
    const store = form.getByLabel("Магазин", { exact: true });
    if (!shop) shop = await store.locator('option:not([value=""])').first().innerText();
    await store.selectOption({ label: shop });
    await form.getByRole("textbox", { name: "Поиск по названию, SKU, штрихкоду", exact: true }).fill("TEA-005");
    await form.getByLabel("Товары", { exact: true }).selectOption({ label: "TEA-005 · Чай учебный" });
    await form.getByLabel("Количество", { exact: true }).fill(qty);
    await form.getByRole("button", { name: "Провести", exact: true }).click();
    await page.getByRole("dialog", { name: "Подтверждение" }).getByRole("button", { name: "Подтверждение" }).click();
    await expect(form).toHaveCount(0);
    await nav("Склады и остатки").click();
    await page.locator("input[data-help-id='App.044']").fill("TEA-005");
    const row = page.getByRole("row").filter({ hasText: "TEA-005" }).filter({ hasText: shop });
    await expect(row.getByRole("cell", { name: expected, exact: true })).toBeVisible();
  }
});

test("help page: contents, search and internal links; Ukrainian interface says the guide is Russian", async () => {
  await nav("Справка").click();
  await expect(page.getByRole("heading", { name: "Справка", exact: true }).first()).toBeVisible();
  const toc = page.getByRole("group", { name: "Содержание" });
  const firstSteps = page.getByRole("region", { name: "С чего начать" });
  const exercise = "Принять пять пачек чая и продать две";
  await firstSteps.getByRole("link", { name: exercise }).click();
  await expect(page.getByRole("heading", { name: exercise, exact: true })).toBeInViewport();
  await expect(toc.getByRole("link", { name: "Быстрый старт", exact: true })).toBeVisible();
  await expect(toc.getByRole("link", { name: "Словарь терминов", exact: true })).toBeVisible();

  const search = page.getByRole("searchbox", { name: "Поиск по инструкции" });
  // Ctrl+F на странице со своим поиском ведёт в него, а не в общее поле поиска товаров в шапке
  await page.keyboard.press("Control+f");
  await expect(search).toBeFocused();
  await search.fill("хватит на");
  await expect(toc.getByRole("link", { name: "Магазины и склады", exact: true })).toBeVisible();
  await expect(toc.getByRole("link", { name: "Поставщики", exact: true })).toHaveCount(0);
  await search.fill("несуществующеесловоqzx");
  await expect(page.getByText("Ничего не найдено")).toBeVisible();
  await search.fill("");

  await toc.getByRole("link", { name: "Словарь терминов", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Словарь терминов", level: 2 })).toBeInViewport();
  // внутренняя ссылка из текста тоже прокручивает, а не уводит окно со страницы
  await page.getByRole("link", { name: "Знакомство с окном" }).first().click();
  await expect(page.getByRole("heading", { name: "Знакомство с окном", level: 2 })).toBeInViewport();
  await expect(page.getByRole("heading", { name: "Справка", exact: true }).first()).toBeVisible();

  await nav("Настройки").click();
  await page.getByLabel("Язык", { exact: true }).selectOption("uk");
  await nav("Довідка").click();
  await expect(page.getByText("Інструкція наразі доступна лише російською мовою.")).toBeVisible();
});

test("the owner's report workbook (blank error cells, merged section titles) attaches to the assistant", async () => {
  await call("integrationSave", {
    id: "llm",
    enabled: true,
    config: { baseUrl: "http://127.0.0.1:9/v1", model: "test" },
  });
  const text = (v: string) => `<is><t xml:space="preserve">${v}</t></is>`;
  const s = (ref: string, v: string) => `<c r="${ref}" t="inlineStr">${text(v)}</c>`;
  const row = (n: number, cells: string) => `<row r="${n}">${cells}</row>`;
  const base = new ExcelJS.Workbook();
  base.addWorksheet("Data").addRow(["x"]);
  const zip = await JSZip.loadAsync(Buffer.from(await base.xlsx.writeBuffer()));
  zip.file(
    "xl/worksheets/sheet1.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      row(1, s("A1", "Магазин") + s("B1", "Товар") + s("C1", "Сумма")) +
      row(2, s("A2", "Центр") + '<c r="B2" t="e"/>' + '<c r="C2"><v>10</v></c>') +
      row(3, s("A3", "Раздел: Подол") + '<c r="B3" t="e"/>') +
      row(4, s("A4", "Подол") + s("B4", "Чай") + '<c r="C4" t="e"><v>#N/A</v></c>') +
      '</sheetData><mergeCells count="1"><mergeCell ref="A3:B3"/></mergeCells></worksheet>',
  );
  const file = path.join(dir, "1 год все магазины.xlsx");
  fs.writeFileSync(file, await zip.generateAsync({ type: "nodebuffer" }));
  await app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
  }, file);

  await nav("AI-помощник").click();
  await page.getByRole("button", { name: "Прикрепить файл" }).click();
  const pending = page.locator(".as-composer").getByRole("list", { name: "Вложения" });
  await expect(pending).toContainText("1 год все магазины.xlsx");
  await expect(pending).toContainText("строк: 3");
  await expect(page.locator(".error-banner")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a real attachment error is shown once, without a duplicated word and without a second copy on the page", async () => {
  await call("integrationSave", {
    id: "llm",
    enabled: true,
    config: { baseUrl: "http://127.0.0.1:9/v1", model: "test" },
  });
  const broken = path.join(dir, "broken.xlsx");
  fs.writeFileSync(broken, "это не книга Excel");
  await app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
  }, broken);

  await nav("AI-помощник").click();
  await page.getByRole("button", { name: "Прикрепить файл" }).click();
  const banner = page.locator(".error-banner");
  await expect(banner).toContainText("Повреждённый XLSX или зашифрованная книга");
  await expect(page.getByRole("alert").filter({ hasText: "Повреждённый XLSX" })).toHaveCount(1);
  await expect(banner).toHaveText(/^\s*Ошибка: Повреждённый XLSX/);
});
