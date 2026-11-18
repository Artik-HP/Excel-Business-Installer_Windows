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
import type { Product, Store } from "../../src/shared/contracts";
import { closeFixture } from "./close-fixture";

// Аналитика в реальном окне: сравнение с прошлым периодом, ABC/XYZ, склад и оборачиваемость,
// финансы, конструктор отчётов (построение, диаграмма, экспорт, сохранённые представления).
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-an-"));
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
async function mockSave(file: string) {
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    dialog.showMessageBox = async () => ({
      response: 1,
      checkboxChecked: false,
    });
  }, file);
}
const ago = (days: number) =>
  new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();
/**
 * Магазин с известными цифрами. Продажи: 45 дн. назад — чай 5 шт (100,00); за последние 30 дней —
 * чай 20 шт (400,00), кофе 5 шт (400,00), сахар 4 шт (20,00). За всё время: чай 500, кофе 400,
 * сахар 20 (всего 920,00), валовая прибыль 408,00. «Неликвид» ни разу не продавался.
 */
async function shop() {
  const store = await call<Store>("storeSave", {
    name: "Центр",
    address: "",
    contact: "",
    active: true,
  });
  const make = (
    sku: string,
    name: string,
    cost: number,
    price: number,
    category: string,
  ) => call<Product>("productSave", { sku, name, cost, price, category });
  const tea = await make("T-1", "Чай", 1000, 2000, "Чай");
  const coffee = await make("C-1", "Кофе", 5000, 8000, "Кофе");
  const sugar = await make("S-1", "Сахар", 300, 500, "Бакалея");
  const dead = await make("N-1", "Неликвид", 600, 1000, "Бакалея");
  await call("post", {
    id: crypto.randomUUID(),
    kind: "receipt",
    store: store.id,
    created: ago(100),
    lines: [
      { product: tea.id, qty: 100000 },
      { product: coffee.id, qty: 50000 },
      { product: sugar.id, qty: 100000 },
      { product: dead.id, qty: 10000 },
    ],
  });
  const sale = (days: number, lines: [Product, number][]) =>
    call("post", {
      id: crypto.randomUUID(),
      kind: "sale",
      store: store.id,
      created: ago(days),
      lines: lines.map(([p, qty]) => ({ product: p.id, qty })),
    });
  await sale(45, [[tea, 5000]]);
  await sale(20, [[sugar, 4000]]);
  await sale(12, [[tea, 10000]]);
  await sale(5, [
    [tea, 10000],
    [coffee, 5000],
  ]);
  return { store, tea, coffee, sugar, dead };
}
const tab = (name: string) => page.getByRole("tab", { name, exact: true });

test("analytics: KPI deltas against the previous period, category ring and heatmap", async () => {
  await shop();
  await nav("Аналитика");
  await page
    .locator(".period")
    .getByRole("button", { name: "30 дней", exact: true })
    .click();
  // выручка текущих 30 дней 820,00 против 100,00 в предыдущие 30 → +720 %
  const revenue = page.locator(".kpi-0");
  await expect(revenue).toContainText("820,00");
  await expect(revenue).toContainText("+720%");
  await expect(revenue).toContainText("к предыдущему периоду");
  await expect(revenue.locator(".delta.up")).toBeVisible();
  // кольцо категорий и тепловая карта
  await expect(
    page.getByRole("img", { name: "Доля категорий в выручке" }),
  ).toBeVisible();
  await expect(page.locator(".legend")).toContainText("Кофе");
  await expect(page.getByRole("img", { name: "Когда покупают" })).toBeVisible();
  // «За всё время» — предыдущего периода нет, стрелок нет
  await page
    .locator(".period")
    .getByRole("button", { name: "За всё время", exact: true })
    .click();
  await expect(page.locator(".kpi-0")).toContainText("920,00");
  await expect(page.locator(".kpi .delta")).toHaveCount(0);
  // главная получает те же сравнения
  await nav("Главная");
  await page
    .locator(".period")
    .getByRole("button", { name: "30 дней", exact: true })
    .click();
  await expect(page.locator(".kpi-0 .delta.up")).toContainText("+720%");
});

test("analytics: ABC / XYZ builds a Pareto chart, a matrix and a classified list", async () => {
  await shop();
  await nav("Аналитика");
  await tab("ABC / XYZ").click();
  await expect(
    page.getByRole("img", { name: "Диаграмма Парето" }),
  ).toBeVisible();
  const matrix = page.getByRole("region", { name: "Матрица ABC × XYZ" });
  await expect(matrix).toBeVisible();
  // чай и кофе дают 98 % выручки (A), сахар — «хвост» (C)
  const list = page.locator("section.no-padding").last();
  await expect(list.getByRole("row", { name: /T-1/ })).toContainText("A");
  await expect(list.getByRole("row", { name: /C-1/ })).toContainText("A");
  await expect(list.getByRole("row", { name: /S-1/ })).toContainText("C");
  await expect(list.getByRole("row", { name: /S-1/ })).toContainText("2,2%");
  // порог A = 50 %: только чай остаётся в группе A, кофе уходит в B
  await page.getByLabel("Группа A — до, %", { exact: true }).fill("50");
  await expect(list.getByRole("row", { name: /C-1/ })).toContainText("B");
  await expect(list.getByRole("row", { name: /T-1/ })).toContainText("A");
  // по количеству первым остаётся чай: 25 шт против 5 и 4
  await page.getByLabel("Показатель", { exact: true }).selectOption("qty");
  await expect(list.getByRole("row").nth(1)).toContainText("T-1");
});

test("analytics: stock tab shows turnover, dead stock and low-margin products", async () => {
  await shop();
  await nav("Аналитика");
  await tab("Склад и оборачиваемость").click();
  await expect(
    page.getByRole("heading", { name: "Оборачиваемость запасов" }),
  ).toBeVisible();
  const dead = page.locator("section.panel", {
    has: page.getByRole("heading", { name: "Неликвид и товар без движения" }),
  });
  await expect(dead.getByRole("row", { name: /N-1/ })).toContainText(
    "не продавался",
  );
  await expect(dead.getByRole("row", { name: /T-1/ })).toHaveCount(0);
  await expect(
    page.getByRole("img", { name: "Неликвид и товар без движения" }),
  ).toBeVisible();
  // порог маржи 45 %: кофе (37,5 %) и сахар (40 %) попадают, чай (50 %) — нет
  const low = page.locator("section.panel", {
    has: page.getByRole("heading", { name: "Низкая маржа", exact: true }),
  });
  await page.getByLabel("Порог маржи, %", { exact: true }).fill("45");
  await expect(low.getByRole("row", { name: /C-1/ })).toContainText("37,5%");
  await expect(low.getByRole("row", { name: /S-1/ })).toContainText("40%");
  await expect(low.getByRole("row", { name: /T-1/ })).toHaveCount(0);
});

test("analytics: the finance tab shows stock value and profit by category", async () => {
  await shop();
  await nav("Аналитика");
  await tab("Финансы").click();
  await expect(
    page.getByRole("img", { name: "Стоимость остатков по категориям" }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Стоимость остатков по точкам" }),
  ).toBeVisible();
  const profit = page.locator("section.panel", {
    has: page.getByRole("heading", { name: "Прибыль по категориям" }),
  });
  // чай: 500,00 − 250,00 = 250,00 (50 %)
  await expect(profit.getByRole("row", { name: /Чай/ })).toContainText(
    "250,00",
  );
  await expect(profit.getByRole("row", { name: /Чай/ })).toContainText("50%");
});

test("report builder: build, chart, export to XLSX and keep a saved view", async () => {
  await shop();
  const out = path.join(dir, "отчёт.xlsx");
  await mockSave(out);
  await nav("Аналитика");
  await tab("Конструктор отчётов").click();
  // по умолчанию — продажи по месяцам; переключаем на категории и добавляем прибыль
  await page.getByRole("checkbox", { name: "Месяц", exact: true }).uncheck();
  await page.getByRole("checkbox", { name: "Категория", exact: true }).check();
  await page
    .getByRole("checkbox", { name: "Валовая прибыль", exact: true })
    .check();
  await page.getByRole("button", { name: "Построить", exact: true }).click();
  const result = page.getByRole("region", { name: "Конструктор отчётов" });
  await expect(result.getByRole("row", { name: /Чай/ })).toContainText(
    "500,00",
  );
  await expect(result.getByRole("row", { name: /Чай/ })).toContainText(
    "250,00",
  );
  await expect(result.getByRole("row", { name: /Кофе/ })).toContainText(
    "400,00",
  );
  await expect(result.getByRole("row", { name: /Итого/ })).toContainText(
    "920,00",
  );
  await expect(result.getByRole("row", { name: /Итого/ })).toContainText(
    "408,00",
  );
  // диаграмма
  await page.getByLabel("Вид", { exact: true }).selectOption("bar");
  await page.getByRole("button", { name: "Построить", exact: true }).click();
  await expect(
    result.getByRole("img", { name: "Конструктор отчётов" }),
  ).toBeVisible();
  // экспорт: заголовки, значения как числа, строка «Итого»
  await page
    .getByRole("button", { name: "Сохранить в файл", exact: true })
    .click();
  await expect.poll(() => fs.existsSync(out)).toBe(true);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(out);
  const sheet = workbook.worksheets[0];
  const rows = sheet.getSheetValues().slice(1) as unknown[][];
  const table = rows.map((r) => (r ?? []).slice(1));
  expect(table[0]).toEqual(["Категория", "Выручка", "Валовая прибыль"]);
  const byName = new Map(table.slice(1).map((r) => [String(r[0]), r]));
  expect(byName.get("Чай")?.slice(1)).toEqual([500, 250]);
  expect(byName.get("Кофе")?.slice(1)).toEqual([400, 150]);
  expect(byName.get("Итого")?.slice(1)).toEqual([920, 408]);
  // сохранённое представление переживает перезапуск окна
  await page
    .getByLabel("Название представления", { exact: true })
    .fill("Выручка по категориям");
  await page
    .getByRole("button", { name: "Сохранить представление", exact: true })
    .click();
  const views = () =>
    page.getByRole("group", { name: "Сохранённые представления" });
  await expect(
    views().getByRole("button", { name: "Открыть: Выручка по категориям" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Главная", exact: true }),
  ).toBeVisible();
  await nav("Аналитика");
  await tab("Конструктор отчётов").click();
  await views()
    .getByRole("button", { name: "Открыть: Выручка по категориям" })
    .click();
  await expect(
    page.getByRole("checkbox", { name: "Категория", exact: true }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Месяц", exact: true }),
  ).not.toBeChecked();
  await expect(page.getByLabel("Вид", { exact: true })).toHaveValue("bar");
  await page.getByRole("button", { name: "Сохранить представление", exact: true }).click();
  const replace = page.getByRole("dialog", { name: "Подтверждение", exact: true });
  await expect(replace).toContainText("Заменить параметры представления «Выручка по категориям»?");
  await replace.getByRole("button", { name: "Отмена", exact: true }).click();
  // удаление
  await views()
    .getByRole("button", { name: /^Убрать: Выручка по категориям/ })
    .click();
  await expect(
    page.getByRole("group", { name: "Сохранённые представления" }),
  ).toHaveCount(0);
});

test("report builder: an empty selection is explained and does not run", async () => {
  await shop();
  await nav("Аналитика");
  await tab("Конструктор отчётов").click();
  await page.getByRole("checkbox", { name: "Выручка", exact: true }).uncheck();
  await page.getByRole("button", { name: "Построить", exact: true }).click();
  await expect(
    page.getByText("Выберите хотя бы один показатель").first(),
  ).toBeVisible();
  // другая выборка — остатки по категориям с поиском: считается и показывает итог
  await page.getByLabel("Данные", { exact: true }).selectOption("stock");
  await page
    .getByRole("checkbox", { name: "Стоимость остатка", exact: true })
    .check();
  await page.getByRole("button", { name: "Построить", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Конструктор отчётов" }),
  ).toBeVisible();
});

test("analytics and the report builder speak English", async () => {
  await shop();
  await call("settings", {
    language: "en",
    theme: "light",
    currency: "UAH",
    autoBackup: "off",
  });
  await page.reload();
  await nav("Analytics");
  await expect(tab("Overview")).toBeVisible();
  await tab("Report builder").click();
  await expect(page.getByText("Group by (up to three)")).toBeVisible();
  await page.getByRole("button", { name: "Build", exact: true }).click();
  const result = page.getByRole("region", { name: "Report builder" });
  await expect(result.getByRole("row", { name: /Total/ })).toBeVisible();
  await tab("ABC / XYZ").click();
  await expect(page.getByRole("img", { name: "Pareto chart" })).toBeVisible();
});
