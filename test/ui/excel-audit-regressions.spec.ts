import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import ExcelJS from "exceljs";
let app: ElectronApplication, page: Page, root: string;
const evidence = process.env.STOREFLOW_EXCEL_AUDIT_DIR;
async function screenshot(name: string) {
  if (evidence) {
    fs.mkdirSync(evidence, { recursive: true });
    await page.screenshot({ path: path.join(evidence, name), fullPage: true });
  }
}
test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-excel-independent-ui-"));
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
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
  const real = fs.realpathSync(root),
    temp = fs.realpathSync(os.tmpdir());
  if (
    !real.startsWith(temp + path.sep) ||
    !path.basename(real).startsWith("sf-excel-independent-ui-")
  )
    throw new Error("Unexpected cleanup path");
  fs.rmSync(real, { recursive: true, force: true });
});
async function open(name: string) {
  const source = path.join(root, name),
    book = new ExcelJS.Workbook(),
    ws = book.addWorksheet("Data");
  if (name === "grouped-incomplete.xlsx") {
    ws.addRows([
      ["Місце зберігання", null, "Конец"],
      ["Номенклатура.Артикул", "Номенклатура.Найменування", "Кількість"],
      ["A", null, 15],
      ["007", null, 5],
      [null, "Missing SKU", 7],
      ["009", "Valid", 3],
    ]);
    ws.mergeCells("A1:B1");
    ws.mergeCells("A3:B3");
  } else if (name === "datetime.xlsx") {
    ws.addRows([
      ["SKU", "Store", "Stock", "Timestamp"],
      ["007", "A", 1, new Date("2026-10-17T15:30:45Z")],
    ]);
    ws.getCell("D2").numFmt = "yyyy-mm-dd hh:mm:ss";
  } else
    ws.addRows([
      ["SKU", "Stock"],
      ["007", 3],
    ]);
  await book.xlsx.writeFile(source);
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, source);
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
  return modal;
}
test("U01 date/time survives the actual trading import screen", async () => {
  const modal = await open("datetime.xlsx");
  await expect(modal.locator("table")).toContainText("2026-10-17");
  await screenshot("U01-datetime.png");
  await expect(modal.locator("table")).toContainText("15:30:45");
});
test("U02 incomplete grouped product rows reach diagnostics", async () => {
  const modal = await open("grouped-incomplete.xlsx");
  await modal
    .getByRole("tab", { name: "Проверка данных", exact: true })
    .click();
  await modal
    .getByRole("button", { name: "Проверить данные", exact: true })
    .click();
  await expect(modal.getByTestId("trade-quality")).toBeVisible();
  await screenshot("U02-grouped.png");
  await expect(modal.getByTestId("trade-quality")).toContainText(
    "Проверено строк: 3",
  );
});
test("U03 computed numeric column keeps a numeric native type", async () => {
  const modal = await open("computed.xlsx");
  await modal
    .getByLabel("Операция со столбцом", { exact: true })
    .selectOption("calculate");
  await modal.getByLabel("Новое имя", { exact: true }).fill("Computed");
  await modal.getByLabel("Выражение", { exact: true }).fill("[Stock] * 0");
  await modal
    .getByRole("button", { name: "Изменить рабочую копию", exact: true })
    .click();
  await expect(modal.locator("table")).toContainText("Computed");
  await screenshot("U03-computed.png");
  await expect(modal.locator("thead")).toContainText("Computed · number");
});
test("U04 renaming a hidden column keeps it hidden", async () => {
  const modal = await open("hidden.xlsx");
  await modal.getByLabel("Столбец", { exact: true }).selectOption("Stock");
  await modal
    .getByLabel("Операция со столбцом", { exact: true })
    .selectOption("hide");
  await modal
    .getByRole("button", { name: "Изменить рабочую копию", exact: true })
    .click();
  await expect(modal.locator("thead")).not.toContainText("Stock");
  await modal
    .getByLabel("Операция со столбцом", { exact: true })
    .selectOption("rename");
  await modal.getByLabel("Новое имя", { exact: true }).fill("Qty");
  await modal
    .getByRole("button", { name: "Изменить рабочую копию", exact: true })
    .click();
  await screenshot("U04-hidden.png");
  await expect(modal.locator("thead")).not.toContainText("Qty");
});

test("U05 folder selection preserves a concurrently edited file pattern", async () => {
  const inbox = path.join(root, "inbox");
  fs.mkdirSync(inbox);
  await page
    .locator("nav")
    .getByRole("button", { name: "Автоматизация", exact: true })
    .click();
  await page
    .getByLabel("Из шаблона", { exact: true })
    .selectOption({ label: "Прайс поставщика из папки" });
  const editor = page.getByRole("dialog", {
      name: "Новый сценарий",
      exact: true,
    }),
    when = editor.getByRole("group", { name: "Когда", exact: true });
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => {
      await new Promise((r) => setTimeout(r, 700));
      return { canceled: false, filePaths: [folder] };
    };
  }, inbox);
  await when
    .getByRole("button", { name: "Выбрать папку: Папка", exact: true })
    .click();
  await when.getByLabel("Маска файла", { exact: true }).fill("*.csv");
  await expect(when.getByLabel("Папка", { exact: true })).not.toHaveValue("");
  await screenshot("U05-workflow-pattern.png");
  await expect(when.getByLabel("Маска файла", { exact: true })).toHaveValue(
    "*.csv",
  );
});

test("U06 legacy editor supports the displayed column 120", async () => {
  const source = path.join(root, "wide-legacy.csv");
  fs.writeFileSync(
    source,
    ["SKU", "Name", ...Array.from({ length: 118 }, (_, i) => "Col" + i)].join(
      ";",
    ) +
      "\n" +
      ["007", "Tea", ...Array.from({ length: 118 }, () => "1")].join(";"),
  );
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, source);
  await page
    .locator("nav")
    .getByRole("button", { name: "Excel", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Открыть таблицу", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Редактор таблицы", exact: true })
    .click();
  const editor = page.getByRole("dialog"),
    cell = editor.getByRole("textbox", { name: "2 · Col117", exact: true });
  await cell.fill("Changed");
  await cell.press("Tab");
  await expect(
    editor.getByRole("button", { name: "Сохранить всю книгу", exact: true }),
  ).toBeEnabled();
  await screenshot("U06-wide-editor.png");
  await expect(editor.getByRole("alert")).toHaveCount(0);
  const output = path.join(root, "edited-wide.xlsx");
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, output);
  await editor
    .getByRole("button", { name: "Сохранить всю книгу", exact: true })
    .click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(output);
  expect(book.worksheets[0].getCell(2, 120).value).toBe("Changed");
});

test("U07 a late folder result cannot restore a replaced trigger", async () => {
  const inbox = path.join(root, "inbox");
  fs.mkdirSync(inbox);
  await page
    .locator("nav")
    .getByRole("button", { name: "Автоматизация", exact: true })
    .click();
  await page
    .getByLabel("Из шаблона", { exact: true })
    .selectOption({ label: "Прайс поставщика из папки" });
  const editor = page.getByRole("dialog", {
      name: "Новый сценарий",
      exact: true,
    }),
    when = editor.getByRole("group", { name: "Когда", exact: true });
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => {
      await new Promise((r) => setTimeout(r, 700));
      return { canceled: false, filePaths: [folder] };
    };
  }, inbox);
  await when
    .getByRole("button", { name: "Выбрать папку: Папка", exact: true })
    .click();
  await when
    .getByLabel("Как запускать", { exact: true })
    .selectOption("manual");
  // This read waits behind the pending native dialog action, then checks the current renderer.
  await expect(
    editor.getByRole("button", { name: "Сохранить сценарий", exact: true }),
  ).toBeEnabled();
  await expect(when.getByLabel("Как запускать", { exact: true })).toHaveValue(
    "manual",
  );
  await expect(when.getByLabel("Маска файла", { exact: true })).toHaveCount(0);
});
