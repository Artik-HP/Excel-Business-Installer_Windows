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
import type { Product, Store } from "../../src/shared/contracts";

// Проход 2, 19.10.2026: границы выдачи списков в настоящем окне. Раньше «Продажи» показывали последние 200 документов,
// «История операций» — последние 200 записей, а «Показать ещё» в истории движений на 1000 переставала работать, оставаясь
// включённой; ни о чём из этого окно не сообщало.
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-limits-"));
  const env: Record<string, string> = {
    ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    STOREFLOW_TEST_DATA: dir,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    env,
  });
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
});
test.afterEach(async () => {
  await app?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});
const nav = (name: string) => page.locator("nav").getByRole("button", { name, exact: true }).click();
const call = <T>(action: string, input: unknown) =>
  page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [action, input] as const);

async function shopWithSales(sales: number) {
  const store = await call<Store>("storeSave", { name: "Центр", address: "", contact: "", active: true });
  const tea = await call<Product>("productSave", { sku: "T-1", name: "Чай", cost: 1000, price: 2000, minimum: 0 });
  await call("post", { id: crypto.randomUUID(), kind: "receipt", store: store.id, lines: [{ product: tea.id, qty: 1_000_000 }], created: "2026-10-18T07:00:00.000Z" });
  // продажи одного дня, по одной в секунду: последняя — самая новая
  await page.evaluate(
    async ([s, p, n]) => {
      for (let i = 0; i < (n as number); i++)
        await window.storeflow.call("post", {
          id: crypto.randomUUID(),
          kind: "sale",
          store: s,
          lines: [{ product: p, qty: 1000 }],
          created: new Date(Date.UTC(2026, 9, 19, 8, 0, 0) + i * 1000).toISOString(),
        });
    },
    [store.id, tea.id, sales] as const,
  );
  return { store, tea };
}

test("sales: the list says that part of the documents is not shown, and 'Show more' reveals the rest", async () => {
  await shopWithSales(230);
  await nav("Продажи");
  // таблица от 150 строк рисуется окном прокрутки, поэтому число строк берётся из aria-rowcount (строки данных + заголовок)
  const table = page.locator("table[aria-rowcount]");
  await expect(table).toHaveAttribute("aria-rowcount", "201");
  // 231 документ (приход и 230 продаж); в подпись раздела «Продажи» входят только продажи и возвраты: показаны последние 200 из 230
  await expect(page.getByRole("status").filter({ hasText: "Показаны последние 200 из 230" })).toBeVisible();
  const more = page.getByRole("button", { name: "Показать ещё", exact: true });
  await expect(more).toBeEnabled();
  await more.click();
  await expect(table).toHaveAttribute("aria-rowcount", "231");
  // всё показано: подписи и кнопки нет, самая давняя продажа теперь в списке
  await expect(page.getByRole("button", { name: "Показать ещё", exact: true })).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Показаны последние" })).toHaveCount(0);
});

test("sales: receipts between the sales do not inflate 'of N'; the footer counts only sales and returns", async () => {
  const { store, tea } = await shopWithSales(0);
  // 150 продаж и 120 приходов вперемежку (приход — через полсекунды после продажи с тем же номером)
  await page.evaluate(
    async ([s, p]) => {
      const at = (i: number, extra: number) => new Date(Date.UTC(2026, 9, 19, 8, 0, 0) + i * 1000 + extra).toISOString();
      for (let i = 0; i < 150; i++) {
        await window.storeflow.call("post", { id: crypto.randomUUID(), kind: "sale", store: s, lines: [{ product: p, qty: 1000 }], created: at(i, 0) });
        if (i < 120) await window.storeflow.call("post", { id: crypto.randomUUID(), kind: "receipt", store: s, lines: [{ product: p, qty: 1000 }], created: at(i, 500) });
      }
    },
    [store.id, tea.id] as const,
  );
  await nav("Продажи");
  const footer = page.getByRole("status").filter({ hasText: /Показаны последние \d+ из 150$/ });
  await expect(footer).toBeVisible(); // «из 150» — это продажи, а не 271 документ вместе с приходами
  const shown = Number((await footer.textContent())!.match(/последние (\d+) из/)![1]);
  expect(shown).toBeGreaterThan(80);
  expect(shown).toBeLessThan(150);
  // таблица от 150 строк рисуется окном прокрутки; здесь строк меньше, поэтому считаем строки данных напрямую
  const rows = page.locator("table tbody tr");
  await expect(rows).toHaveCount(shown);
  // «Показать ещё» (по 200 документов любого вида) доводит список до всех 150 продаж
  await page.getByRole("button", { name: "Показать ещё", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Показаны последние" })).toHaveCount(0);
  await expect(page.locator("table[aria-rowcount]")).toHaveAttribute("aria-rowcount", "151");
});

test("history: the journal shows the latest 200 entries, says how many exist and loads more", async () => {
  await shopWithSales(230);
  await nav("История операций");
  const table = page.locator("table[aria-rowcount]");
  await expect(table).toHaveAttribute("aria-rowcount", "201");
  const note = page.getByRole("status").filter({ hasText: /Показаны последние 200 из \d+/ });
  await expect(note).toBeVisible();
  await page.getByRole("button", { name: "Показать ещё", exact: true }).click();
  await expect(note).toHaveCount(0);
  // записей журнала больше 230 (каждая продажа пишет запись): список вырос и показан целиком
  await expect.poll(async () => Number(await table.getAttribute("aria-rowcount"))).toBeGreaterThan(231);
});

test("reservations: at the 500 limit the list says older ones may be hidden, 'Show more' reveals them and they can be released", async () => {
  const store = await call<Store>("storeSave", { name: "Центр", address: "", contact: "", active: true });
  const tea = await call<Product>("productSave", { sku: "T-1", name: "Чай", cost: 1000, price: 2000, minimum: 0 });
  await call("post", { id: crypto.randomUUID(), kind: "receipt", store: store.id, lines: [{ product: tea.id, qty: 10_000_000 }], created: "2026-10-18T07:00:00.000Z" });
  // 505 действующих резервов по одной штуке; первый создан самым давним и в первую выдачу не попадает
  await page.evaluate(
    async ([s, p]) => {
      for (let i = 0; i < 505; i++)
        await window.storeflow.call("reservationCreate", {
          id: crypto.randomUUID(),
          store: s,
          product: p,
          qty: 1000,
          customer: "Клиент " + String(i).padStart(3, "0"),
        });
    },
    [store.id, tea.id] as const,
  );
  await nav("Склады и остатки");
  const region = page.getByRole("region", { name: "Резервы" });
  const table = region.locator("table[aria-rowcount]");
  await expect(table).toHaveAttribute("aria-rowcount", "501"); // 500 резервов и заголовок
  await expect(region.getByRole("status").filter({ hasText: "Показаны 500 самых новых записей" })).toBeVisible();
  // самый давний резерв скрыт: «Клиент 000» в таблице нет
  await expect(region.getByRole("cell", { name: "Клиент 000", exact: true })).toHaveCount(0);
  await region.getByRole("button", { name: "Показать ещё", exact: true }).click();
  await expect(table).toHaveAttribute("aria-rowcount", "506"); // 505 резервов и заголовок
  // все видны: подписи и кнопки нет, до скрытого резерва можно добраться
  await expect(region.getByRole("status").filter({ hasText: "могут быть скрыты" })).toHaveCount(0);
  await expect(region.getByRole("button", { name: "Показать ещё", exact: true })).toHaveCount(0);
  expect(await call<unknown[]>("reservations", { limit: 1000 })).toHaveLength(505);
  // самый давний резерв теперь в конце списка (таблица рисует окно прокрутки): снимаем его кнопкой в окне
  await region.locator(".table-wrap.virtual").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const row = region.getByRole("row").filter({ has: page.getByRole("cell", { name: "Клиент 000", exact: true }) });
  await row.getByRole("button", { name: "Снять резерв" }).click();
  await page.getByRole("dialog", { name: "Подтверждение" }).getByRole("button", { name: "Подтверждение" }).click();
  await expect(table).toHaveAttribute("aria-rowcount", "505"); // 504 резерва и заголовок
  expect((await call<{ customer: string }[]>("reservations", { limit: 1000 })).some((r) => r.customer === "Клиент 000")).toBe(false);
});

test("document journal: the list says older documents may be hidden and 'Show more' loads them", async () => {
  // 205 документов журнала: вставка напрямую в базу окну недоступна, поэтому формируются настоящие КП
  await page.evaluate(async (n) => {
    for (let i = 0; i < n; i++)
      await window.storeflow.call("docCreate", {
        source: {
          kind: "offer",
          data: {
            customer: "Покупатель " + i,
            validUntil: "2099-01-01",
            lines: [{ sku: "T-1", name: "Чай", unit: "pcs", qty: 1000, price: 2000 }],
          },
        },
        lang: "ru",
      });
  }, 205);
  await nav("Документы");
  await page.getByRole("tab", { name: "Журнал", exact: true }).click();
  const table = page.locator("table[aria-rowcount]");
  await expect(table).toHaveAttribute("aria-rowcount", "201");
  await expect(page.getByRole("status").filter({ hasText: "Показаны 200 самых новых записей" })).toBeVisible();
  await page.getByRole("button", { name: "Показать ещё", exact: true }).click();
  await expect(table).toHaveAttribute("aria-rowcount", "206");
  await expect(page.getByRole("status").filter({ hasText: "могут быть скрыты" })).toHaveCount(0);
});

test("stock movements: 'Show more' stops at the window limit, is disabled there and the limit is named", async () => {
  const store = await call<Store>("storeSave", { name: "Центр", address: "", contact: "", active: true });
  // 10 товаров и 101 приход по 10 позиций: 1 010 движений, больше предела окна в 1 000
  const products: Product[] = [];
  for (let i = 0; i < 10; i++) products.push(await call<Product>("productSave", { sku: "M-" + i, name: "Товар " + i, cost: 100, price: 200, minimum: 0 }));
  await page.evaluate(
    async ([s, ids]) => {
      for (let d = 0; d < 101; d++)
        await window.storeflow.call("post", {
          id: crypto.randomUUID(),
          kind: "receipt",
          store: s,
          lines: (ids as string[]).map((product) => ({ product, qty: 1000 })),
          created: new Date(Date.UTC(2026, 9, 19, 8, 0, 0) + d * 1000).toISOString(),
        });
    },
    [store.id, products.map((p) => p.id)] as const,
  );
  await nav("Склады и остатки");
  const panel = page.locator("section").filter({ has: page.getByRole("heading", { name: "История движений товара", exact: true }) });
  await expect(panel.getByText("50 / 1010")).toBeVisible();
  const more = panel.getByRole("button", { name: "Показать ещё", exact: true });
  for (let i = 0; i < 19; i++) await more.click();
  await expect(panel.getByText("1000 / 1010")).toBeVisible();
  // на пределе окна кнопка отключена (раньше оставалась включённой и ничего не делала), предел назван явно
  await expect(more).toBeDisabled();
  await expect(panel.getByRole("status").filter({ hasText: "Показаны последние 1000 записей истории" })).toBeVisible();
});
