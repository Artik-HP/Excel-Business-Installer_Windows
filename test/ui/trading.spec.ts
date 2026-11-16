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
import { docScreenshot } from "./doc-screenshot";
let root: string, app: ElectronApplication, page: Page;
test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-trading-ui-"));
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (e): e is [string, string] => e[1] !== undefined,
      ),
    ),
    STOREFLOW_TEST_DATA: path.join(root, "data"),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
    env,
  });
  page = await app.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Главная", exact: true }),
  ).toBeVisible();
});
test.afterEach(async () => {
  await app?.close();
  if (root) fs.rmSync(root, { recursive: true, force: true });
});
async function dialogs(source: string, output: string) {
  await app.evaluate(
    ({ dialog }, { source, output }) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [source],
      });
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: output,
      });
    },
    { source, output },
  );
}
async function open() {
  await page
    .locator("nav")
    .getByRole("button", { name: "Excel", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Торговые таблицы", exact: true })
    .click();
  const modal = page.getByRole("dialog", {
    name: "Торговые таблицы",
    exact: true,
  });
  await modal
    .getByRole("button", { name: "Открыть торговые файлы", exact: true })
    .click();
  await expect(
    modal.getByRole("tab", { name: "Структура и столбцы" }),
  ).toBeVisible();
  return modal;
}
test("trade planning through UI previews, exports, confirms, undoes and persists a recipe", async () => {
  const source = path.join(root, "stock.xlsx"),
    output = path.join(root, "plan.xlsx");
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([
    ["SKU", "Store", "Stock", "Sales", "Reserve"],
    ["007", "A", 12, 0, 2],
    ["007", "B", 1, 9, 0],
    ["007", "C", 0, 3, 0],
  ]);
  await book.xlsx.writeFile(source);
  const before = fs.readFileSync(source);
  await dialogs(source, output);
  const modal = await open();
  await modal.getByRole("tab", { name: "Планирование перемещений" }).click();
  await expect(modal.getByLabel("Артикул / SKU", { exact: true })).toHaveValue(
    "SKU",
  );
  await modal
    .getByLabel("Магазины-источники (через |; пусто — все)", { exact: true })
    .fill("A");
  await modal
    .getByLabel("Магазины-получатели (через |; пусто — все)", { exact: true })
    .fill("B|C");
  await modal
    .getByLabel("Оставить у источника сверх резерва", { exact: true })
    .fill("2");
  await modal
    .getByLabel("Целевой остаток получателя", { exact: true })
    .fill("8");
  await modal
    .getByRole("button", { name: "Рассчитать перемещения", exact: true })
    .click();
  const plan = modal.getByTestId("trade-plan");
  await expect(plan).toContainText("К перемещению: 8");
  await expect(plan).toContainText("Сумма до: 13");
  await expect(plan).toContainText("Сумма после: 13");
  await plan
    .getByRole("button", { name: "Экспорт плана", exact: true })
    .click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  const exported = new ExcelJS.Workbook();
  await exported.xlsx.readFile(output);
  expect(exported.worksheets[0].rowCount).toBe(3);
  await plan
    .getByRole("button", {
      name: "Применить план к рабочей копии",
      exact: true,
    })
    .click();
  const confirmation = page
    .getByRole("dialog")
    .filter({ hasText: "Применить количества к рабочей копии?" });
  await confirmation
    .getByRole("button", { name: "Подтверждение", exact: true })
    .click();
  await expect(modal.getByRole("status")).toContainText("План применён");
  await modal
    .getByRole("button", { name: "Отменить последнее изменение", exact: true })
    .click();
  await modal
    .getByRole("button", { name: "Рассчитать перемещения", exact: true })
    .click();
  await expect(plan).toContainText("К перемещению: 8");
  await modal.locator("details").last().locator("summary").click();
  await modal
    .getByRole("textbox", { name: "Имя шаблона", exact: true })
    .fill("Test replenishment");
  await modal
    .getByRole("button", { name: "Сохранить шаблон", exact: true })
    .click();
  await expect(
    modal
      .getByRole("combobox", { name: "Загрузить шаблон", exact: true })
      .getByRole("option", { name: "Test replenishment" }),
  ).toHaveCount(1);
  await modal.getByRole("tab", { name: "Анализ запасов и продаж" }).click();
  await modal
    .getByRole("button", { name: "Рассчитать аналитику", exact: true })
    .click();
  await expect(
    modal.getByRole("button", { name: "Экспорт аналитики", exact: true }),
  ).toBeVisible();
  await modal
    .getByRole("button", { name: "Экспорт аналитики", exact: true })
    .scrollIntoViewIfNeeded();
  expect(
    await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  expect(fs.readFileSync(source)).toEqual(before);
  await page.screenshot({
    path: docScreenshot("modernization/evidence/screenshots/trading-analytics.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 800, height: 700 });
  expect(
    await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
});
test("dynamic columns and original XLSX formula preservation work through real IPC", async () => {
  const source = path.join(root, "formula.xlsx"),
    output = path.join(root, "copy.xlsx");
  const book = new ExcelJS.Workbook(),
    ws = book.addWorksheet("Data");
  ws.addRows([
    ["SKU", "Stock", "Order"],
    ["007", 10, { formula: "MAX(0,B2*2)", result: 20 }],
  ]);
  ws.getCell("C2").numFmt = "0.00";
  book
    .addWorksheet("Late header")
    .addRows([["Report"], [], ["SKU", "Name", "Stock"], ["008", "Tea", 3]]);
  await book.xlsx.writeFile(source);
  const before = fs.readFileSync(source);
  await dialogs(source, output);
  const modal = await open();
  await expect(modal.locator("table")).toContainText("=MAX(0,B2*2)");
  await modal
    .getByLabel("Операция со столбцом", { exact: true })
    .selectOption("add");
  await modal.getByLabel("Новое имя", { exact: true }).fill("Custom");
  await modal.getByLabel("Значение", { exact: true }).fill("hello");
  await modal
    .getByRole("button", { name: "Изменить рабочую копию", exact: true })
    .click();
  await expect(modal.locator("table")).toContainText("hello");
  await modal
    .getByRole("button", { name: "Отменить последнее изменение", exact: true })
    .click();
  const sheets = modal.getByLabel("Лист", { exact: true });
  const late = await sheets
    .getByRole("option")
    .filter({ hasText: "Late header" })
    .getAttribute("value");
  await sheets.selectOption(late!);
  await expect(
    modal.getByLabel("Строка заголовков", { exact: true }),
  ).toHaveValue("3");
  const first = await sheets
    .getByRole("option")
    .filter({ hasText: "· Data" })
    .getAttribute("value");
  await sheets.selectOption(first!);
  await expect(
    modal.getByLabel("Строка заголовков", { exact: true }),
  ).toHaveValue("1");
  await modal
    .getByRole("button", {
      name: "Копия исходной XLSX с формулами",
      exact: true,
    })
    .click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  expect(fs.readFileSync(output)).toEqual(before);
  const result = new ExcelJS.Workbook();
  await result.xlsx.readFile(output);
  expect(result.worksheets[0].getCell("C2").formula).toBe("MAX(0,B2*2)");
});
test("data checks show original rows and confirmed exclusion can be undone", async () => {
  const source = path.join(root, "conflicts.xlsx"),
    book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([
    ["SKU", "Store", "Stock"],
    ["007", "A", 3],
    ["007", "A", 4],
    ["008", "B", -1],
  ]);
  await book.xlsx.writeFile(source);
  const before = fs.readFileSync(source);
  await dialogs(source, path.join(root, "export.xlsx"));
  const modal = await open();
  await modal
    .getByRole("tab", { name: "Проверка данных", exact: true })
    .click();
  await modal
    .getByRole("button", { name: "Проверить данные", exact: true })
    .click();
  const report = modal.getByTestId("trade-quality");
  await expect(report).toContainText("Повторный снимок: 2");
  await expect(report).toContainText("Отрицательное значение: 1");
  await report
    .getByRole("checkbox", { name: "Data · 3 · SKU", exact: true })
    .check();
  await report
    .getByRole("button", {
      name: "Исключить выбранные строки (1)",
      exact: true,
    })
    .click();
  await page
    .getByRole("dialog", { name: "Подтверждение", exact: true })
    .getByRole("button", { name: "Подтверждение", exact: true })
    .click();
  await modal
    .getByRole("button", { name: "Проверить данные", exact: true })
    .click();
  await expect(report).toContainText("Повторный снимок: 0");
  await modal
    .getByRole("button", { name: "Отменить последнее изменение", exact: true })
    .click();
  await modal
    .getByRole("button", { name: "Проверить данные", exact: true })
    .click();
  await expect(report).toContainText("Повторный снимок: 2");
  expect(fs.readFileSync(source)).toEqual(before);
});

test("quality report exports original row numbers and preserves the source workbook", async () => {
  const source = path.join(root, "quality.xlsx"), output = path.join(root, "quality-report.xlsx");
  const book = new ExcelJS.Workbook(); book.addWorksheet("Data").addRows([["SKU", "Store", "Stock"], ["001", "A", -1]]);
  await book.xlsx.writeFile(source); const before = fs.readFileSync(source);
  await dialogs(source, output); const modal = await open();
  await modal.getByRole("tab", { name: "Проверка данных", exact: true }).click();
  await modal.getByRole("button", { name: "Проверить данные", exact: true }).click();
  await modal.getByRole("button", { name: "Экспорт отчёта о проверке", exact: true }).click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  const result = new ExcelJS.Workbook(); await result.xlsx.readFile(output);
  expect(result.worksheets[0].getCell("C2").value).toBe(2);
  expect(fs.readFileSync(source)).toEqual(before);
});

test("purchase recommendation shows reserves, package rounding and its calculation", async () => {
  const source = path.join(root, "purchase.xlsx"), output = path.join(root, "purchase-report.xlsx");
  const book = new ExcelJS.Workbook(); book.addWorksheet("Data").addRows([["SKU", "Store", "Stock", "Sales", "Reserve", "Pack"], ["001", "A", 8, 10, 7, 5]]);
  await book.xlsx.writeFile(source); await dialogs(source, output); const modal = await open();
  await modal.getByRole("tab", { name: "Анализ запасов и продаж", exact: true }).click();
  await modal.getByLabel("Дней в периоде продаж", { exact: true }).fill("10");
  await modal.getByLabel("Дней покрытия", { exact: true }).fill("10");
  await modal.getByRole("button", { name: "Рассчитать аналитику", exact: true }).click();
  await expect(modal).toContainText("остаток 8 − резерв 7 = доступно 1");
  await expect(modal).toContainText("закупка 10");
});

test("recipe validation blocks conflicts and later compares two transfer variants", async () => {
  const source = path.join(root, "variants.xlsx"), output = path.join(root, "variants-report.xlsx");
  const book = new ExcelJS.Workbook(); book.addWorksheet("Data").addRows([["SKU", "Store", "Stock"], ["001", "A", 10], ["001", "B", 0]]);
  await book.xlsx.writeFile(source); await dialogs(source, output); const modal = await open();
  await modal.getByRole("tab", { name: "Планирование перемещений", exact: true }).click();
  await modal.getByLabel("Магазины-источники (через |; пусто — все)", { exact: true }).fill("A");
  await modal.getByLabel("Магазины-получатели (через |; пусто — все)", { exact: true }).fill("B");
  await modal.getByLabel("Целевой остаток получателя", { exact: true }).fill("3");
  await modal.locator("summary").filter({ hasText: "Имя шаблона" }).click();
  await modal.getByRole("button", { name: "Проверить данные и рассчитать по шаблону", exact: true }).click();
  await expect(modal.getByTestId("trade-plan")).toContainText("К перемещению: 3");
  await modal.getByLabel("Целевой остаток получателя", { exact: true }).fill("5");
  await modal.getByRole("button", { name: "Рассчитать перемещения", exact: true }).click();
  const variants = modal.getByTestId("trade-variants"); await variants.locator("summary").click();
  await expect(variants).toContainText("Предыдущий вариант");
  await expect(variants.locator("tbody tr")).toHaveText(["001AB35"]);
  await variants.getByRole("button", { name: "Экспорт XLSX", exact: true }).click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
});

test("comparison previews a selected sheet, shows price changes and exports the reviewed result", async () => {
  const source = path.join(root, "prices-before.xlsx"), second = path.join(root, "prices-after.xlsx"), output = path.join(root, "price-diff.xlsx");
  const a = new ExcelJS.Workbook(); a.addWorksheet("Data").addRows([["SKU", "Price"], ["001", 0]]); await a.xlsx.writeFile(source);
  const b = new ExcelJS.Workbook(); b.addWorksheet("Empty").addRow(["SKU", "Price"]); b.addWorksheet("Prices").addRows([["Price", "SKU"], [4, "001"]]); await b.xlsx.writeFile(second);
  const original = fs.readFileSync(source), originalSecond = fs.readFileSync(second);
  await dialogs(source, output);
  await page.locator("nav").getByRole("button", { name: "Excel", exact: true }).click();
  await page.getByRole("button", { name: "Открыть таблицу", exact: true }).click();
  await page.getByRole("button", { name: "Редактор таблицы", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Редактор таблицы", exact: true });
  await editor.getByLabel("Колонка уникального ключа", { exact: true }).selectOption("SKU");
  await dialogs(second, output);
  await editor.getByRole("button", { name: "Сравнить таблицы", exact: true }).click();
  await editor.getByLabel("Лист второй книги", { exact: true }).selectOption("Prices");
  await editor.getByRole("button", { name: "Сравнить таблицы", exact: true }).click();
  const report = editor.getByTestId("comparison-preview");
  await expect(report).toContainText("Price: 0 → 4");
  await expect(report).toContainText("% не определён");
  await report.getByRole("button", { name: "Экспорт XLSX", exact: true }).click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  const result = new ExcelJS.Workbook(); await result.xlsx.readFile(output);
  expect(result.worksheets[0].getCell("A2").value).toBe("001");
  expect(fs.readFileSync(source)).toEqual(original); expect(fs.readFileSync(second)).toEqual(originalSecond);
});

test("the recipe shortcut opens conflicts instead of calculating an invalid plan", async () => {
  const source = path.join(root, "invalid-recipe.xlsx"), book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([["SKU", "Store", "Stock"], ["001", "A", -1]]); await book.xlsx.writeFile(source);
  await dialogs(source, path.join(root, "unused.xlsx")); const modal = await open();
  await modal.getByRole("tab", { name: "Планирование перемещений", exact: true }).click();
  await modal.locator("summary").filter({ hasText: "Имя шаблона" }).click();
  await modal.getByRole("button", { name: "Проверить данные и рассчитать по шаблону", exact: true }).dblclick();
  await expect(modal.getByRole("tab", { name: "Проверка данных", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(modal.getByTestId("trade-quality")).toContainText("Отрицательное значение: 1");
  await expect(modal.getByTestId("trade-plan")).toHaveCount(0);
});

test("store purchase scope reveals a local shortage and exports all rows despite the window filter", async () => {
  const source = path.join(root, "store-purchases.xlsx"), output = path.join(root, "store-purchases-report.xlsx");
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([
    ["SKU", "Store", "Stock", "Sales", "Reserve", "Pack", "Incoming"],
    ["001", "A", 20, 0, 0, 1, 0], ["001", "B", 0, 10, 0, 1, 0], ["002", "C", 8, 0, 9, 1, 0],
  ]);
  await book.xlsx.writeFile(source); const before = fs.readFileSync(source);
  await dialogs(source, output); const modal = await open();
  await modal.getByRole("tab", { name: "Анализ запасов и продаж", exact: true }).click();
  await modal.getByLabel("Дней в периоде продаж", { exact: true }).fill("10");
  await modal.getByLabel("Дней покрытия", { exact: true }).fill("10");
  await modal.getByRole("button", { name: "Рассчитать аналитику", exact: true }).click();
  await expect(modal.getByTestId("trade-analysis")).toContainText("Расчёт по сети");
  await modal.getByLabel("Только к закупке или с дефицитом", { exact: true }).check();
  await expect(modal.getByTestId("trade-analysis").locator("tbody tr")).toHaveCount(0);
  await expect(modal).toContainText("По выбранному фильтру строк нет");
  await modal.getByLabel("Режим расчёта закупки", { exact: true }).selectOption("store");
  await expect(modal.getByTestId("trade-analysis")).toHaveCount(0);
  await modal.getByRole("button", { name: "Рассчитать аналитику", exact: true }).click();
  const report = modal.getByTestId("trade-analysis");
  await expect(report.locator("tbody tr")).toHaveCount(1);
  await expect(report.locator("tbody tr")).toContainText("закупка 10");
  await report.getByRole("searchbox").fill("B");
  await expect(report.locator("tbody tr")).toHaveCount(1);
  await report.getByRole("button", { name: "Экспорт аналитики", exact: true }).click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  const result = new ExcelJS.Workbook(); await result.xlsx.readFile(output);
  expect(result.getWorksheet("Товары")!.rowCount).toBe(4);
  expect(result.getWorksheet("К закупке")!.getCell("H2").value).toBe(10);
  expect(result.getWorksheet("К закупке")!.getCell("L2").value).toBe("B");
  expect(result.getWorksheet("Товары")!.getCell("H4").value).toBeNull();
  expect(fs.readFileSync(source)).toEqual(before);
  if (process.env.STOREFLOW_STAGE_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.STOREFLOW_STAGE_SCREENSHOTS, "store-purchase-analysis.png"), fullPage: true });
});

test("manual receipt mapping shows maximum-constrained shortage and numeric report fields", async () => {
  const source = path.join(root, "incoming.xlsx"), output = path.join(root, "shortage.xlsx");
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([["SKU", "Store", "Stock", "Sales", "Reserve", "Pack", "Delivery", "Maximum"], ["001", "A", 8, 10, 7, 5, 5, 12]]);
  await book.xlsx.writeFile(source); const before = fs.readFileSync(source);
  await dialogs(source, output); const modal = await open();
  await modal.getByRole("tab", { name: "Анализ запасов и продаж", exact: true }).click();
  await modal.getByLabel("Ожидаемые поступления", { exact: true }).selectOption("Delivery");
  await modal.getByLabel("Дней в периоде продаж", { exact: true }).fill("10");
  await modal.getByLabel("Дней покрытия", { exact: true }).fill("10");
  await modal.getByRole("button", { name: "Рассчитать аналитику", exact: true }).click();
  const report = modal.getByTestId("trade-analysis");
  await expect(report).toContainText("поступления 5, ожидается доступно 6");
  await expect(report).toContainText("непокрытый дефицит 4");
  await expect(report).toContainText("закупка ограничена максимумом");
  const row = report.locator("tbody tr");
  expect((await row.boundingBox())!.height).toBeLessThan(200);
  await row.getByText("Расчёт рекомендации", { exact: true }).click();
  await expect(row.getByText(/поступления 5, ожидается доступно 6/)).toBeVisible();
  await report.getByLabel("Только к закупке или с дефицитом", { exact: true }).check();
  await expect(report.locator("tbody tr")).toHaveCount(1);
  await report.getByRole("button", { name: "Экспорт аналитики", exact: true }).click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  const result = new ExcelJS.Workbook(); await result.xlsx.readFile(output);
  expect(result.getWorksheet("К закупке")!.rowCount).toBe(1);
  expect(result.getWorksheet("Дефицит")!.getCell("O2").value).toBe(4);
  expect(fs.readFileSync(source)).toEqual(before);
  await row.getByText("Расчёт рекомендации", { exact: true }).click();
  await page.setViewportSize({ width: 1024, height: 768 });
  const exportButton = report.getByRole("button", { name: "Экспорт аналитики", exact: true });
  await exportButton.scrollIntoViewIfNeeded();
  await expect(exportButton).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (process.env.STOREFLOW_STAGE_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.STOREFLOW_STAGE_SCREENSHOTS, "incoming-shortage.png"), fullPage: true });
});

test("invalid incoming values are diagnosed at their source row and cannot produce an analysis", async () => {
  const source = path.join(root, "bad-incoming.xlsx"), output = path.join(root, "quality-incoming.xlsx");
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([["SKU", "Store", "Stock", "Sales", "Incoming"], ["001", "A", 1, 10, -2]]);
  await book.xlsx.writeFile(source); await dialogs(source, output); const modal = await open();
  await modal.getByRole("tab", { name: "Проверка данных", exact: true }).click();
  await modal.getByRole("button", { name: "Проверить данные", exact: true }).click();
  await expect(modal.getByTestId("trade-quality")).toContainText("Отрицательное значение: 1");
  await expect(modal.getByTestId("trade-quality")).toContainText("Incoming");
  await modal.getByRole("button", { name: "Экспорт отчёта о проверке", exact: true }).click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  const result = new ExcelJS.Workbook(); await result.xlsx.readFile(output);
  expect(result.worksheets[0].getCell("C2").value).toBe(2);
  expect(result.worksheets[0].getCell("G2").value).toBe(-2);
  await modal.getByRole("tab", { name: "Анализ запасов и продаж", exact: true }).click();
  await modal.getByRole("button", { name: "Рассчитать аналитику", exact: true }).click();
  await expect(modal.getByTestId("trade-analysis")).toHaveCount(0);
  await expect(modal.getByRole("alert")).toBeVisible();
});
