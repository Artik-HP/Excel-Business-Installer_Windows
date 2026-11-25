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
import { randomUUID } from "node:crypto";
import type { Snapshot } from "../../src/shared/contracts";
import { docScreenshot } from "./doc-screenshot";
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-ui-"));
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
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
  await expect(
    page.getByRole("heading", { name: "Главная", exact: true }),
  ).toBeVisible();
});
test.afterEach(async () => {
  await app?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});
const nav = (name: string) =>
  page.locator("nav").getByRole("button", { name, exact: true }).click();
async function entity(kind: "Магазины" | "Товары", name: string) {
  await nav(kind);
  await page
    .getByRole("button", {
      name: kind === "Магазины" ? "Добавить магазин" : "Добавить товар",
    })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Название", { exact: true }).fill(name);
  if (kind === "Товары") {
    await dialog.getByLabel("Артикул", { exact: true }).fill("SKU-1");
    await dialog.getByLabel("Закупочная цена", { exact: true }).fill("10");
    await dialog.getByLabel("Розничная цена", { exact: true }).fill("20");
  }
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(dialog).not.toBeVisible();
}
async function mockFile(file: string) {
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    dialog.showMessageBox = async () => ({
      response: 1,
      checkboxChecked: false,
    });
  }, file);
}
test("navigation, empty states, themes, Ukrainian and independent demo", async () => {
  for (const label of [
    "Товары",
    "Склады и остатки",
    "Продажи",
    "Магазины",
    "Поставщики",
    "Excel",
    "Аналитика",
    "Отчёты",
    "История операций",
    "AI-помощник",
    "Настройки",
  ]) {
    await nav(label);
    await expect(
      page.getByRole("heading", { name: label, exact: true }).first(),
    ).toBeVisible();
  }
  await page.getByLabel("Тема", { exact: true }).last().selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByLabel("Язык", { exact: true }).selectOption("uk");
  await expect(
    page.getByRole("heading", { name: "Налаштування", exact: true }).first(),
  ).toBeVisible();
  await page.getByLabel("Мова", { exact: true }).selectOption("ru");
  await page.getByRole("button", { name: "Открыть демо", exact: true }).click();
  await expect(
    page
      .locator(".workspace")
      .getByText("Демонстрационные данные", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Тема", exact: true })
    .selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(
    page
      .getByText("Вымышленные данные для презентации. Отдельная база.")
      .first(),
  ).toBeVisible();
  await nav("Главная");
  await expect(
    page.getByRole("heading", { name: "Динамика выручки" }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Динамика выручки" }),
  ).toBeVisible();
  await expect(page.locator(".busy")).not.toBeVisible();
  await page.screenshot({
    path: docScreenshot("docs/screenshots/demo-dark.png"),
    fullPage: false,
  });
  await nav("Настройки");
  await page.getByRole("button", { name: "Вернуться к рабочей базе" }).click();
  await nav("Товары");
  await expect(
    page.getByRole("heading", { name: "Пока нет данных" }),
  ).toBeVisible();
});
test("shop acceptance: preview 500 products, receipt, sale, return, export and restore", async () => {
  await entity("Магазины", "Тестовая точка");
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet("Каталог");
  ws.addRow(["SKU", "Название", "Цена", "Закупочная цена"]);
  for (let i = 0; i < 500; i++) ws.addRow(["SKU-" + i, "Товар " + i, 20, 10]);
  const file = path.join(dir, "каталог 500.xlsx");
  await book.xlsx.writeFile(file);
  await mockFile(file);
  await nav("Excel");
  await page.getByRole("button", { name: "Открыть таблицу" }).click();
  await expect(page.getByText("500 строк", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Проверить без записи" }).click();
  await expect(
    page.getByText("Создать: 500 · Обновить: 0 · Ошибки: 0"),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Подтвердить импорт", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Подтверждение" })
    .click();
  await expect(page.getByText("Импортировано: 500")).toBeVisible();
  await nav("Товары");
  await expect(page.getByText("500 · Страница 1")).toBeVisible();
  await nav("Склады и остатки");
  await page
    .getByRole("button", { name: "Складская операция", exact: true })
    .click();
  let dialog = page.getByRole("dialog", { name: "Складская операция" });
  await dialog
    .getByLabel("Магазин", { exact: true })
    .selectOption({ label: "Тестовая точка" });
  await dialog
    .getByLabel("Товары", { exact: true })
    .selectOption({ label: "SKU-0 · Товар 0" });
  await dialog.getByLabel("Количество", { exact: true }).fill("10");
  await dialog.getByRole("button", { name: "Провести", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Подтверждение" })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("cell", { name: "10 шт", exact: true }),
  ).toBeVisible();
  await nav("Продажи");
  await page
    .getByRole("button", { name: "Новая продажа", exact: true })
    .click();
  dialog = page.getByRole("dialog", { name: "Новая продажа" });
  await dialog
    .getByLabel("Магазин", { exact: true })
    .selectOption({ label: "Тестовая точка" });
  await dialog
    .getByLabel("Товары", { exact: true })
    .selectOption({ label: "SKU-0 · Товар 0" });
  await dialog.getByLabel("Количество", { exact: true }).fill("3");
  await dialog.getByRole("button", { name: "Провести", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Подтверждение" })
    .click();
  await expect(dialog).not.toBeVisible();
  await page.getByRole("button", { name: "Вернуть товары" }).click();
  dialog = page.getByRole("dialog", { name: "Вернуть товары" });
  await dialog.locator("input").fill("1");
  await dialog.getByRole("button", { name: "Провести", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Подтверждение" })
    .click();
  await expect(dialog).not.toBeVisible();
  const state = await page.evaluate(() =>
    window.storeflow.call<Snapshot>("snapshot", {}),
  );
  expect(state.metrics.revenue).toBe(4000);
  expect(state.metrics.grossProfit).toBe(2000);
  expect(state.balances[0].qty).toBe(8000);
  const report = path.join(dir, "отчёт.xlsx");
  await mockFile(report);
  await nav("Отчёты");
  await page
    .getByRole("button", { name: "Валовая прибыль Экспорт XLSX" })
    .click();
  await expect.poll(() => fs.existsSync(report)).toBe(true);
  const read = new ExcelJS.Workbook();
  await read.xlsx.readFile(report);
  expect(read.worksheets[0].getRow(2).getCell(2).value).toBe(40);
  const copy = path.join(dir, "резерв.sqlite");
  await mockFile(copy);
  await nav("Настройки");
  await page
    .getByRole("button", { name: "Создать резервную копию", exact: true })
    .click();
  await expect.poll(() => fs.existsSync(copy)).toBe(true);
  await entity("Магазины", "После копии");
  await mockFile(copy);
  await nav("Настройки");
  await page
    .getByRole("button", { name: "Восстановить копию", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await page.evaluate(() =>
            window.storeflow.call<Snapshot>("snapshot", {}),
          )
        ).stores.length,
    )
    .toBe(1);
  await nav("Главная");
  await page.screenshot({
    path: docScreenshot("docs/screenshots/acceptance.png"),
    fullPage: true,
  });
});
test("network transfer, error feedback and IPC boundary", async () => {
  await entity("Магазины", "Первая");
  await entity("Магазины", "Вторая");
  await entity("Товары", "Чай");
  const state = await page.evaluate(() =>
    window.storeflow.call<Snapshot>("snapshot", {}),
  );
  const [first, second] = state.stores;
  const product = state.products[0];
  const invoke = async (action: "post" | "receiveTransfer", input: unknown) =>
    page.evaluate(({ action, input }) => window.storeflow.call(action, input), {
      action,
      input,
    });
  await invoke("post", {
    id: randomUUID(),
    kind: "receipt",
    store: first.id,
    lines: [{ product: product.id, qty: 10000 }],
  });
  const transfer = randomUUID();
  await invoke("post", {
    id: transfer,
    kind: "transfer",
    store: first.id,
    target: second.id,
    lines: [{ product: product.id, qty: 3000 }],
  });
  await nav("Склады и остатки");
  await page
    .getByRole("button", { name: "Подтвердить получение", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Подтверждение" })
    .click();
  await expect(
    page.getByRole("cell", { name: "Получен", exact: true }),
  ).toBeVisible();
  const result = await page.evaluate(() =>
    window.storeflow.call<Snapshot>("snapshot", {}),
  );
  expect(result.balances.map((b) => b.qty).sort()).toEqual([3000, 7000]);
  expect(
    await page.evaluate(() => ({
      node: typeof Reflect.get(window, "require"),
      bridge: Object.keys(window.storeflow),
    })),
  ).toEqual({
    node: "undefined",
    // Fixed callbacks only: prepare-close adds no arbitrary channel or filesystem access.
    bridge: ["onPrepareClose", "call", "pathForFile", "onProgress", "onEvent"],
  });
  await expect(
    page.evaluate(() => window.storeflow.call("post", {})),
  ).rejects.toThrow();
  const wc = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    return (
      win.webContents as unknown as {
        getLastWebPreferences: () => Record<string, unknown>;
      }
    ).getLastWebPreferences();
  });
  expect(wc.contextIsolation).toBe(true);
  expect(wc.nodeIntegration).toBe(false);
  expect(wc.sandbox).toBe(true);
  await nav("Товары");
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Название", { exact: true }).fill("Дубликат");
  await dlg.getByLabel("Артикул", { exact: true }).fill("SKU-1");
  await dlg.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Отмена" }).click();
  await expect(page.getByRole("alert")).toContainText("уже существует");
  // текст ошибки приходит без технической приставки Electron («Error invoking remote method …»)
  await expect(page.getByRole("alert")).toContainText("Ошибка: Артикул (SKU) уже существует");
  await expect(page.getByRole("alert")).not.toContainText("Error invoking");
});
test("persistence after relaunch and 125% rendering at 1024px", async () => {
  await entity("Магазины", "Сохранённая точка");
  await entity("Товары", "Сохранённый чай");
  await app.close();
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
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
  await expect(
    page.getByRole("heading", { name: "Главная", exact: true }),
  ).toBeVisible();
  await nav("Товары");
  await expect(
    page.getByRole("cell", { name: "Сохранённый чай", exact: true }),
  ).toBeVisible();
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setSize(1024, 768);
    w.webContents.setZoomFactor(1.25);
  });
  await page.screenshot({ path: docScreenshot("docs/screenshots/scaling.png") });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("workbook editor corrects cells, appends columns and exports an independent copy", async () => {
  const original = path.join(dir, "исходник.xlsx");
  const output = path.join(dir, "новая копия.xlsx");
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Лист");
  sheet.addRow(["SKU", "Название", "Цена"]);
  sheet.addRow(["A", "Чай", 10]);
  await book.xlsx.writeFile(original);
  const before = fs.readFileSync(original);
  await app.evaluate(
    ({ dialog }, { original, output }) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [original],
      });
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: output,
      });
    },
    { original, output },
  );
  await nav("Excel");
  await page.getByRole("button", { name: "Открыть таблицу" }).click();
  await page.getByRole("button", { name: "Редактор таблицы" }).click();
  const editor = page.getByRole("dialog", { name: "Редактор таблицы" });
  await editor.getByLabel("2 · Название", { exact: true }).fill("Зелёный чай");
  await editor.getByRole("heading", { name: "Экспорт XLSX" }).click();
  await expect(editor.getByLabel("2 · Название", { exact: true })).toHaveValue(
    "Зелёный чай",
  );
  await editor
    .getByLabel("Добавить столбец", { exact: true })
    .fill("Примечание");
  await editor
    .getByRole("button", { name: "Добавить столбец", exact: true })
    .click();
  await expect(
    editor.getByRole("columnheader", { name: "Примечание" }),
  ).toBeVisible();
  await editor
    .getByLabel("Розничная цена", { exact: true })
    .selectOption("Цена");
  await editor.getByLabel("Изменение цены, %", { exact: true }).fill("10");
  await editor
    .getByRole("button", { name: "Экспорт XLSX", exact: true })
    .click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  const result = new ExcelJS.Workbook();
  await result.xlsx.readFile(output);
  expect(result.worksheets[0].getCell("B2").value).toBe("Зелёный чай");
  expect(result.worksheets[0].getCell("C2").value).toBe("11.00");
  expect(fs.readFileSync(original)).toEqual(before);
});

test("large catalog keeps all categories and finds multiple products inside a document", async () => {
  await entity("Магазины", "Большая точка");
  const ids = await page.evaluate(async () => {
    const ids: string[] = [];
    for (let i = 0; i < 105; i++) {
      const p = await window.storeflow.call<{ id: string }>("productSave", {
        sku: "SKU_" + i,
        name: "А товар " + i,
        category: "Первая",
        cost: 100,
        price: 200,
      });
      ids.push(p.id);
    }
    const p = await window.storeflow.call<{ id: string }>("productSave", {
      sku: "LAST",
      name: "Я Кофе",
      category: "Другая",
      cost: 100,
      price: 200,
    });
    ids.push(p.id);
    return ids;
  });
  await nav("Товары");
  await page
    .getByRole("combobox", { name: "Категория", exact: true })
    .selectOption("Другая");
  await expect(
    page.getByRole("cell", { name: "Я Кофе", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Категория", exact: true })
    .selectOption("");
  await nav("Склады и остатки");
  await page
    .getByRole("button", { name: "Складская операция", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Складская операция" });
  await dialog
    .getByLabel("Магазин", { exact: true })
    .selectOption({ label: "Большая точка" });
  await dialog.getByLabel("Поиск по названию, SKU, штрихкоду").fill("кофе");
  await expect(
    dialog
      .getByLabel("Товары", { exact: true })
      .locator("option[value='" + ids[105] + "']"),
  ).toHaveCount(1);
  await dialog.getByLabel("Товары", { exact: true }).selectOption(ids[105]);
  await dialog
    .getByRole("button", { name: "Добавить позицию", exact: true })
    .click();
  await dialog.getByLabel("Поиск по названию, SKU, штрихкоду").fill("SKU_0");
  await expect(
    dialog
      .getByLabel("Товары", { exact: true })
      .nth(1)
      .locator("option[value='" + ids[0] + "']"),
  ).toHaveCount(1);
  await dialog
    .getByLabel("Товары", { exact: true })
    .nth(1)
    .selectOption(ids[0]);
  await expect(
    dialog.getByLabel("Товары", { exact: true }).first(),
  ).toHaveValue(ids[105]);
  await dialog.getByRole("button", { name: "Провести", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Подтверждение" })
    .click();
  await expect(dialog).not.toBeVisible();
  const state = await page.evaluate(() =>
    window.storeflow.call<Snapshot>("snapshot", {}),
  );
  expect(state.balances.map((balance) => balance.qty)).toEqual([1000, 1000]);
});

test("workbook append at a page boundary edits the correct new row and protects the source", async () => {
  const original = path.join(dir, "20 строк.xlsx");
  const output = path.join(dir, "21 строка.xlsx");
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Лист");
  sheet.addRow(["SKU", "Название"]);
  for (let i = 0; i < 20; i++) sheet.addRow(["A" + i, "Товар " + i]);
  await book.xlsx.writeFile(original);
  const before = fs.readFileSync(original);
  await mockFile(original);
  await nav("Excel");
  await page.getByRole("button", { name: "Открыть таблицу" }).click();
  await page.getByRole("button", { name: "Редактор таблицы" }).click();
  const editor = page.getByRole("dialog", { name: "Редактор таблицы" });
  await editor
    .getByRole("button", { name: "Добавить строку", exact: true })
    .click();
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as {
      _invokeHandlers: Map<string, (event: unknown, action: string, input: unknown) => unknown>;
    })._invokeHandlers;
    const original = handlers.get("storeflow:call")!;
    const gate: { waiting: boolean; release?: () => void } = { waiting: false };
    (globalThis as unknown as { workbookEditGate: typeof gate }).workbookEditGate = gate;
    ipcMain.removeHandler("storeflow:call");
    ipcMain.handle("storeflow:call", async (event, action: string, input: unknown) => {
      const result = await original(event, action, input);
      if (action === "excelEdit" && (input as { column?: number }).column === 0 && !gate.waiting) {
        gate.waiting = true;
        await new Promise<void>(resolve => { gate.release = resolve; });
      }
      return result;
    });
  });
  await editor.getByLabel("22 · SKU", { exact: true }).fill("NEW");
  await editor
    .getByLabel("22 · Название", { exact: true })
    .fill("Новая строка");
  await expect.poll(() => app.evaluate(() =>
    (globalThis as unknown as { workbookEditGate: { waiting: boolean } }).workbookEditGate.waiting,
  )).toBe(true);
  await editor.getByLabel("22 · Название", { exact: true }).blur();
  await app.evaluate(() =>
    (globalThis as unknown as { workbookEditGate: { release?: () => void } }).workbookEditGate.release?.(),
  );
  await editor
    .getByRole("button", { name: "Экспорт XLSX", exact: true })
    .click();
  await expect(editor.getByRole("alert")).toContainText("исходную книгу");
  expect(fs.readFileSync(original)).toEqual(before);
  await mockFile(output);
  await editor
    .getByRole("button", { name: "Экспорт XLSX", exact: true })
    .click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  const result = new ExcelJS.Workbook();
  await result.xlsx.readFile(output);
  expect(result.worksheets[0].getCell("A2").value).toBe("A0");
  expect(result.worksheets[0].getCell("A22").value).toBe("NEW");
  expect(result.worksheets[0].getCell("B22").value).toBe("Новая строка");
});

test("switching to demo clears a catalog category from the real database", async () => {
  await page.evaluate(() =>
    window.storeflow.call("productSave", {
      sku: "REAL",
      name: "Рабочий товар",
      category: "Рабочая",
    }),
  );
  await nav("Товары");
  await page
    .getByRole("combobox", { name: "Категория", exact: true })
    .selectOption("Рабочая");
  await nav("Настройки");
  await page.getByRole("button", { name: "Открыть демо", exact: true }).click();
  await nav("Товары");
  await expect(
    page.getByRole("combobox", { name: "Категория", exact: true }),
  ).toHaveValue("");
  await expect(page.getByText("36 · Страница 1")).toBeVisible();
});
test("settings: system panel with integrity check and English interface", async () => {
  await nav("Настройки");
  await expect(
    page.getByRole("region", { name: "Система и данные" }),
  ).toBeVisible();
  await expect(page.getByText("Версия схемы базы")).toBeVisible();
  await page
    .getByRole("button", { name: "Проверить целостность базы" })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("status")).toContainText("Ошибок не найдено");
  await dialog.getByRole("button", { name: "Закрыть", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByLabel("Язык", { exact: true }).selectOption("en");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Check database integrity" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.getByLabel("Language", { exact: true }).selectOption("ru");
  await expect(
    page.getByRole("heading", { name: "Настройки", exact: true }).first(),
  ).toBeVisible();
});

test("Ctrl+F and Ctrl+R work on the Russian and Ukrainian keyboard layouts", async () => {
  await nav("Товары");
  const search = page.getByLabel("Поиск по названию, SKU, штрихкоду", { exact: true });
  const press = (key: string, code: string, ctrl = true) =>
    page.evaluate(
      ([k, c, withCtrl]) =>
        // false — приложение отменило действие по умолчанию, то есть сочетание распознано
        !window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: k as string,
            code: c as string,
            ctrlKey: withCtrl as boolean,
            bubbles: true,
            cancelable: true,
          }),
        ),
      [key, code, ctrl] as const,
    );
  // русская раскладка: физическая клавиша F даёт «а», R — «к»; украинская: F — «а», R — «к»
  await page.locator("h1").click();
  expect(await press("а", "KeyF")).toBe(true);
  await expect(search).toBeFocused();
  expect(await press("к", "KeyR")).toBe(true);
  // латинская раскладка работает как раньше
  await page.locator("h1").click();
  expect(await press("f", "KeyF")).toBe(true);
  await expect(search).toBeFocused();
  expect(await press("r", "KeyR")).toBe(true);
  // посторонние сочетания и клавиши без Ctrl не перехватываются
  expect(await press("я", "KeyZ")).toBe(false);
  expect(await press("а", "KeyF", false)).toBe(false);
  // удержание клавиши (повтор события) обновление не запускает
  expect(
    await page.evaluate(
      () =>
        !window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "к", code: "KeyR", ctrlKey: true, repeat: true, bubbles: true, cancelable: true }),
        ),
    ),
  ).toBe(false);
  // то же настоящими (доверенными) событиями ввода: русская раскладка даёт «а» на клавише F
  const client = await page.context().newCDPSession(page);
  const real = async (key: string, code: string, vk: number) => {
    for (const type of ["keyDown", "keyUp"] as const)
      await client.send("Input.dispatchKeyEvent", { type, modifiers: 2, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  };
  await page.locator("h1").click();
  await real("а", "KeyF", 70);
  await expect(search).toBeFocused();
  // смена раздела не ломает обработчик
  await nav("Склады и остатки");
  await page.locator("h1").click();
  await real("а", "KeyF", 70);
  await expect(search).toBeFocused();
});

// Проход 3, 20.10.2026 (F119/U1): горячие клавиши разделов и F5 — настоящими (доверенными) событиями ввода.
test("Ctrl+1…Ctrl+9 open sections in menu order on any layout, F5 refreshes, modal windows are not interrupted", async () => {
  const client = await page.context().newCDPSession(page);
  const key = async (key: string, code: string, vk: number, modifiers = 2) => {
    for (const type of ["keyDown", "keyUp"] as const)
      await client.send("Input.dispatchKeyEvent", { type, modifiers, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  };
  const menu = await page.locator("nav button").evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()).filter(Boolean));
  expect(menu.slice(0, 3)).toEqual(["Главная", "Товары", "Склады и остатки"]);
  await page.locator("h1").click();
  await key("2", "Digit2", 50);
  await expect(page.getByRole("heading", { name: "Товары", exact: true }).first()).toBeVisible();
  await key("3", "Digit3", 51);
  await expect(page.getByRole("heading", { name: "Склады и остатки", exact: true }).first()).toBeVisible();
  // цифровая клавиатура и девятый раздел
  await key("9", "Numpad9", 105);
  await expect(page.getByRole("heading", { name: menu[8], exact: true }).first()).toBeVisible();
  await key("1", "Digit1", 49);
  await expect(page.getByRole("heading", { name: "Главная", exact: true }).first()).toBeVisible();
  // с Shift сочетание не срабатывает (Ctrl+Shift — другие действия)
  await key("@", "Digit2", 50, 2 | 8);
  await expect(page.getByRole("heading", { name: "Главная", exact: true }).first()).toBeVisible();
  // F5 перечитывает данные: снимок запрашивается заново, а окно не перезагружается
  const before = await page.evaluate(() => performance.getEntriesByType("navigation").length);
  await app.evaluate(({ ipcMain }) => {
    const original = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers.get("storeflow:call")!;
    (globalThis as unknown as { __snapshots: number }).__snapshots = 0;
    ipcMain.removeHandler("storeflow:call");
    ipcMain.handle("storeflow:call", (event, action: string, input: unknown) => {
      if (action === "snapshot") (globalThis as unknown as { __snapshots: number }).__snapshots++;
      return original(event, action, input);
    });
  });
  await key("F5", "F5", 116, 0);
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { __snapshots: number }).__snapshots)).toBeGreaterThan(0);
  expect(await page.evaluate(() => performance.getEntriesByType("navigation").length)).toBe(before);
  // в открытом окне (форма товара) сочетания не переключают раздел
  await key("2", "Digit2", 50);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  await key("3", "Digit3", 51);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Товары", exact: true }).first()).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Отмена" }).click();
  // подсказка о сочетаниях — в «Настройках»
  await nav("Настройки");
  await expect(page.getByText(/Горячие клавиши: Ctrl\+1…Ctrl\+9/)).toBeVisible();
});

test("opens a windows-1251 CSV, shows format info, re-reads with another encoding and imports", async () => {
  const file = path.join(dir, "прайс.csv");
  // "SKU;Название;Цена" in windows-1251 followed by two products
  const text = "SKU;Название;Цена\nA-1;Чай;10,50\nA-2;Кофе;7\n";
  const table = new TextDecoder("windows-1251");
  void table;
  const bytes = Buffer.from(
    [...text].map((ch) => {
      const code = ch.charCodeAt(0);
      if (code < 128) return code;
      if (code >= 0x410 && code <= 0x44f) return code - 0x410 + 0xc0;
      if (ch === "ё") return 0xb8;
      if (ch === "Ё") return 0xa8;
      return 0x3f;
    }),
  );
  fs.writeFileSync(file, bytes);
  await mockFile(file);
  await nav("Excel");
  await page.getByRole("button", { name: "Открыть таблицу" }).click();
  await expect(page.getByTestId("file-info")).toContainText("CSV");
  await expect(page.getByTestId("file-info")).toContainText("windows-1251");
  await expect(page.getByTestId("file-info")).toContainText(";");
  await expect(page.getByText("2 строк", { exact: true })).toBeVisible();
  // force a wrong encoding, then correct it with "re-read"
  await page.getByLabel("Кодировка", { exact: true }).selectOption("utf-8");
  await page.getByRole("button", { name: "Перечитать файл" }).click();
  await expect(page.getByTestId("file-info")).toContainText("utf-8");
  await page
    .getByLabel("Кодировка", { exact: true })
    .selectOption("windows-1251");
  await page.getByRole("button", { name: "Перечитать файл" }).click();
  await expect(page.getByTestId("file-info")).toContainText("windows-1251");
  await expect(
    page.getByRole("cell", { name: "Чай", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Проверить без записи" }).click();
  await expect(
    page.getByText("Создать: 2 · Обновить: 0 · Ошибки: 0"),
  ).toBeVisible();
});

test("settings: CSV export options are saved and applied", async () => {
  await nav("Настройки");
  await page
    .getByLabel("Кодировка CSV при экспорте", { exact: true })
    .selectOption("windows-1251");
  await page
    .getByLabel("Разделитель CSV при экспорте", { exact: true })
    .selectOption(",");
  await expect(
    page.getByLabel("Кодировка CSV при экспорте", { exact: true }),
  ).toHaveValue("windows-1251");
  const settings = await page.evaluate(
    async () =>
      (await (
        window as unknown as {
          storeflow: { call: (a: string, i: unknown) => Promise<unknown> };
        }
      ).storeflow.call("snapshot", {})) as { settings: Record<string, string> },
  );
  expect(settings.settings.csvEncoding).toBe("windows-1251");
  expect(settings.settings.csvDelimiter).toBe(",");
  // десятичный разделитель: по умолчанию «автоматически», выбор сохраняется
  const decimal = page.getByLabel("Десятичный разделитель чисел в CSV и TSV", { exact: true });
  await expect(decimal).toHaveValue("auto");
  await decimal.selectOption("comma");
  await expect(decimal).toHaveValue("comma");
  const saved = await page.evaluate(
    async () =>
      (await (
        window as unknown as {
          storeflow: { call: (a: string, i: unknown) => Promise<unknown> };
        }
      ).storeflow.call("snapshot", {})) as { settings: Record<string, string> },
  );
  expect(saved.settings.csvDecimal).toBe("comma");
  // прежние настройки не потеряны при смене десятичного разделителя
  expect(saved.settings.csvDelimiter).toBe(",");
  expect(saved.settings.csvEncoding).toBe("windows-1251");
});
