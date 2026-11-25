import { expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import ExcelJS from "exceljs";
import path from "node:path";
import { test } from "./profile-fixture";

let app: ElectronApplication;
let page: Page;
const call = <T>(action: string, input: unknown = {}) =>
  page.evaluate(([a, payload]) => window.storeflow.call<T>(a as never, payload), [action, input] as const);

test.beforeEach(async ({ profile }) => {
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
  delete env.ELECTRON_RUN_AS_NODE;
  env.STOREFLOW_TEST_DATA = profile;
  const executablePath = process.env.STOREFLOW_PACKAGED_EXE;
  app = await _electron.launch({ executablePath, args: executablePath ? ["--verify"] : ["."], env });
  page = await app.firstWindow();
});
test.afterEach(async () => { await app?.close(); });

async function prepare(profile: string) {
  const store = await call<{ id: string }>("storeSave", { name: "Центр", address: "", contact: "", active: true });
  const product = await call<{ id: string }>("productSave", { sku: "00123", name: "Чай", cost: 200 });
  const receipt = (qty: number) => call("post", { id: crypto.randomUUID(), kind: "receipt", store: store.id,
    lines: [{ product: product.id, qty }] });
  await receipt(10000);
  await call("reservationCreate", { store: store.id, product: product.id, qty: 3000 });
  const file = path.join(profile, "inventory.xlsx");
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Сверка");
  sheet.addRow(["Артикул", "Товар", "По учёту", "Фактически насчитано"]);
  sheet.addRow(["00123", "Чай", 10, 2]);
  await book.xlsx.writeFile(file);
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, file);
  await page.locator("nav").getByRole("button", { name: "Excel", exact: true }).click();
  await page.getByLabel("Магазин", { exact: true }).selectOption(store.id);
  await page.getByRole("button", { name: "Открыть таблицу", exact: true }).click();
  await page.getByLabel("Операция", { exact: true }).selectOption("stock");
  await expect(page.getByLabel("Количество", { exact: true })).toHaveValue("Фактически насчитано");
  const verify = page.getByRole("button", { name: "Проверить без записи", exact: true });
  await verify.click();
  const apply = page.getByRole("button", { name: "Провести инвентаризацию из файла", exact: true });
  const balance = async () => (await call<{ qty: number }[]>("availability", { store: store.id, product: product.id }))[0].qty;
  async function confirm() {
    await apply.click();
    const dialog = page.getByRole("dialog", { name: "Подтверждение" });
    await expect(dialog).toContainText("точки «Центр»");
    await dialog.getByRole("button", { name: "Подтверждение", exact: true }).click();
  }
  return { verify, apply, receipt, balance, confirm };
}

test("Excel stocktake shows differences and reservations before a separate confirmation", async ({ profile }, info) => {
  const { apply, balance, confirm } = await prepare(profile);
  await expect(page.getByRole("heading", { name: "Сверка остатков из файла · Центр", exact: true })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "Фактического остатка не хватит на резервы" });
  await expect(row).toContainText("00123 · Чай");
  await expect(row).toContainText("-8");
  await expect(page.getByText("Позиций с расхождениями: 1 / 1", { exact: false })).toBeVisible();
  expect(await balance()).toBe(10000);
  await apply.focus();
  await page.keyboard.press("F1");
  await expect(page.locator(".help-tooltip")).toContainText("программа отклонит всю операцию");
  await page.keyboard.press("Escape");
  await page.screenshot({ path: info.outputPath("excel-stocktake-review.png") });
  await confirm();
  await expect(page.getByText("Импортировано: 1", { exact: true })).toBeVisible();
  expect(await balance()).toBe(2000);
});

test("Excel stocktake requires another review after an intervening receipt", async ({ profile }) => {
  const { verify, apply, receipt, balance, confirm } = await prepare(profile);
  await expect(apply).toBeEnabled();
  await receipt(1000);
  await confirm();
  await expect(page.getByText(/Данные инвентаризации изменились/)).toBeVisible();
  await expect(apply).toHaveCount(0);
  expect(await balance()).toBe(11000);
  await verify.click();
  await expect(page.getByRole("row").filter({ hasText: "Фактического остатка не хватит на резервы" })).toContainText("-9");
  await confirm();
  expect(await balance()).toBe(2000);
});

test("warehouse count sheet can be saved before counting and imported into its own location", async ({ profile }, info) => {
  const store = await call<{ id: string }>("storeSave", { name: "Центр", address: "", contact: "", active: true });
  const other = await call<{ id: string }>("storeSave", { name: "Север", address: "", contact: "", active: true });
  const product = await call<{ id: string }>("productSave", { sku: "00123", name: "Чай", cost: 200 });
  await call("post", { id: crypto.randomUUID(), kind: "receipt", store: store.id, lines: [{ product: product.id, qty: 10000 }] });
  const balance = async () => (await call<{ qty: number }[]>("availability", { store: store.id, product: product.id }))[0].qty;
  await page.locator("nav").getByRole("button", { name: "Склады и остатки", exact: true }).click();
  await page.getByRole("button", { name: "Складская операция", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Складская операция" });
  await form.getByLabel("Операция", { exact: true }).selectOption("adjustment");
  const save = form.getByRole("button", { name: "Сохранить лист подсчёта в XLSX" });
  await expect(save).toBeDisabled();
  await form.getByLabel("Магазин", { exact: true }).selectOption(store.id);
  await form.getByLabel("Товары", { exact: true }).selectOption(product.id);
  await expect(form.getByLabel("Фактически насчитано", { exact: true })).toHaveValue("");
  const file = path.join(profile, "count.xlsx");
  await app.evaluate(({ dialog }, xlsx) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: xlsx });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [xlsx] });
  }, file);
  await save.click();
  await expect(form.getByRole("status")).toContainText("Лист подсчёта сохранён");
  expect(await balance()).toBe(10000);
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  expect(book.worksheets[0].getCell("B2").value).toBe("00123");
  expect(book.worksheets[0].getCell("E2").value).toBeNull();
  book.worksheets[0].getCell("E2").value = 0;
  await book.xlsx.writeFile(file);
  await page.keyboard.press("Escape");
  await expect(form).not.toBeVisible();
  await page.locator("nav").getByRole("button", { name: "Excel", exact: true }).click();
  await page.getByLabel("Магазин", { exact: true }).selectOption(other.id);
  await page.getByRole("button", { name: "Открыть таблицу", exact: true }).click();
  await expect(page.getByLabel("Операция", { exact: true })).toHaveValue("stock");
  await expect(page.getByLabel("Количество", { exact: true })).toHaveValue("Фактически насчитано");
  const verify = page.getByRole("button", { name: "Проверить без записи", exact: true });
  await verify.click();
  await expect(page.getByText(/Лист подсчёта относится к другой точке/).first()).toBeVisible();
  expect(await balance()).toBe(10000);
  await page.getByLabel("Магазин", { exact: true }).selectOption(store.id);
  await page.getByRole("button", { name: "Открыть таблицу", exact: true }).click();
  await verify.click();
  await expect(page.getByRole("heading", { name: "Сверка остатков из файла · Центр" })).toBeVisible();
  expect(await balance()).toBe(10000);
  await page.screenshot({ path: info.outputPath("count-sheet-review.png") });
  await page.getByRole("button", { name: "Провести инвентаризацию из файла", exact: true }).click();
  await page.getByRole("dialog", { name: "Подтверждение" }).getByRole("button", { name: "Подтверждение", exact: true }).click();
  await expect(page.getByText("Импортировано: 1", { exact: true })).toBeVisible();
  expect(await balance()).toBe(0);
});
