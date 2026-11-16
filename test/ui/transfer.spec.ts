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

// Сценарии «Инструменты данных» и «Конструктор переноса» в настоящем окне приложения.
// Системные диалоги выбора файлов подменяются: приложение получает пути так же, как из диалога.
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-xfer-"));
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

/** Каждое «Открыть» отдаёт следующий список файлов, «Сохранить» — один путь. */
async function mockDialogs(plan: { open: string[][]; save?: string }) {
  await app.evaluate(({ dialog }, { open, save }) => {
    const queue = [...open];
    dialog.showOpenDialog = async () => {
      const next = queue.shift();
      return next
        ? { canceled: false, filePaths: next }
        : { canceled: true, filePaths: [] };
    };
    dialog.showSaveDialog = async () =>
      save
        ? { canceled: false, filePath: save }
        : { canceled: true, filePath: "" };
    dialog.showMessageBox = async () => ({
      response: 1,
      checkboxChecked: false,
    });
  }, plan);
}
const confirmDialog = () =>
  page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Подтверждение" })
    .click();
const csvRows = (file: string) =>
  fs
    .readFileSync(file, "utf8")
    .replace(/^﻿/, "")
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(/[;,]/));

test("data tools: cleaning preview, apply to the working copy, undo and quality checks", async () => {
  const file = path.join(dir, "грязный.csv");
  fs.writeFileSync(
    file,
    "SKU;Название;Цена\nA-1;  Чай  ;10,50\nA-1;  Чай  ;10,50\nA-2;Кофе;7\n",
    "utf8",
  );
  const before = fs.readFileSync(file);
  await mockDialogs({ open: [[file]] });
  await nav("Excel");
  await page.getByRole("button", { name: "Открыть таблицу" }).click();
  await expect(page.getByText("3 строк", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Инструменты данных" }).click();
  const tools = page.getByRole("dialog", { name: "Инструменты данных" });
  for (const step of ["Убрать лишние пробелы", "Удалить дубликаты"]) {
    await tools
      .getByRole("combobox", { name: "Добавить шаг" })
      .selectOption({ label: step });
    await tools
      .getByRole("button", { name: "Добавить шаг", exact: true })
      .click();
  }
  await tools.getByRole("button", { name: "Показать результат" }).click();
  await expect(tools.getByText("Строк: было 3, стало 2")).toBeVisible();
  // предпросмотр ничего не меняет в рабочей копии
  await expect(page.getByText("3 строк", { exact: true })).toBeVisible();
  await tools
    .getByRole("button", { name: "Применить к рабочей копии" })
    .click();
  await expect(tools.getByText("Исходный файл не изменён.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("2 строк", { exact: true })).toBeVisible();
  expect(fs.readFileSync(file)).toEqual(before);
  // отмена возвращает три строки
  await page.getByRole("button", { name: "Инструменты данных" }).click();
  await tools.getByRole("button", { name: "Отменить", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("3 строк", { exact: true })).toBeVisible();
  // проверка качества: повтор артикула находится
  await page.getByRole("button", { name: "Инструменты данных" }).click();
  await tools.getByRole("tab", { name: "Проверка качества" }).click();
  await tools
    .getByRole("group", { name: "Уникальность" })
    .getByLabel("SKU")
    .check();
  await tools.getByRole("button", { name: "Запустить проверку" }).click();
  await expect(tools.getByText(/Найдено проблем/)).toBeVisible();
});

test("transfer constructor: two sources, row filter, dry run, run, journal and rollback", async () => {
  const north = path.join(dir, "север.csv");
  const south = path.join(dir, "юг.csv");
  const out = path.join(dir, "результат.csv");
  fs.writeFileSync(
    north,
    "SKU;Название;Остаток\nA-1;Чай;5\nA-2;Кофе;0\nA-3;Сахар;12\n",
    "utf8",
  );
  fs.writeFileSync(
    south,
    "SKU;Название;Остаток\nB-1;Мука;3\nB-2;Соль;0\n",
    "utf8",
  );
  const sources = [fs.readFileSync(north), fs.readFileSync(south)];
  await mockDialogs({ open: [[north, south]], save: out });
  await nav("Конструктор переноса");
  await page.getByRole("button", { name: "Выбрать файлы-источники" }).click();
  await expect(page.getByRole("heading", { name: "север.csv" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "юг.csv" })).toBeVisible();
  // столбец с именем файла-источника
  await page.getByRole("tab", { name: "2. Режим и цель" }).click();
  await page.getByLabel("Название столбца", { exact: true }).fill("Склад");
  // отбор: Остаток больше 0
  await page.getByRole("tab", { name: "4. Условия отбора" }).click();
  await page.getByRole("button", { name: "+ Условие" }).click();
  const condition = page.locator(".rule-cond");
  await condition
    .getByRole("combobox", { name: "Столбец" })
    .selectOption("Остаток");
  await condition
    .getByRole("combobox", { name: "Режим" })
    .selectOption({ label: "больше" });
  await condition.getByRole("textbox", { name: "Значение" }).fill("0");
  // проверка без записи
  await page.getByRole("tab", { name: "6. Проверка" }).click();
  await page.getByRole("button", { name: "Проверить без записи" }).click();
  const chips = page.getByRole("group", { name: "Предварительный результат" });
  await expect(chips.locator(".chip", { hasText: "Отобрано" })).toContainText(
    "3",
  );
  await expect(
    chips.locator(".chip", { hasText: "Будет добавлено" }),
  ).toContainText("3");
  expect(fs.existsSync(out)).toBe(false);
  // шаблон
  await page
    .getByLabel("Название шаблона", { exact: true })
    .fill("Остатки больше нуля");
  await page.getByRole("button", { name: "Сохранить шаблон" }).click();
  await expect(
    page
      .getByLabel("Сохранённый шаблон")
      .locator("option", { hasText: "Остатки больше нуля" }),
  ).toHaveCount(1);
  // выполнение
  await page.getByRole("tab", { name: "7. Выполнение" }).click();
  await page.getByRole("button", { name: "Выполнить перенос" }).click();
  await confirmDialog();
  await expect(
    page.getByRole("heading", { name: "Созданные файлы" }),
  ).toBeVisible();
  const rows = csvRows(out);
  expect(rows[0]).toEqual(["SKU", "Название", "Остаток", "Склад"]);
  expect(
    rows
      .slice(1)
      .map((r) => r[0])
      .sort(),
  ).toEqual(["A-1", "A-3", "B-1"]);
  expect(rows.find((r) => r[0] === "B-1")?.[3]).toBe("юг.csv");
  // источники не изменились
  expect(fs.readFileSync(north)).toEqual(sources[0]);
  expect(fs.readFileSync(south)).toEqual(sources[1]);
  // журнал и откат
  await page.getByRole("tab", { name: "История" }).click();
  const row = page.getByRole("row", { name: /Копировать/ }).first();
  await expect(row).toContainText("выполнен");
  await row.getByRole("button", { name: "Откатить" }).click();
  await confirmDialog();
  await expect(page.getByText("Перенос откатан")).toBeVisible();
  await expect(
    page.getByRole("row", { name: /Копировать/ }).first(),
  ).toContainText("откатан");
  expect(fs.existsSync(out)).toBe(false);
});

test("transfer constructor: merge into a target table shows updates before writing", async () => {
  const target = path.join(dir, "каталог.csv");
  const source = path.join(dir, "обновление.csv");
  const out = path.join(dir, "каталог-новый.csv");
  fs.writeFileSync(
    target,
    "SKU;Название;Цена\nA-1;Чай;10\nA-2;Кофе;20\n",
    "utf8",
  );
  fs.writeFileSync(source, "SKU;Цена\nA-1;12\nA-3;30\n", "utf8");
  await mockDialogs({ open: [[source], [target]], save: out });
  await nav("Конструктор переноса");
  await page.getByRole("button", { name: "Выбрать файлы-источники" }).click();
  await page.getByRole("tab", { name: "2. Режим и цель" }).click();
  await page.getByRole("radio", { name: /Объединить/ }).check();
  await page.getByRole("button", { name: "Выбрать целевую таблицу" }).click();
  await expect(
    page.getByRole("heading", { name: "каталог.csv" }),
  ).toBeVisible();
  // ключ SKU ↔ SKU подставляется первыми столбцами обеих таблиц
  await page.getByRole("button", { name: "+ Ключ", exact: true }).click();
  await page.getByRole("tab", { name: "6. Проверка" }).click();
  await page.getByRole("button", { name: "Проверить без записи" }).click();
  const chips = page.getByRole("group", { name: "Предварительный результат" });
  await expect(
    chips.locator(".chip", { hasText: "Будет добавлено" }),
  ).toContainText("1");
  await expect(
    chips.locator(".chip", { hasText: "Будет обновлено" }),
  ).toContainText("1");
  await expect(page.locator("del", { hasText: "10" })).toBeVisible();
  await expect(page.locator("ins", { hasText: "12" })).toBeVisible();
  expect(fs.existsSync(out)).toBe(false);
  await page.getByRole("tab", { name: "7. Выполнение" }).click();
  await page.getByRole("button", { name: "Выполнить перенос" }).click();
  await confirmDialog();
  await expect(
    page.getByRole("heading", { name: "Созданные файлы" }),
  ).toBeVisible();
  const rows = csvRows(out);
  expect(rows.find((r) => r[0] === "A-1")).toEqual(["A-1", "Чай", "12"]);
  expect(rows.find((r) => r[0] === "A-2")).toEqual(["A-2", "Кофе", "20"]);
  expect(rows.find((r) => r[0] === "A-3")).toEqual(["A-3", "", "30"]);
  // целевая таблица осталась прежней
  expect(fs.readFileSync(target, "utf8")).toContain("A-1;Чай;10");
});

test("transfer constructor: refuses to run without input and speaks English", async () => {
  await nav("Конструктор переноса");
  await page.getByRole("tab", { name: "6. Проверка" }).click();
  await page.getByRole("button", { name: "Проверить без записи" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Сначала выберите файлы-источники",
  );
  await nav("Настройки");
  await page.getByLabel("Язык", { exact: true }).selectOption("en");
  await nav("Transfer builder");
  await expect(
    page
      .getByRole("heading", { name: "Transfer builder", exact: true })
      .first(),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "1. Source" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "6. Check" })).toBeVisible();
  await page.getByRole("tab", { name: "2. Mode and target" }).click();
  await expect(page.getByRole("radio", { name: /Merge/ })).toBeVisible();
});
