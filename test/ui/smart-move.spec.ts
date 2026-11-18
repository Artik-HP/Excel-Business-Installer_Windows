import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Locator,
  type Page,
} from "@playwright/test";
import axe from "axe-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import type { Product, Snapshot, Store } from "../../src/shared/contracts";

// Умные перемещения 5.0 в настоящем окне: конструктор по шагам, фраза без нейросети, выполнение и отмена,
// вкладка для Excel-таблиц торгового сеанса, доступность шагов.
let app: ElectronApplication, page: Page, root: string;
const call = <T>(action: string, input: unknown = {}) =>
  page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [action, input] as const);
const nav = (name: string) => page.locator("nav").getByRole("button", { name, exact: true }).click();
const main = () => page.getByRole("main");
const confirmation = () => page.getByRole("dialog", { name: "Подтверждение", exact: true });
const next = () => main().getByRole("button", { name: "Далее", exact: true }).click();

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-smart-ui-"));
  const env: Record<string, string> = {
    ...Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined)),
    STOREFLOW_TEST_DATA: path.join(root, "data"),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
    env,
  });
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
});
test.afterEach(async () => {
  await app?.close();
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

const old = () => new Date(Date.now() - 200 * 86_400_000).toISOString();
/** Сеть из пяти магазинов: источники 1, 3, 4 без прихода за 30 дней (см. test/smart-move-ledger.test.ts). */
async function network() {
  const stores: Store[] = [];
  for (let n = 1; n <= 5; n++)
    stores.push(await call<Store>("storeSave", { name: "Магазин " + n, address: "", contact: "", active: true }));
  const products: Product[] = [];
  for (let n = 1; n <= 4; n++)
    products.push(await call<Product>("productSave", { sku: "SKU-" + n, name: "Товар " + n, category: "Чай", cost: 1000, price: 1500 }));
  const receipt = (s: number, p: number, qty: number, created?: string) =>
    call("post", { id: crypto.randomUUID(), kind: "receipt", store: stores[s - 1].id, lines: [{ product: products[p - 1].id, qty: qty * 1000 }], ...(created ? { created } : {}) });
  const sale = (s: number, p: number, qty: number) =>
    call("post", { id: crypto.randomUUID(), kind: "sale", store: stores[s - 1].id, lines: [{ product: products[p - 1].id, qty: qty * 1000 }] });
  await receipt(1, 1, 10, old());
  await receipt(3, 1, 6, old());
  await receipt(4, 1, 4, old());
  await receipt(2, 1, 20, old());
  await receipt(5, 1, 12, old());
  await sale(2, 1, 8);
  await sale(5, 1, 5);
  await receipt(1, 2, 8);
  await sale(1, 2, 1);
  await receipt(3, 3, 6, old());
  await sale(3, 3, 1);
  await receipt(4, 4, 4);
  await sale(4, 4, 1);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
  const transfers = async () => (await call<Snapshot>("snapshot", {})).documents.filter((d) => d.kind === "transfer");
  const qty = async (s: number, p: number) =>
    ((await call<Snapshot>("snapshot", {})).balances.find((b) => b.store === stores[s - 1].id && b.product === products[p - 1].id)?.qty ?? 0) / 1000;
  return { stores, products, transfers, qty };
}

async function scan(label: string) {
  if (!(await page.evaluate(() => "axe" in window))) await page.evaluate(axe.source);
  const result = await page.evaluate(
    (tags) => (window as unknown as { axe: typeof axe }).axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] }),
    ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
  );
  expect(result.violations.map((v) => `${label}: ${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
}

test("the six-step builder previews and runs the empty-receipt scenario and the history undoes it", async () => {
  test.setTimeout(120_000);
  const c = await network();
  await nav("Умные перемещения");
  await expect(main().getByRole("heading", { name: "Умные перемещения", exact: true, level: 2 })).toBeVisible();

  // шаг 1: источники — магазины 1, 3 и 4
  await main().getByRole("radio", { name: "Только выбранные", exact: true }).check();
  const stores = main().getByRole("group", { name: "Выберите магазины", exact: true });
  for (const n of [1, 3, 4]) await stores.getByRole("checkbox", { name: "Магазин " + n, exact: true }).check();
  await scan("step 1");
  await next();

  // шаг 2: условие «Приход пусто» визуальным конструктором
  await main().getByRole("button", { name: "+ Условие", exact: true }).click();
  const condition = main().locator(".rule-cond").first();
  await condition.getByLabel("Столбец", { exact: true }).selectOption("Приход");
  await condition.getByLabel("Режим", { exact: true }).selectOption("empty");
  await scan("step 2");
  await next();
  await scan("step 3");
  await next();
  await scan("step 4");
  await next();

  // шаг 5: предпросмотр с причиной для каждой строки, данные не меняются
  await expect(main().getByRole("columnheader", { name: "Почему", exact: true })).toBeVisible();
  await expect(main().getByRole("cell", { name: "SKU-1", exact: true }).first()).toBeVisible();
  await expect(main().getByText(/место 1 из 2/).first()).toBeVisible();
  expect(await c.transfers()).toHaveLength(0);
  await scan("step 5");
  await next();

  // шаг 6: подтверждение и выполнение
  await main().getByRole("button", { name: "Выполнить умное перемещение", exact: true }).click();
  await expect(confirmation()).toContainText("Будет создано документов: 6");
  await confirmation().getByRole("button", { name: "Подтверждение", exact: true }).click();
  await expect(main().getByText(/Готово\. Запуск/)).toBeVisible();
  expect(await c.transfers()).toHaveLength(6);
  expect(await c.qty(1, 1)).toBe(0);

  // история: запуск виден, отмена выполняется целиком
  const history = main().getByRole("region", { name: "История умных перемещений", exact: true });
  await expect(history.getByText("Выполнено", { exact: true })).toBeVisible();
  await history.getByRole("button", { name: "Отменить", exact: true }).click();
  await confirmation().getByRole("button", { name: "Подтверждение", exact: true }).click();
  await expect(history.getByText("Операция отменена", { exact: true })).toBeVisible();
  await expect(history.getByText("Отменено", { exact: true })).toBeVisible();
  expect(await c.qty(1, 1)).toBe(10);
  expect(await c.qty(5, 1)).toBe(7);
  const beforeRepeat = await c.transfers();
  await history.getByRole("button", { name: "Повторить параметры" }).click();
  await expect(main().getByRole("button", { name: "5. Предпросмотр" })).toHaveAttribute("aria-current", "step");
  await expect(main().getByRole("cell", { name: "SKU-1", exact: true }).first()).toBeVisible();
  expect(await c.transfers()).toEqual(beforeRepeat);
});

test("a phrase without the neural network fills the builder and opens the preview; unclear phrases are refused", async () => {
  const c = await network();
  await nav("Умные перемещения");
  const phrase = main().getByLabel("Описать словами (без нейросети)", { exact: true });
  await phrase.fill("Перемести товары из «Нет такого» в магазин 2");
  await main().getByRole("button", { name: "Разобрать фразу", exact: true }).click();
  await expect(main().getByText(/Нет такого/).first()).toBeVisible();
  await expect(main().getByRole("button", { name: "5. Предпросмотр" })).not.toHaveAttribute("aria-current", "step");

  await phrase.fill("Найди товары с пустой ячейкой Приход в магазинах 1, 3 и 4, распредели их по остальным магазинам, начиная с магазинов с минимальными продажами каждого товара.");
  await main().getByRole("button", { name: "Разобрать фразу", exact: true }).click();
  await expect(main().getByRole("button", { name: "5. Предпросмотр" })).toHaveAttribute("aria-current", "step");
  await expect(main().getByRole("cell", { name: "SKU-3", exact: true }).first()).toBeVisible();
  expect(await c.transfers()).toHaveLength(0);
  // правила в конструкторе соответствуют фразе
  await main().getByRole("button", { name: "2. Условия" }).click();
  await expect(main().locator(".rule-cond").first().getByLabel("Столбец", { exact: true })).toHaveValue("Приход");
});

test("scenarios are saved, loaded and removed", async () => {
  await network();
  await nav("Умные перемещения");
  await main().getByText("Сценарии", { exact: true }).click();
  await main().getByRole("button", { name: "4. Стратегия и ограничения" }).click();
  await main().getByLabel("Стратегия", { exact: true }).selectOption("highestSales");
  await main().getByLabel("Название", { exact: true }).fill("Лидеры продаж");
  await main().getByLabel("Название сценария", { exact: true }).fill("Лидеры");
  await main().getByRole("button", { name: "Сохранить как сценарий", exact: true }).click();
  await expect(main().getByText("Сценарий сохранён", { exact: true })).toBeVisible();
  await main().getByLabel("Стратегия", { exact: true }).selectOption("equal");
  await main().getByLabel("Сохранённый сценарий", { exact: true }).selectOption("Лидеры");
  await main().getByRole("button", { name: "Загрузить", exact: true }).click();
  await expect(main().getByLabel("Стратегия", { exact: true })).toHaveValue("highestSales");
  await main().getByRole("button", { name: "Удалить сценарий", exact: true }).click();
  await expect(main().getByLabel("Сохранённый сценарий", { exact: true })).toHaveValue("");
});

test("ready-made scenarios load into the builder and Alt+arrows move between steps", async () => {
  await network();
  await nav("Умные перемещения");
  await main().getByText("Сценарии", { exact: true }).click();
  await main().getByLabel("Готовый сценарий", { exact: true }).selectOption("noReceipt");
  await expect(main().getByText(/Источники: товары с пустым Приходом/)).toBeVisible();
  await main().getByRole("button", { name: "Применить заготовку", exact: true }).click();
  await main().getByRole("button", { name: "2. Условия" }).click();
  await expect(main().locator(".rule-cond").first().getByLabel("Столбец", { exact: true })).toHaveValue("Приход");
  await main().getByRole("button", { name: "1. Откуда" }).click();
  await main().getByRole("button", { name: "1. Откуда" }).focus();
  await page.keyboard.press("Alt+ArrowRight");
  await expect(main().getByRole("button", { name: "2. Условия" })).toHaveAttribute("aria-current", "step");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(main().getByRole("button", { name: "1. Откуда" })).toHaveAttribute("aria-current", "step");
});

test("replacing the draft from outside clears a preview that no longer matches it", async () => {
  const c = await network();
  await nav("Умные перемещения");
  await main()
    .getByLabel("Описать словами (без нейросети)", { exact: true })
    .fill("Найди товары с пустой ячейкой Приход в магазинах 1, 3 и 4, распредели их по остальным магазинам, начиная с магазинов с минимальными продажами каждого товара.");
  await main().getByRole("button", { name: "Разобрать фразу", exact: true }).click();
  await expect(main().getByRole("cell", { name: "SKU-3", exact: true }).first()).toBeVisible();
  await main().getByText("Сценарии", { exact: true }).click();
  await main().getByLabel("Готовый сценарий", { exact: true }).selectOption("balance");
  await main().getByRole("button", { name: "Применить заготовку", exact: true }).click();
  // прежний расчёт (и его кнопка выполнения) относился к другому заданию: показ сброшен, ничего не проведено
  await expect(main().getByText(/Нажмите «Рассчитать предпросмотр»/)).toBeVisible();
  await next();
  await expect(main().getByRole("button", { name: "Выполнить умное перемещение", exact: true })).toBeDisabled();
  expect(await c.transfers()).toHaveLength(0);
});

test("the stores page compares stores and the home page lists recent operations", async () => {
  const c = await network();
  await nav("Магазины");
  const compare = main().getByRole("region", { name: "Сравнение магазинов", exact: true });
  await expect(compare).toBeVisible();
  await expect(compare.getByRole("cell", { name: "Магазин 2", exact: true })).toBeVisible();
  await expect(compare.getByRole("cell", { name: "45", exact: true })).toBeVisible();
  await compare.getByLabel("Сортировка", { exact: true }).selectOption("revenue");
  await scan("stores compare");
  await nav("Главная");
  const recent = main().getByRole("region", { name: "Последние операции", exact: true });
  await expect(recent).toBeVisible();
  await recent.getByRole("button", { name: "Умные перемещения", exact: true }).click();
  await expect(main().getByRole("heading", { name: "Умные перемещения", exact: true, level: 2 })).toBeVisible();
  expect(await c.transfers()).toHaveLength(0);
});

test("the trade workspace gets the same builder over Excel tables and applies the plan to the working copy", async () => {
  test.setTimeout(120_000);
  const source = path.join(root, "stock.xlsx");
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([
    ["SKU", "Store", "Stock", "Sales", "Receipts"],
    ["007", "A", 12, 0, null],
    ["007", "B", 1, 9, 4],
    ["007", "C", 0, 3, null],
  ]);
  await book.xlsx.writeFile(source);
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, source);
  await nav("Excel");
  await page.getByRole("button", { name: "Торговые таблицы", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "Торговые таблицы", exact: true });
  await modal.getByRole("button", { name: "Открыть торговые файлы", exact: true }).click();
  await expect(modal.getByRole("tab", { name: "Структура и столбцы" })).toBeVisible();
  await modal.getByRole("tab", { name: "Умные перемещения" }).click();
  await expect(modal.getByLabel("Артикул", { exact: true })).toHaveValue("SKU");
  await expect(modal.getByLabel("Остаток", { exact: true })).toHaveValue("Stock");
  await expect(modal.getByText("Столбцы подобраны по названиям: проверьте сопоставление")).toBeVisible();

  await modal.getByRole("radio", { name: "Только выбранные", exact: true }).check();
  await modal.getByRole("group", { name: "Выберите магазины", exact: true }).getByRole("checkbox", { name: "A", exact: true }).check();
  // условие по пользовательскому столбцу «Receipts» — его нет среди готовых показателей
  await next2(modal);
  await modal.getByRole("button", { name: "+ Условие", exact: true }).click();
  await modal.locator(".rule-cond").first().getByLabel("Столбец", { exact: true }).selectOption("Receipts");
  await modal.locator(".rule-cond").first().getByLabel("Режим", { exact: true }).selectOption("empty");
  await next2(modal);
  await next2(modal);
  await next2(modal);
  await expect(modal.getByRole("cell", { name: "007", exact: true }).first()).toBeVisible();
  await next2(modal);
  await modal.getByRole("button", { name: "Применить к рабочей копии", exact: true }).click();
  await confirmation().getByRole("button", { name: "Подтверждение", exact: true }).click();
  await expect(modal.getByText(/План применён к рабочей копии/)).toBeVisible();
});

async function next2(modal: Locator) {
  await modal.getByRole("button", { name: "Далее", exact: true }).click();
}
