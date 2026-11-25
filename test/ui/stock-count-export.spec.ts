import { test, expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";

let app: ElectronApplication, page: Page, directory: string;
const call = <T>(action: string, input: unknown = {}) =>
  page.evaluate(([a, value]) => window.storeflow.call<T>(a as never, value), [action, input] as const);

test.beforeEach(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "sf-count-ui-"));
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
  delete env.ELECTRON_RUN_AS_NODE;
  env.STOREFLOW_TEST_DATA = directory;
  const executablePath = process.env.STOREFLOW_PACKAGED_EXE;
  app = await _electron.launch({ executablePath, args: executablePath ? ["--verify"] : ["."], env });
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
  const window = await app.browserWindow(page);
  await window.evaluate(win => { win.setIgnoreMouseEvents(true); win.focus(); });
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
  await page.mouse.move(1, 1);
});
test.afterEach(async () => {
  await app?.close();
  if (directory) fs.rmSync(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
});
async function review(counted = "2") {
  const store = await call<{ id: string }>("storeSave", { name: "Центр", address: "", contact: "", active: true });
  const tea = await call<{ id: string }>("productSave", { sku: "00123", name: "Чай", cost: 1000, price: 2000 });
  const coffee = await call<{ id: string }>("productSave", { sku: "OK", name: "Кофе", cost: 300 });
  await call("post", { id: crypto.randomUUID(), kind: "receipt", store: store.id,
    lines: [{ product: tea.id, qty: 10000 }, { product: coffee.id, qty: 5000 }] });
  await page.locator("nav").getByRole("button", { name: "Склады и остатки", exact: true }).click();
  await page.getByRole("button", { name: "Складская операция", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Складская операция", exact: true });
  await form.getByLabel("Операция", { exact: true }).selectOption("adjustment");
  await form.getByLabel("Магазин", { exact: true }).selectOption(store.id);
  await form.getByLabel("Товары", { exact: true }).selectOption(tea.id);
  await form.getByRole("button", { name: "Добавить позицию", exact: true }).click();
  await form.getByLabel("Товары", { exact: true }).last().selectOption(coffee.id);
  const reason = form.locator('[name="note"]');
  const facts = form.getByLabel("Фактически насчитано", { exact: true });
  await expect(async () => {
    await reason.fill("Пересчёт полки");
    await facts.first().fill(counted);
    await facts.last().fill("5");
    await expect(reason).toHaveValue("Пересчёт полки", { timeout: 800 });
    await expect(facts.first()).toHaveValue(counted, { timeout: 800 });
    await expect(facts.last()).toHaveValue("5", { timeout: 800 });
  }).toPass({ timeout: 8000 });
  await form.getByRole("button", { name: "Сверить расхождения", exact: true }).click();
  return { form, store, tea };
}

test("stocktake filter, hover, mini-help and full XLSX export preserve unposted stock", async ({}, info) => {
  const { form, store, tea } = await review();
  const table = form.getByRole("region", { name: "Сверить расхождения", exact: true });
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await form.getByRole("checkbox", { name: "Только расхождения", exact: true }).check();
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(form).toContainText("Показано строк: 1 / 2");
  await expect(form).toContainText("Выгрузка содержит все строки сверки и не проводит документ");
  const button = form.getByRole("button", { name: "Сохранить сверку в XLSX", exact: true });
  await button.hover();
  const popup = page.locator(".help-tooltip");
  await expect(popup).toContainText("Сохраняет все строки актуальной сверки");
  await popup.getByRole("button", { name: "Подробнее в справке", exact: true }).click();
  const article = page.getByRole("dialog", { name: "Фактический остаток при инвентаризации", exact: true });
  await expect(article).toContainText("файл не проводит документ и не меняет склад");
  await page.keyboard.press("Escape");
  await expect(article).not.toBeVisible();
  await button.focus();
  await page.keyboard.press("F1");
  await expect(popup).toContainText("Сохраняет все строки актуальной сверки");
  await page.keyboard.press("Escape");
  const output = path.join(directory, "review.xlsx");
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, output);
  await button.click();
  await expect(form.getByText("Сверка сохранена. Остатки не изменены.", { exact: true })).toBeVisible();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(output);
  expect(book.worksheets[0].rowCount).toBe(3);
  expect(book.worksheets[0].getRow(2).getCell(5).value).toBe("00123");
  expect(book.worksheets[0].getRow(2).getCell(10).value).toBe(-8);
  expect(book.worksheets[0].getRow(3).getCell(10).value).toBe(0);
  const stock = await call<{ qty: number }[]>("availability", { store: store.id, product: tea.id });
  expect(stock[0].qty).toBe(10000);
  await expect(form.getByRole("button", { name: "Провести инвентаризацию", exact: true })).toBeEnabled();
  await page.screenshot({ path: info.outputPath("stocktake-export.png") });
});

test("cancelled and stale stocktake exports preserve files and the draft", async () => {
  const { form, store, tea } = await review();
  const button = form.getByRole("button", { name: "Сохранить сверку в XLSX", exact: true });
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => ({ canceled: true, filePath: "" });
  });
  await button.click();
  await expect(button).toBeEnabled();
  await expect(form.getByText("Сверка сохранена. Остатки не изменены.", { exact: true })).toHaveCount(0);
  const output = path.join(directory, "preserved.xlsx");
  fs.writeFileSync(output, "preserved");
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, output);
  await call("post", { id: crypto.randomUUID(), kind: "receipt", store: store.id, lines: [{ product: tea.id, qty: 1000 }] });
  await button.click();
  await expect(form.getByRole("alert")).toContainText("Остатки или резервы изменились");
  expect(fs.readFileSync(output, "utf8")).toBe("preserved");
  await form.getByRole("button", { name: "Изменить подсчёт", exact: true }).click();
  await expect(form.getByLabel("Фактически насчитано", { exact: true }).first()).toHaveValue("2");
});

test("matching counts can be exported while posting stays disabled", async () => {
  const { form } = await review("10");
  await expect(form.getByRole("button", { name: "Провести инвентаризацию", exact: true })).toBeDisabled();
  await form.getByRole("checkbox", { name: "Только расхождения", exact: true }).check();
  await expect(form).toContainText("Показано строк: 0 / 2");
  const output = path.join(directory, "matching.xlsx");
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, output);
  await form.getByRole("button", { name: "Сохранить сверку в XLSX", exact: true }).click();
  await expect(form.getByText("Сверка сохранена. Остатки не изменены.", { exact: true })).toBeVisible();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(output);
  expect(book.worksheets[0].rowCount).toBe(3);
  expect(book.worksheets[0].getRow(2).getCell(10).value).toBe(0);
  expect(book.worksheets[0].getRow(3).getCell(10).value).toBe(0);
});
