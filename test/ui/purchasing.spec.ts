import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import ExcelJS from "exceljs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Product, Store, Supplier } from "../../src/shared/contracts";

// Закупки в реальном окне: расчёт → черновик → утверждение → отправка → приёмка → закрытие,
// ручной заказ, экспорт, сверка с накладной и сравнение цен.
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-po-"));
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
const call = <T>(action: string, input: unknown) =>
  page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [
    action,
    input,
  ] as const);
const confirmDialog = () =>
  page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Подтверждение" })
    .click();
const order = () => page.getByRole("dialog", { name: /Заказ поставщику PO-/ });
async function mockDialogs(plan: { open?: string; save?: string }) {
  await app.evaluate(({ dialog }, { open, save }) => {
    dialog.showOpenDialog = async () =>
      open
        ? { canceled: false, filePaths: [open] }
        : { canceled: true, filePaths: [] };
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
/** Точка, поставщик «Альфа» (срок 3 дня), чай по 8,00 в прайсе, остаток 2 шт после продаж 38 шт. */
async function shop() {
  const store = await call<Store>("storeSave", {
    name: "Центр",
    address: "",
    contact: "",
    active: true,
  });
  const alpha = await call<Supplier>("supplierSave", {
    name: "Альфа",
    contact: "",
    leadDays: 3,
  });
  const beta = await call<Supplier>("supplierSave", {
    name: "Бета",
    contact: "",
  });
  const tea = await call<Product>("productSave", {
    sku: "T-1",
    name: "Чай",
    cost: 1000,
    price: 2000,
    supplier: alpha.id,
  });
  for (const [supplier, price, leadDays] of [
    [alpha.id, 800, 3],
    [beta.id, 700, 0],
  ] as const)
    await call("productSupplierSave", {
      product: tea.id,
      supplier,
      code: "",
      price,
      leadDays,
      primary: supplier === alpha.id,
    });
  const ago = (days: number) =>
    new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();
  await call("post", {
    id: crypto.randomUUID(),
    kind: "receipt",
    store: store.id,
    created: ago(25),
    lines: [{ product: tea.id, qty: 40000 }],
  });
  for (const [days, qty] of [
    [20, 20000],
    [10, 10000],
    [3, 8000],
  ])
    await call("post", {
      id: crypto.randomUUID(),
      kind: "sale",
      store: store.id,
      created: ago(days),
      lines: [{ product: tea.id, qty }],
    });
  return { store, alpha, beta, tea };
}

test("purchasing: calculate, create a draft, approve, send with confirmation, receive in part and close", async () => {
  const { store, tea } = await shop();
  await nav("Закупки");
  await page.getByRole("button", { name: "Рассчитать" }).click();
  const group = page.getByRole("region", { name: "Альфа" });
  await expect(
    group.getByRole("cell", { name: "T-1", exact: true }),
  ).toBeVisible();
  await expect(group.getByLabel("Заказать T-1")).toHaveValue("20");
  // сумма группы: 20 шт × 8,00
  await expect(group).toContainText("160,00");
  await group.getByRole("button", { name: "Создать черновик заказа" }).click();
  const created = page
    .getByRole("status")
    .filter({ hasText: "Создан черновик" });
  await expect(created).toBeVisible();
  await created.getByRole("button", { name: /PO-/ }).click();
  const dialog = order();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("черновик");
  await dialog.getByRole("button", { name: "Утвердить" }).click();
  await expect(dialog).toContainText("утверждён");
  // «отправлен» — только после подтверждения
  await dialog.getByRole("button", { name: "Отметить отправленным" }).click();
  await page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Отмена" })
    .click();
  await expect(dialog).toContainText("утверждён");
  await dialog.getByRole("button", { name: "Отметить отправленным" }).click();
  await confirmDialog();
  await expect(dialog).toContainText("отправлен");
  // частичная приёмка по цене накладной
  await dialog.getByRole("button", { name: "Принять товар" }).click();
  const receive = page.getByRole("dialog", { name: "Приёмка товара" });
  await receive.getByLabel("Накладная №", { exact: true }).fill("H-100");
  await receive.getByLabel("Принять сейчас T-1").fill("12");
  await receive.getByLabel("Цена по накладной T-1").fill("8,5");
  await receive.getByRole("button", { name: "Принять", exact: true }).click();
  await expect(receive).not.toBeVisible();
  await expect(dialog).toContainText("принят частично");
  await expect(dialog.getByRole("row", { name: /H-100/ })).toBeVisible();
  const balance = await page.evaluate(
    ([s, p]) =>
      window.storeflow
        .call<{
          balances: {
            store: string;
            product: string;
            qty: number;
            value: number;
          }[];
        }>("snapshot", {})
        .then((snap) =>
          snap.balances.find((b) => b.store === s && b.product === p),
        ),
    [store.id, tea.id],
  );
  // было 2 шт, пришло 12 шт по 8,50
  expect(balance?.qty).toBe(14000);
  await dialog.getByRole("button", { name: "Закрыть с недопоставкой" }).click();
  await confirmDialog();
  await expect(dialog).toContainText("закрыт с недопоставкой");
  await expect(
    dialog.getByRole("button", { name: "Принять товар" }),
  ).toHaveCount(0);
});

test("purchasing: manual order, export and reconciliation with an invoice file", async () => {
  const { alpha } = await shop();
  await nav("Закупки");
  await page.getByRole("tab", { name: "Заказы поставщикам" }).click();
  await page.getByRole("button", { name: "Новый заказ" }).click();
  const editor = page.getByRole("dialog", { name: "Заказ поставщику" });
  await editor.getByLabel("Поставщик", { exact: true }).selectOption(alpha.id);
  await editor.getByLabel("Найти товар", { exact: true }).fill("Чай");
  await editor.getByLabel("Товары", { exact: true }).selectOption({ index: 1 });
  await editor.getByRole("button", { name: "Добавить позицию" }).click();
  await editor.getByLabel("Количество T-1").fill("20");
  await editor.getByRole("button", { name: "Сохранить черновик" }).click();
  const dialog = order();
  await expect(dialog).toContainText("черновик");
  // цена взята из прайса поставщика
  await expect(dialog.getByRole("row", { name: /T-1/ })).toContainText("8,00");
  // экспорт в выбранный файл
  const exported = path.join(dir, "заказ.csv");
  await mockDialogs({ save: exported });
  await dialog.getByRole("button", { name: "Экспорт", exact: true }).click();
  await expect.poll(() => fs.existsSync(exported)).toBe(true);
  expect(fs.readFileSync(exported, "utf8")).toContain("T-1");
  // сверка: в накладной 18 шт вместо 20 и другая цена
  const invoice = path.join(dir, "накладная.xlsx");
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Накладная");
  sheet.addRow(["Артикул", "Количество", "Цена"]);
  sheet.addRow(["T-1", 18, 8.2]);
  sheet.addRow(["X-9", 1, 3]);
  await book.xlsx.writeFile(invoice);
  await mockDialogs({ open: invoice });
  await dialog.getByRole("button", { name: "Сверить с накладной" }).click();
  const reconcile = page.getByRole("dialog", { name: "Сверка с накладной" });
  await reconcile
    .getByRole("button", { name: "Выбрать файл накладной" })
    .click();
  await expect(reconcile.getByLabel("Столбец артикула")).toHaveValue("Артикул");
  await reconcile.getByRole("button", { name: "Сверить", exact: true }).click();
  const result = reconcile.getByRole("region", { name: "Результат" });
  const tea = result.getByRole("row", { name: /T-1/ });
  await expect(tea).toContainText("в накладной меньше");
  await expect(tea).toContainText("цена отличается");
  await expect(result.getByRole("row", { name: /X-9/ })).toContainText(
    "неизвестный артикул",
  );
  // отчёт о расхождениях
  const report = path.join(dir, "сверка.csv");
  await mockDialogs({ save: report });
  await reconcile.getByRole("button", { name: "Сохранить отчёт" }).click();
  await expect.poll(() => fs.existsSync(report)).toBe(true);
});

test("purchasing: price comparison and the English interface", async () => {
  await shop();
  await nav("Закупки");
  await page.getByRole("tab", { name: "Сравнение цен" }).click();
  const row = page.getByRole("row", { name: /T-1/ });
  await expect(row).toContainText("Бета");
  await expect(row).toContainText("Лучшая цена");
  await expect(row).toContainText("14,3%");
  await nav("Настройки");
  await page.getByLabel("Язык", { exact: true }).selectOption("en");
  await nav("Purchasing");
  await expect(
    page.getByRole("tab", { name: "Order calculation" }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Supplier orders" }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Price comparison" }).click();
  await expect(page.getByRole("row", { name: /T-1/ })).toContainText(
    "Best price",
  );
});

test("navigation stays reachable on a short screen", async () => {
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1100, 600);
  });
  await expect
    .poll(() => page.evaluate(() => window.innerHeight))
    .toBeLessThan(700);
  // меню прокручивается внутри боковой панели, нижние разделы остаются доступными
  expect(
    await page
      .locator("nav")
      .evaluate((el) => el.scrollHeight > el.clientHeight),
  ).toBe(true);
  await nav("Настройки");
  await expect(
    page.getByRole("heading", { name: "Настройки", exact: true }).first(),
  ).toBeVisible();
  await nav("Закупки");
  await expect(
    page.getByRole("heading", { name: "Закупки", exact: true }).first(),
  ).toBeVisible();
});
