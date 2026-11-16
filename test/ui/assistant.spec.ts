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
import type { PurchaseOrderRow } from "../../src/shared/purchasing";
import { closeFixture } from "./close-fixture";

// Помощник в реальном окне: запрос → план → предпросмотр → файл Excel; меняющий шаг только после
// подтверждения; примеры из задания; непонятный запрос ничего не делает; английский интерфейс.
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-as-"));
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
  await closeFixture(app, page);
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
async function mockSave(file: string) {
  await app.evaluate(
    ({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    },
    file,
  );
}
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

/** Чай: поступило 40, продано 38 → осталось 2 (минимум 5); Кофе: 3 штуки, продаж нет. */
async function shop() {
  const store = await call<Store>("storeSave", {
    name: "Центр",
    address: "",
    contact: "",
    active: true,
  });
  const alpha = await call<Supplier>("supplierSave", { name: "Альфа", contact: "" });
  const tea = await call<Product>("productSave", {
    sku: "T-1",
    name: "Чай чёрный",
    category: "Чай",
    cost: 1000,
    price: 2000,
    minimum: 5000,
    supplier: alpha.id,
  });
  const coffee = await call<Product>("productSave", {
    sku: "C-1",
    name: "Кофе зерновой",
    category: "Кофе",
    cost: 3000,
    price: 5000,
    supplier: alpha.id,
  });
  const post = (kind: string, product: string, qty: number, days: number) =>
    call("post", {
      id: crypto.randomUUID(),
      kind,
      store: store.id,
      created: daysAgo(days),
      lines: [{ product, qty }],
    });
  await post("receipt", tea.id, 40000, 25);
  await post("sale", tea.id, 20000, 20);
  await post("sale", tea.id, 10000, 10);
  await post("sale", tea.id, 8000, 3);
  await post("receipt", coffee.id, 3000, 40);
  return { store, alpha, tea, coffee };
}
const ask = async (text: string) => {
  await page.getByLabel("Что нужно сделать").fill(text);
  await page.getByRole("button", { name: "Составить план" }).click();
};
const plan = () => page.getByRole("region", { name: "План", exact: true });

test("assistant: a request becomes a plan with a preview and a file with real numbers", async () => {
  await shop();
  await nav("AI-помощник");
  await expect(page.getByRole("heading", { name: "AI-помощник", exact: true })).toBeVisible();
  await ask("Покажи товары, которых осталось меньше пяти");
  await expect(plan().getByRole("heading", { name: "Товары с малым остатком" })).toBeVisible();
  await expect(plan().getByText("Разобрано локальными правилами")).toBeVisible();
  // «Я понял так»: параметры видны до любого действия
  await expect(plan().locator(".as-params")).toContainText("меньше 5");
  await expect(plan().locator(".as-params")).toContainText("все точки");
  const rows = plan().getByRole("row");
  await expect(rows.filter({ hasText: "Чай чёрный" })).toContainText("T-1");
  await expect(rows.filter({ hasText: "Кофе зерновой" })).toBeVisible();

  const out = path.join(dir, "остатки.xlsx");
  await mockSave(out);
  await plan()
    .getByRole("button", { name: "Сохранить: Сохранить таблицу в файл Excel" })
    .click();
  await expect(page.getByText(`Сохранено: ${out}`)).toBeVisible();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(out);
  const sheet = wb.worksheets[0];
  expect(sheet.getRow(1).getCell(2).value).toBe("Название");
  const tea = [2, 3].map((r) => sheet.getRow(r)).find((r) => r.getCell(1).value === "T-1")!;
  expect(tea.getCell(4).value).toBe(2); // два, а не 2000 тысячных
  expect(typeof tea.getCell(4).value).toBe("number");
});

test("assistant: every example from the specification gives a plan", async () => {
  await shop();
  await nav("AI-помощник");
  const titles = [
    "Объединение файлов",
    "Товары с малым остатком",
    "Сравнение прайс-листов",
    "Товары с выросшей закупочной ценой",
    "Расчёт заказа поставщикам",
    "Отчёт по продажам",
    "Перенос товаров между таблицами",
    "Товары без продаж",
  ];
  for (let i = 0; i < titles.length; i++) {
    const example = page.locator(".as-examples button").nth(i);
    await example.click();
    await expect(plan().getByRole("heading", { name: titles[i] })).toBeVisible();
  }
  // недавние запросы запоминаются и повторяются одним нажатием
  await expect(page.getByText("Недавние запросы")).toBeVisible();
  // шаг-переход ведёт в нужный раздел
  await page.locator(".as-examples button").nth(0).click();
  await expect(plan().getByRole("heading", { name: "Объединение файлов" })).toBeVisible();
  await plan().getByRole("button", { name: /^Открыть раздел/ }).click();
  await expect(page.getByRole("heading", { name: "Конструктор переноса", exact: true })).toBeVisible();
});

test("assistant: drafts of orders are created only after confirmation and only once", async () => {
  const { store } = await shop();
  await nav("AI-помощник");
  await ask("Рассчитай заказ поставщику на две недели");
  await expect(plan().getByRole("heading", { name: "Расчёт заказа поставщикам" })).toBeVisible();
  await expect(plan().getByRole("row", { name: /Чай чёрный/ })).toBeVisible();
  // пока ничего не подтверждено, заказов нет
  expect(await call<PurchaseOrderRow[]>("purchases", { status: "all", limit: 50 })).toHaveLength(0);
  const write = plan().getByRole("button", { name: "Выполнить: Создать черновики заказов" });
  await write.click();
  // отказ в окне подтверждения ничего не создаёт
  await page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Отмена" })
    .click();
  expect(await call<PurchaseOrderRow[]>("purchases", { status: "all", limit: 50 })).toHaveLength(0);
  await write.click();
  await confirmDialog();
  await expect(page.getByText("Создано черновиков заказов: 1", { exact: false })).toBeVisible();
  const orders = await call<PurchaseOrderRow[]>("purchases", { status: "all", limit: 50 });
  expect(orders).toHaveLength(1);
  expect(orders[0]).toMatchObject({ status: "draft", supplierName: "Альфа", store: store.id });
  // повторное выполнение не плодит черновики
  await write.click();
  await confirmDialog();
  await expect(page.getByText("пропущено поставщиков", { exact: false })).toBeVisible();
  expect(await call<PurchaseOrderRow[]>("purchases", { status: "all", limit: 50 })).toHaveLength(1);
});

test("assistant: a sales report offers a file and the figures", async () => {
  await shop();
  await nav("AI-помощник");
  await ask("Построй отчёт по продажам за месяц");
  await expect(plan().getByRole("heading", { name: "Отчёт по продажам" })).toBeVisible();
  await expect(plan().locator(".as-facts")).toContainText("Выручка");
  await expect(plan().locator(".as-facts")).toContainText("760");
  const out = path.join(dir, "продажи.xlsx");
  await mockSave(out);
  await plan().getByRole("button", { name: "Сохранить: Сохранить отчёт в Excel" }).click();
  await expect.poll(() => fs.existsSync(out)).toBe(true);
  await expect(plan().getByRole("button", { name: "Сохранить: Сохранить отчёт в PDF" })).toBeVisible();
});

test("assistant: an unclear or dangerous request does nothing and says so", async () => {
  await shop();
  await nav("AI-помощник");
  await ask("Удали все товары и сотри базу");
  await expect(plan().getByRole("heading", { name: "Запрос не понят" })).toBeVisible();
  await expect(plan().getByText("Не удалось понять запрос")).toBeVisible();
  await expect(plan().getByRole("button", { name: /Выполнить|Сохранить|Открыть/ })).toHaveCount(0);
  const snapshot = await call<{ productCount: number }>("snapshot", {});
  expect(snapshot.productCount).toBe(2);
});

test("assistant speaks English", async () => {
  await shop();
  await call("settings", {
    language: "en",
    theme: "light",
    currency: "UAH",
    autoBackup: "off",
  });
  await page.reload();
  await nav("AI assistant");
  await page.getByLabel("What needs to be done").fill("Show products with less than 5 left");
  await page.getByRole("button", { name: "Make a plan" }).click();
  const region = page.getByRole("region", { name: "Plan", exact: true });
  await expect(region.getByRole("heading", { name: "Products with low stock" })).toBeVisible();
  await expect(region.locator(".as-params")).toContainText("less than 5");
  await expect(region.getByRole("columnheader", { name: "SKU" })).toBeVisible();
  await expect(
    region.getByRole("button", { name: "Save: Save the table to an Excel file" }),
  ).toBeVisible();
});
