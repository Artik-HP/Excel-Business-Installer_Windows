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
  fs.mkdirSync("modernization/evidence/screenshots", { recursive: true });
  await page.screenshot({
    path: "modernization/evidence/screenshots/trading-analytics.png",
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
