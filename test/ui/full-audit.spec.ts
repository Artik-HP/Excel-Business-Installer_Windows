import { test, expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";

let app: ElectronApplication, page: Page, profile: string;
test.beforeEach(async () => {
  const root = path.resolve("local-work/stages/20261103-full-audit/ui");
  fs.mkdirSync(root, { recursive: true });
  profile = fs.mkdtempSync(path.join(root, "p-"));
  if (process.env.STOREFLOW_PACKAGED_EXE && !process.env.STOREFLOW_VERIFICATION_ROOT)
    throw new Error("Packaged mutation tests require isolated verification anchors");
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  delete env.ELECTRON_RUN_AS_NODE; env.STOREFLOW_TEST_DATA = profile;
  app = await _electron.launch({ executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env });
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
});
test.afterEach(async () => { await app?.close(); });
async function workbook() {
  const file = path.join(profile, "check.xlsx"), book = new ExcelJS.Workbook();
  for (const name of ["Первый", "Второй"]) book.addWorksheet(name).addRows([["SKU", "Название", "Количество"], ["A", "Чай", 1]]);
  await book.xlsx.writeFile(file);
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, file);
  return file;
}
test("preflight invalidates every option and retains the previous result when file selection is canceled", async () => {
  const file = await workbook(), before = fs.readFileSync(file);
  await page.getByRole("button", { name: "Проверить файл", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Проверка файла для операции", exact: true });
  await dialog.getByLabel("Операция проверки", { exact: true }).selectOption("catalog");
  await dialog.getByRole("button", { name: "Выбрать и проверить файл", exact: true }).click();
  const result = dialog.getByRole("region", { name: "Результат проверки файла" });
  await expect(result).toContainText("Проверенные требования выполнены");
  const stale = result.getByRole("heading", { name: "Изменены параметры — повторите проверку", exact: true });
  for (const [label, option] of [["Политика каталога", "update"], ["Артикул", "Название"], ["Лист для проверки", "Второй"], ["Кодировка текстового файла", "utf-8"], ["Разделитель текстового файла", ";"]]) {
    await dialog.getByLabel(label, { exact: true }).selectOption(option);
    await expect(stale).toBeVisible();
    await dialog.getByRole("button", { name: "Проверить выбранные параметры", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Проверить выбранные параметры", exact: true })).toBeEnabled();
    await expect(stale).toHaveCount(0);
  }
  const previous = await result.innerText();
  await app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] }); });
  await dialog.getByRole("button", { name: "Выбрать другой файл", exact: true }).click();
  await expect.poll(() => result.innerText()).toBe(previous);
  expect(fs.readFileSync(file)).toEqual(before);
});
test("preflight locks its parameters until a pending file selection completes", async () => {
  const file = await workbook();
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => { await new Promise(resolve => setTimeout(resolve, 1800)); return { canceled: false, filePaths: [f] }; }; }, file);
  await page.getByRole("button", { name: "Проверить файл", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Проверка файла для операции", exact: true });
  await dialog.getByRole("button", { name: "Выбрать и проверить файл", exact: true }).click();
  await expect(dialog.getByLabel("Операция проверки", { exact: true })).toBeDisabled();
  await expect(dialog.getByLabel("Кодировка текстового файла", { exact: true })).toBeDisabled();
  await expect(dialog.getByLabel("Операция проверки", { exact: true })).toBeEnabled();
  await expect(dialog.getByRole("heading", { name: "Проверенные требования выполнены" })).toBeVisible();
});
test("editor changes flow into formula export with a clear notice and preserved source", async () => {
  const source = await workbook(), before = fs.readFileSync(source), output = path.join(profile, "working-formula.xlsx");
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, output);
  await page.locator("nav").getByRole("button", { name: "Excel", exact: true }).click();
  await page.getByRole("button", { name: "Открыть таблицу", exact: true }).click();
  await page.getByRole("button", { name: "Редактор таблицы", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Редактор таблицы", exact: true });
  const cell = editor.getByRole("textbox", { name: "2 · Название", exact: true });
  await cell.fill("После редактирования"); await cell.press("Tab");
  await expect(editor.getByRole("button", { name: "Сохранить всю книгу", exact: true })).toBeEnabled();
  await expect(editor.getByRole("alert")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await page.getByRole("button", { name: "Формулы и совместимость Excel", exact: true }).click();
  const formulas = page.getByRole("dialog", { name: "Формулы и совместимость Excel", exact: true });
  await expect(formulas.getByRole("note")).toContainText("В книге есть правки");
  await formulas.getByLabel("Полученная Excel-формула", { exact: true }).fill("=1+1");
  await formulas.getByRole("button", { name: "Проверить формулу", exact: true }).click();
  await formulas.getByRole("button", { name: "Сохранить рабочие данные с формулой в XLSX", exact: true }).click();
  await expect(formulas.getByText("XLSX сохранён. Откройте его в Excel для пересчёта.", { exact: true })).toBeVisible();
  const saved = new ExcelJS.Workbook(); await saved.xlsx.readFile(output);
  expect(saved.getWorksheet("Первый")!.getCell("B2").value).toBe("После редактирования");
  expect(saved.getWorksheet("Первый")!.getCell("D2").formula).toBe("1+1");
  expect(saved.worksheets).toHaveLength(2);
  expect(fs.readFileSync(source)).toEqual(before);
  await page.screenshot({ path: path.join(profile, "working-formula.png") });
});
