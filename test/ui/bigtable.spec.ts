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

// Длинные таблицы: тысяча строк остатков не попадает в страницу целиком — рисуется окно прокрутки,
// шапка остаётся на месте, ширина столбцов не прыгает, листать можно мышью и клавиатурой.
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-big-"));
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

/** 1200 товаров с остатком в одной точке: три приходные накладные по 400 позиций. */
async function bigCatalogue() {
  await page.evaluate(async () => {
    const call = window.storeflow.call;
    const store = (await call("storeSave", {
      name: "Центр",
      address: "",
      contact: "",
      active: true,
    })) as { id: string };
    const ids: string[] = [];
    for (let i = 1; i <= 1200; i++) {
      const p = (await call("productSave", {
        sku: "P" + String(i).padStart(4, "0"),
        name: "Товар " + String(i).padStart(4, "0"),
        cost: 1000,
        price: 2000,
      })) as { id: string };
      ids.push(p.id);
    }
    for (let part = 0; part < 3; part++)
      await call("post", {
        id: crypto.randomUUID(),
        kind: "receipt",
        store: store.id,
        lines: ids
          .slice(part * 400, part * 400 + 400)
          .map((product) => ({ product, qty: 5000 })),
      });
  });
}

test("a thousand rows of stock are drawn as a scroll window, not all at once", async () => {
  await bigCatalogue();
  await nav("Склады и остатки");
  const table = page.locator("table[aria-rowcount]").first();
  const box = page.locator(".table-wrap.virtual").first();
  // остатки показываются первыми 1000 по названию; шапка входит в число строк
  await expect(table).toHaveAttribute("aria-rowcount", "1001");
  const rendered = () => table.locator("tbody tr:not([aria-hidden])");
  await expect(table.getByRole("row", { name: /Товар 0001/ })).toBeVisible();
  const first = await rendered().count();
  expect(first).toBeGreaterThan(20);
  expect(first).toBeLessThan(120);
  const widths = () =>
    table
      .locator("thead th")
      .evaluateAll((cells) => cells.map((c) => Math.round(c.getBoundingClientRect().width)));
  const before = await widths();
  expect(before.length).toBeGreaterThan(5);

  // до конца: последняя строка появляется, страница не разрастается
  await box.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(table.getByRole("row", { name: /Товар 1000/ })).toBeVisible();
  await expect(table.getByRole("row", { name: /Товар 0001/ })).toHaveCount(0);
  expect(await rendered().count()).toBeLessThan(120);
  // шапка осталась на месте, столбцы не сдвинулись
  await expect(table.getByRole("columnheader", { name: "Артикул" })).toBeInViewport();
  const after = await widths();
  for (let i = 0; i < before.length; i++)
    expect(Math.abs(after[i] - before[i]), `столбец ${i}`).toBeLessThanOrEqual(1);

  // середина: показаны строки около пятисотой
  await box.evaluate((el) => el.scrollTo(0, el.scrollHeight / 2));
  await expect
    .poll(async () => {
      const index = Number(await rendered().first().getAttribute("aria-rowindex"));
      return index > 350 && index < 650;
    })
    .toBe(true);
});

test("a long table scrolls with the keyboard", async () => {
  await bigCatalogue();
  await nav("Склады и остатки");
  const table = page.locator("table[aria-rowcount]").first();
  await expect(table.getByRole("row", { name: /Товар 0001/ })).toBeVisible();
  await page.locator(".table-wrap.virtual").first().focus();
  await page.keyboard.press("End");
  await expect(table.getByRole("row", { name: /Товар 1000/ })).toBeVisible();
  await page.keyboard.press("Home");
  await expect(table.getByRole("row", { name: /Товар 0001/ })).toBeVisible();
  // страница вниз: первая строка ушла из видимой области (рисуется ещё запасом, но её не видно)
  await page.keyboard.press("PageDown");
  await expect(table.getByRole("row", { name: /Товар 0001/ })).not.toBeInViewport();
  await expect(table.getByRole("row", { name: /Товар 0030/ })).toBeVisible();
});

test("short tables stay ordinary tables", async () => {
  await bigCatalogue();
  // каталог показывает по 100 товаров: обычная таблица со всеми строками
  await nav("Товары");
  await expect(page.getByRole("row", { name: /Товар 0100/ })).toBeVisible();
  await expect(page.locator("table[aria-rowcount]")).toHaveCount(0);
  await expect(page.locator(".table-wrap.virtual")).toHaveCount(0);
});
