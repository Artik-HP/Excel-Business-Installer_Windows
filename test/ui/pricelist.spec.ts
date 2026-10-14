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
import type { Product, Supplier } from "../../src/shared/contracts";
import type { ProductSupplierRow } from "../../src/shared/stock";

// Прайс-листы в реальном окне: импорт CSV, подтверждение похожего товара, применение, откат,
// курсы валют и наценки.
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-pl-"));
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
async function mockOpen(file: string) {
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
    dialog.showSaveDialog = async () => ({ canceled: true, filePath: "" });
    dialog.showMessageBox = async () => ({
      response: 1,
      checkboxChecked: false,
    });
  }, file);
}
async function shop() {
  const alpha = await call<Supplier>("supplierSave", {
    name: "Альфа",
    contact: "",
  });
  const tea = await call<Product>("productSave", {
    sku: "T-1",
    name: "Чай чёрный крупнолистовой 100 г",
    cost: 1000,
    price: 2000,
    supplier: alpha.id,
  });
  const coffee = await call<Product>("productSave", {
    sku: "C-1",
    name: "Кофе зерновой 1 кг",
    barcode: "4820000000026",
    cost: 5000,
    price: 8000,
    supplier: alpha.id,
  });
  for (const [product, code, price] of [
    [tea.id, "A-TEA", 1000],
    [coffee.id, "A-COF", 5000],
  ] as const)
    await call("productSupplierSave", {
      product,
      supplier: alpha.id,
      code,
      price,
      primary: true,
    });
  return { alpha, tea, coffee };
}
const supplierPrice = (product: string) =>
  call<ProductSupplierRow[]>("productSuppliers", { product }).then(
    (rows) => rows[0]?.price,
  );

test("price list: analyze a CSV, confirm a similar product, apply and roll back", async () => {
  const { tea, coffee } = await shop();
  const csv = path.join(dir, "прайс.csv");
  fs.writeFileSync(
    csv,
    [
      "Код;Штрихкод;Название;Цена",
      "A-TEA;;Чай чёрный;11,00",
      ";4820000000026;Кофе (другое название);52",
      ";;Чай черный крупнолистовой 100г;12",
      "X-9;;Новинка;7",
    ].join("\n"),
    "utf8",
  );
  await mockOpen(csv);
  await nav("Прайс-листы");
  await page.getByRole("button", { name: "Выбрать файл прайса" }).click();
  // столбцы определены по заголовкам
  await expect(page.getByLabel("Столбец цены")).toHaveValue("Цена");
  await expect(page.getByLabel("Столбец кода поставщика")).toHaveValue("Код");
  await expect(page.getByLabel("Столбец штрихкода")).toHaveValue("Штрихкод");
  await page.getByRole("button", { name: "Проанализировать" }).click();
  const result = page.getByRole("region", { name: "Результат анализа" });
  await expect(result).toBeVisible();
  const chip = (name: string) => result.locator(".chip", { hasText: name });
  await expect(chip("Изменений цен")).toContainText("2");
  await expect(chip("Будет применено")).toContainText("2");
  // найденные по коду и штрихкоду строки отмечены к применению
  await expect(result.getByLabel("Применить 2")).toBeChecked();
  await expect(result.getByLabel("Применить 3")).toBeChecked();
  await expect(result.getByRole("row", { name: /A-TEA/ })).toContainText("+10");
  // похожая строка сама не применяется: её нужно подтвердить
  const reviewTab = result.getByRole("tab", { name: /^Нужна проверка/ });
  await reviewTab.click();
  let fuzzy = result.getByRole("row", { name: /крупнолистовой 100г/ });
  if ((await fuzzy.count()) === 0) {
    await result.getByRole("tab", { name: /^Новые/ }).click();
    fuzzy = result.getByRole("row", { name: /крупнолистовой 100г/ });
  }
  await expect(fuzzy).toBeVisible();
  await fuzzy.getByLabel(/^Выбрать товар/).selectOption(tea.id);
  await result.getByRole("tab", { name: /^Изменения цен/ }).click();
  const picked = result.getByRole("row", { name: /крупнолистовой 100г/ });
  await expect(picked.getByLabel(/^Применить/)).toBeChecked();
  await expect(chip("Будет применено")).toContainText("3");
  // применить
  await result.getByRole("button", { name: /^Применить выбранное/ }).click();
  await confirmDialog();
  await expect(page.getByText("Прайс применён")).toBeVisible();
  // чай получил цену последней строки (12), кофе — 52
  expect(await supplierPrice(tea.id)).toBe(1200);
  expect(await supplierPrice(coffee.id)).toBe(5200);
  // журнал и откат
  await page.getByRole("tab", { name: "История импорта" }).click();
  const run = page.getByRole("row", { name: /прайс\.csv/ });
  await expect(run).toContainText("применён");
  await run.getByRole("button", { name: "Откатить" }).click();
  await confirmDialog();
  await expect(page.getByText(/Импорт откатан/)).toBeVisible();
  await expect(page.getByRole("row", { name: /прайс\.csv/ })).toContainText(
    "откатан",
  );
  expect(await supplierPrice(tea.id)).toBe(1000);
  expect(await supplierPrice(coffee.id)).toBe(5000);
});

test("price list: exchange rates and markup rules", async () => {
  await shop();
  await nav("Прайс-листы");
  await page.getByRole("tab", { name: "Курсы валют" }).click();
  await page.getByLabel("Курс", { exact: true }).fill("41,5");
  await page.getByRole("button", { name: "Сохранить курс" }).click();
  const rate = page.getByRole("row", { name: /USD/ });
  await expect(rate).toContainText("41,5");
  // курс базовой валюты не задаётся: её нет в списке
  await expect(
    page
      .getByLabel("Валюта", { exact: true })
      .locator("option", { hasText: "UAH" }),
  ).toHaveCount(0);
  await page.getByRole("tab", { name: "Наценки" }).click();
  await page.getByLabel("Наценка, %", { exact: true }).fill("25");
  await page.getByLabel("Округление", { exact: true }).selectOption("end99");
  await expect(
    page.getByText("Пример: закупка 100,00 → розница"),
  ).toContainText("124,99");
  await page.getByRole("button", { name: "Сохранить правило" }).click();
  const rule = page.getByRole("row", { name: /Все товары/ });
  await expect(rule).toContainText("25%");
  await expect(rule).toContainText(",99");
  await rule.getByRole("button", { name: "Убрать" }).click();
  await expect(page.getByText("Правил наценки пока нет")).toBeVisible();
});

test("price list: English interface", async () => {
  await shop();
  await nav("Настройки");
  await page.getByLabel("Язык", { exact: true }).selectOption("en");
  await nav("Price lists");
  await expect(
    page.getByRole("tab", { name: "Import price list" }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Exchange rates" })).toBeVisible();
  await page.getByRole("tab", { name: "Markups" }).click();
  await expect(page.getByLabel("Markup, %")).toBeVisible();
  await expect(
    page
      .getByLabel("Rounding", { exact: true })
      .locator("option", { hasText: "ending in .99" }),
  ).toHaveCount(1);
});
