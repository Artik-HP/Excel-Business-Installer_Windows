import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Locator,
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

test("stocktaking reviews counts, preserves the draft on stale stock, and posts the reviewed difference", async () => {
  const { store, tea } = await shop();
  await call("reservationCreate", { store: store.id, product: tea.id, qty: 3000 });
  await nav("Склады и остатки");
  await page.getByRole("button", { name: "Складская операция", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Складская операция", exact: true });
  await form.getByLabel("Магазин", { exact: true }).selectOption(store.id);
  await form.getByLabel("Операция").selectOption("adjustment");
  const reason = form.getByLabel("Причина / комментарий");
  await expect(reason).toHaveAttribute("required", "");
  await expect(form.getByText("Укажите причину пересчёта. Она сохранится в документе.")).toBeVisible();
  await form.getByLabel("Товары", { exact: true }).selectOption(tea.id);
  const counted = form.getByLabel("Фактически насчитано");
  const review = form.getByRole("button", { name: "Сверить расхождения" });
  const post = form.getByRole("button", { name: "Провести инвентаризацию" });
  await expect(counted).toHaveValue("");
  await expect(async () => {
    await reason.fill("Пересчёт полки");
    await counted.fill("10");
    await expect(reason).toHaveValue("Пересчёт полки", { timeout: 800 });
    await expect(counted).toHaveValue("10", { timeout: 800 });
  }).toPass({ timeout: 8000 });
  await clickAfterScroll(review);
  await expect(post).toBeDisabled();
  await form.getByRole("button", { name: "Изменить подсчёт" }).click();
  await expect(counted).toHaveValue("10");
  await counted.fill("2");
  await clickAfterScroll(review);
  await expect(form.getByRole("heading", { name: "Сверить расхождения · Центр" })).toBeFocused();
  const row = form.getByRole("row", { name: /T-1.*Чай/ });
  await expect(row.getByRole("cell", { name: "-8 шт", exact: true })).toBeVisible();
  await expect(row).toContainText("Фактического остатка не хватит на резервы");

  await call("post", { id: crypto.randomUUID(), kind: "receipt", store: store.id, lines: [{ product: tea.id, qty: 1000 }] });
  await post.click();
  await confirmDialog();
  await expect(form.getByRole("alert")).toContainText("Остатки или резервы изменились");
  await expect(counted).toHaveValue("2");
  await clickAfterScroll(review);
  await expect(row.getByRole("cell", { name: "-9 шт", exact: true })).toBeVisible();
  await post.click();
  await confirmDialog();
  await expect(form).not.toBeVisible();

  const moves = await call<{ rows: { qty: number; value: number }[] }>("stockMovements", {
    store: store.id, product: tea.id, kind: "adjustment",
  });
  expect(moves.rows).toHaveLength(1);
  expect(moves.rows[0]).toMatchObject({ qty: -9000, value: -9000 });
});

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
  await clickAfterScroll(form.getByRole("button", { name: "Провести", exact: true }));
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
test("a store with goods on the way cannot be switched off; after receipt it can", async () => {
  const { store, tea } = await shop();
  const target = await call<Store>("storeSave", {
    name: "Филиал",
    address: "",
    contact: "",
    active: true,
  });
  const transfer = await call<{ id: string }>("post", {
    id: crypto.randomUUID(),
    kind: "transfer",
    store: store.id,
    target: target.id,
    lines: [{ product: tea.id, qty: 3000 }],
  });
  const card = () =>
    page.locator("article.entity").filter({
      has: page.getByRole("heading", { name: "Филиал", exact: true }),
    });
  const switchOff = async () => {
    await nav("Магазины");
    await card().getByRole("button", { name: "Изменить" }).click();
    const form = page.getByRole("dialog", { name: "Изменить", exact: true });
    await form.getByLabel("Активен", { exact: true }).uncheck();
    await form.getByRole("button", { name: "Сохранить", exact: true }).click();
    return form;
  };
  const form = await switchOff();
  await expect(form.getByRole("alert")).toContainText("Нельзя отключить «Филиал»");
  await expect(form.getByRole("alert")).toContainText("подтвердите получение");
  await page.keyboard.press("Escape");
  await expect(form).not.toBeVisible();
  // груз по-прежнему на пути и принимается
  const state = await call<{ stores: Store[] }>("snapshot", {});
  expect(state.stores.find((s) => s.name === "Филиал")?.active).toBeTruthy();
  await call("receiveTransfer", { id: transfer.id });
  const again = await switchOff();
  await expect(again).not.toBeVisible();
  await expect(card().getByText("Архивирован", { exact: true })).toBeVisible();
});
const call = <T>(action: string, input: unknown) =>
  page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [
    action,
    input,
  ] as const);
/**
 * Нажатие кнопки в окне, которое после раскрытия «Партии и серийные номера» выше экрана: сначала прокрутка к кнопке и два кадра покоя,
 * потом нажатие. Если нажатие совпадает с прокруткой, которую Playwright делает сам, события мыши иногда не доходят до страницы
 * (проход 2, 19.10.2026: около 3 % запусков, страница не получала ни mousedown, ни click; 400 запусков с предварительной
 * прокруткой — без сбоев; разбор — audit-evidence/20261019-pass2-remediation/PROGRESS.md).
 */
async function clickAfterScroll(button: Locator) {
  // The form may replace a node after the last field change. Retry only the
  // read-only scrolling/readiness phase; never repeat the posting click.
  await expect(async () => {
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport();
  }).toPass({ timeout: 5000, intervals: [100, 250, 500] });
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  await button.click();
}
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

test("the search box narrows the stock table", async () => {
  const { store } = await shop();
  const coffee = await call<Product>("productSave", {
    sku: "K-1",
    name: "Кофе",
    cost: 1000,
    price: 2000,
  });
  await call("post", {
    id: crypto.randomUUID(),
    kind: "receipt",
    store: store.id,
    lines: [{ product: coffee.id, qty: 5000 }],
  });
  await nav("Склады и остатки");
  const stock = page.locator("table").first();
  await expect(stock.getByRole("row", { name: /Чай/ })).toBeVisible();
  await expect(stock.getByRole("row", { name: /Кофе/ })).toBeVisible();
  const search = page.getByLabel("Поиск по названию, SKU, штрихкоду", {
    exact: true,
  });
  await search.fill("кофе");
  await expect(stock.getByRole("row", { name: /Кофе/ })).toBeVisible();
  await expect(stock.getByRole("row", { name: /Чай/ })).toHaveCount(0);
  await search.fill("T-1");
  await expect(stock.getByRole("row", { name: /Чай/ })).toBeVisible();
  await expect(stock.getByRole("row", { name: /Кофе/ })).toHaveCount(0);
  await search.fill("");
  await expect(stock.getByRole("row", { name: /Кофе/ })).toBeVisible();
});

test("the stock table says so when it shows only the first rows", async () => {
  const { store } = await shop();
  await page.evaluate(async (s) => {
    const ids: string[] = [];
    for (let i = 0; i < 1000; i++) {
      const p = (await window.storeflow.call("productSave", {
        sku: "BULK-" + i,
        name: "Товар " + String(i).padStart(4, "0"),
        cost: 100,
        price: 200,
      })) as { id: string };
      ids.push(p.id);
    }
    for (let from = 0; from < ids.length; from += 400)
      await window.storeflow.call("post", {
        id: crypto.randomUUID(),
        kind: "receipt",
        store: s,
        lines: ids.slice(from, from + 400).map((product) => ({ product, qty: 1000 })),
      });
  }, store.id);
  await nav("Склады и остатки");
  const note = page.getByRole("status").filter({ hasText: "Показаны первые 1000 строк" });
  await expect(note).toBeVisible();
  // поиск сужает выборку, и предупреждение исчезает: последняя строка находится по названию
  await page
    .getByLabel("Поиск по названию, SKU, штрихкоду", { exact: true })
    .fill("Товар 0999");
  await expect(
    page.locator("table").first().getByRole("row", { name: /Товар 0999/ }),
  ).toBeVisible();
  await expect(note).toHaveCount(0);
});

test("a transfer in transit stays receivable after hundreds of newer documents", async () => {
  const { store, tea } = await shop();
  const target = await call<Store>("storeSave", {
    name: "Филиал",
    address: "",
    contact: "",
    active: true,
  });
  await call("post", {
    id: crypto.randomUUID(),
    kind: "transfer",
    store: store.id,
    target: target.id,
    lines: [{ product: tea.id, qty: 2000 }],
    created: "2026-01-02T09:00:00.000Z",
  });
  // 205 более новых документов: раньше перемещение выпадало из последних 200 и его нельзя было получить
  await page.evaluate(
    async ([s, p]) => {
      for (let i = 0; i < 205; i++)
        await window.storeflow.call("post", {
          id: crypto.randomUUID(),
          kind: "receipt",
          store: s,
          lines: [{ product: p, qty: 1000 }],
          created: new Date(Date.UTC(2026, 5, 1, 8, 0, 0) + i * 1000).toISOString(),
        });
    },
    [store.id, tea.id],
  );
  await nav("Склады и остатки");
  const transfers = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Перемещения", exact: true }),
  });
  await expect(transfers.getByRole("cell", { name: "Филиал" })).toBeVisible();
  await transfers.getByRole("button", { name: "Подтвердить получение" }).click();
  await confirmDialog();
  await expect(
    transfers.getByRole("button", { name: "Подтвердить получение" }),
  ).toHaveCount(0);
  // полученное давнее перемещение выходит из списка вместе с остальными старыми документами
  await expect(transfers.getByRole("cell", { name: "Филиал" })).toHaveCount(0);
  const state = await call<{ balances: { storeName: string; qty: number }[] }>("snapshot", {});
  expect(state.balances.find((b) => b.storeName === "Филиал")?.qty).toBe(2000);
});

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
