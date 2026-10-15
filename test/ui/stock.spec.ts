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
import type { Product, Store, Supplier } from "../../src/shared/contracts";

// Резервы, история движений, расширенные карточки и поставщики товара в реальном окне.
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-stock-"));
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

test("batches: receipt form records unique serials and shows expiry and history", async () => {
  const { store, tea } = await shop();
  await nav("Склады и остатки");
  await page
    .getByRole("button", { name: "Складская операция", exact: true })
    .click();
  const form = page.getByRole("dialog", {
    name: "Складская операция",
    exact: true,
  });
  await form.getByLabel("Магазин", { exact: true }).selectOption(store.id);
  await form.getByLabel("Товары", { exact: true }).selectOption(tea.id);
  await form.getByLabel("Количество", { exact: true }).fill("2");
  await form
    .locator("summary")
    .filter({ hasText: "Партии и серийные номера" })
    .click();
  await form.getByLabel("Партия", { exact: true }).fill("UI-BATCH");
  await form
    .getByLabel("Серийные номера (через запятую)", { exact: true })
    .fill("UI-001,UI-002");
  await form.getByLabel("Годен до", { exact: true }).fill("2099-12-31");
  await form.getByRole("button", { name: "Провести", exact: true }).click();
  await confirmDialog();
  await expect(form).not.toBeVisible();
  const panel = page
    .locator("section")
    .filter({
      has: page.getByRole("heading", {
        name: "Партии и серийные номера",
        exact: true,
      }),
    });
  await expect(panel.getByText("UI-001", { exact: true })).toBeVisible();
  await expect(panel.getByText("UI-002", { exact: true })).toBeVisible();
  await panel
    .getByRole("row")
    .filter({ hasText: "UI-001" })
    .getByRole("button", { name: "Движения партии", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Движения партии", exact: true }),
  ).toContainText("UI-BATCH");
});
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
/** Магазин + чай с остатком 10 шт. */
async function shop() {
  const store = await call<Store>("storeSave", {
    name: "Центр",
    address: "",
    contact: "",
    active: true,
  });
  const tea = await call<Product>("productSave", {
    sku: "T-1",
    name: "Чай",
    cost: 1000,
    price: 2000,
    minimum: 2000,
  });
  await call("post", {
    id: crypto.randomUUID(),
    kind: "receipt",
    store: store.id,
    lines: [{ product: tea.id, qty: 10000 }],
  });
  return { store, tea };
}

test("reservations: reserve, see available stock, block a sale of reserved goods and release", async () => {
  const { store, tea } = await shop();
  await nav("Склады и остатки");
  const stock = page.locator("table").first();
  const row = stock.getByRole("row", { name: /Чай/ });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Зарезервировать" }).click();
  const form = page.getByRole("dialog", { name: "Новый резерв" });
  await form.getByLabel("Количество", { exact: true }).fill("4");
  await form.getByLabel("Покупатель", { exact: true }).fill("Иванов");
  await form.getByRole("button", { name: "Зарезервировать" }).click();
  await expect(form).not.toBeVisible();
  // остаток разложен: 10 всего, 4 в резерве, 6 доступно
  const cells = stock.getByRole("row", { name: /Чай/ }).getByRole("cell");
  await expect(cells.nth(3)).toContainText("10");
  await expect(cells.nth(4)).toHaveText("4");
  await expect(cells.nth(5)).toHaveText("6");
  const reservations = page.getByRole("region", { name: "Резервы" });
  await expect(
    reservations.getByRole("cell", { name: "Иванов" }),
  ).toBeVisible();
  // продать зарезервированное нельзя, свободное — можно
  const blocked = await page.evaluate(
    async ([s, p]) => {
      try {
        await window.storeflow.call("post", {
          id: crypto.randomUUID(),
          kind: "sale",
          store: s,
          lines: [{ product: p, qty: 7000 }],
        });
        return "";
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    },
    [store.id, tea.id],
  );
  expect(blocked).toContain("в резерве");
  // снять резерв
  await reservations.getByRole("button", { name: "Снять резерв" }).click();
  await confirmDialog();
  await expect(
    reservations.getByText("Действующих резервов нет"),
  ).toBeVisible();
  await expect(cells.nth(5)).toHaveText("10");
});

test("movement history shows the running balance for one product in one point", async () => {
  const { store, tea } = await shop();
  await call("post", {
    id: crypto.randomUUID(),
    kind: "sale",
    store: store.id,
    lines: [{ product: tea.id, qty: 3000 }],
  });
  await nav("Склады и остатки");
  const panel = page.getByRole("region", { name: "История движений товара" });
  await panel.getByLabel("Магазин", { exact: true }).selectOption(store.id);
  await panel.getByLabel("Найти товар", { exact: true }).fill("Чай");
  await panel.getByLabel("Товары", { exact: true }).selectOption(tea.id);
  await expect(
    panel.getByRole("columnheader", { name: "Остаток после" }),
  ).toBeVisible();
  const rows = panel.getByRole("row");
  // заголовок + продажа (остаток 7) + поступление (остаток 10)
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText("-3");
  await expect(rows.nth(1).getByRole("cell").last()).toHaveText("7");
  await expect(rows.nth(2).getByRole("cell").last()).toHaveText("10");
  await panel.getByLabel("Операция", { exact: true }).selectOption("receipt");
  await expect(panel.getByRole("row")).toHaveCount(2);
});

test("extended product card, suppliers of a product and price history", async () => {
  const supplier = await call<Supplier>("supplierSave", {
    name: "Альфа",
    contact: "",
  });
  await nav("Товары");
  await page.getByRole("button", { name: "Добавить товар" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Артикул", { exact: true }).fill("C-1");
  await dialog.getByLabel("Название", { exact: true }).fill("Кофе");
  await dialog.getByLabel("Закупочная цена", { exact: true }).fill("10");
  await dialog.getByLabel("Розничная цена", { exact: true }).fill("20");
  await dialog.getByText("Дополнительные поля").click();
  await dialog.getByLabel("Оптовая цена", { exact: true }).fill("15,5");
  await dialog.getByLabel("Производитель", { exact: true }).fill("ООО Кофе");
  await dialog.getByLabel("Место хранения", { exact: true }).fill("A-3");
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  // значения сохранились
  await page
    .getByRole("row", { name: /Кофе/ })
    .getByRole("button", { name: "Изменить" })
    .click();
  dialog = page.getByRole("dialog");
  await dialog.getByText("Дополнительные поля").click();
  await expect(dialog.getByLabel("Оптовая цена", { exact: true })).toHaveValue(
    "15.5",
  );
  await expect(dialog.getByLabel("Производитель", { exact: true })).toHaveValue(
    "ООО Кофе",
  );
  await expect(
    dialog.getByLabel("Место хранения", { exact: true }),
  ).toHaveValue("A-3");
  // поставщик товара
  await dialog
    .getByLabel("Поставщик", { exact: true })
    .last()
    .selectOption(supplier.id);
  await dialog.getByLabel("Код у поставщика", { exact: true }).fill("AL-1");
  await dialog.getByLabel("Цена у поставщика", { exact: true }).fill("9,5");
  await dialog.getByLabel("Основной", { exact: true }).check();
  await dialog
    .getByRole("button", { name: "Сохранить поставщика товара" })
    .click();
  const table = dialog.getByRole("row", { name: /Альфа/ });
  await expect(table).toContainText("AL-1");
  await expect(table).toContainText("Основной");
  // изменение цены попадает в историю
  await dialog.getByLabel("Розничная цена", { exact: true }).fill("25");
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page
    .getByRole("row", { name: /Кофе/ })
    .getByRole("button", { name: "Изменить" })
    .click();
  dialog = page.getByRole("dialog");
  await dialog.getByText("История цен").click();
  await expect(
    dialog.getByRole("row", { name: /розничная цена/ }),
  ).toContainText("25");
});

test("warehouses and the supplier card", async () => {
  await nav("Магазины");
  await page.getByRole("button", { name: "Добавить магазин" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Название", { exact: true }).fill("Главный склад");
  await dialog
    .getByLabel("Тип точки", { exact: true })
    .selectOption("warehouse");
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.locator(".entity").getByText("Склад", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Магазин", { exact: true }).locator("option", {
      hasText: "Главный склад · Склад",
    }),
  ).toHaveCount(1);
  await nav("Поставщики");
  await page.getByRole("button", { name: "Добавить поставщика" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Название", { exact: true }).fill("Бета");
  await dialog.getByLabel("Телефон", { exact: true }).fill("+380501112233");
  await dialog
    .getByLabel("Электронная почта", { exact: true })
    .fill("b@beta.ua");
  await dialog
    .getByLabel("Валюта расчётов", { exact: true })
    .selectOption("USD");
  await dialog.getByLabel("Срок поставки, дней", { exact: true }).fill("5");
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText("+380501112233 · b@beta.ua")).toBeVisible();
  // повторное сохранение не теряет карточку
  await page.getByRole("button", { name: "Изменить" }).click();
  dialog = page.getByRole("dialog");
  await expect(
    dialog.getByLabel("Валюта расчётов", { exact: true }),
  ).toHaveValue("USD");
  await expect(
    dialog.getByLabel("Срок поставки, дней", { exact: true }),
  ).toHaveValue("5");
});

test("stock labels are translated", async () => {
  await nav("Настройки");
  await page.getByLabel("Язык", { exact: true }).selectOption("en");
  await nav("Warehouses & stock");
  await expect(
    page.getByRole("columnheader", { name: "Reserved" }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Available" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Stock movement history" }),
  ).toBeVisible();
  await nav("Settings");
  await page.getByLabel("Language", { exact: true }).selectOption("uk");
  await page.locator("nav button").nth(2).click();
  await expect(
    page.getByRole("columnheader", { name: "У резерві" }),
  ).toBeVisible();
});
