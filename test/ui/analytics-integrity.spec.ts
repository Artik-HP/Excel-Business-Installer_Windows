import { test, expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import type { Product, Store } from "../../src/shared/contracts";
import { closeFixture } from "./close-fixture";

let app: ElectronApplication, page: Page, dir: string;
type Gate = { waiting: boolean; release?: () => void };
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-analytics-integrity-"));
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
  delete env.ELECTRON_RUN_AS_NODE; env.STOREFLOW_TEST_DATA = dir;
  app = await _electron.launch({ executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env });
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
});
test.afterEach(async () => {
  await app.evaluate(() => (globalThis as unknown as { analyticsGate?: Gate }).analyticsGate?.release?.()).catch(() => {});
  await closeFixture(app, page);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});
const call = <T>(action: string, input: unknown) => page.evaluate(([a, value]) => window.storeflow.call<T>(a as never, value), [action, input] as const);
const nav = () => page.locator("nav").getByRole("button", { name: "Аналитика", exact: true }).click();
async function seed(count = 3) {
  const store = await call<Store>("storeSave", { name: "Проверочный склад", address: "", contact: "", active: true });
  const products = await page.evaluate(async n => {
    const result: { id: string }[] = [];
    for (let i = 1; i <= n; i++) result.push(await window.storeflow.call<Product>("productSave", { sku: `AE-${String(i).padStart(3, "0")}`, name: `Аналитика ${i}`, cost: 100, price: 200 }));
    return result;
  }, count);
  await call("post", { id: crypto.randomUUID(), kind: "receipt", store: store.id, lines: products.map(product => ({ product: product.id, qty: 1000 })) });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
}
async function builder() {
  await nav(); await page.getByRole("tab", { name: "Конструктор отчётов", exact: true }).click();
  await page.getByLabel("Данные", { exact: true }).selectOption("stock");
  await page.getByRole("checkbox", { name: "Артикул", exact: true }).check();
}
const run = () => page.getByRole("button", { name: "Построить", exact: true }).click();
const result = () => page.getByRole("region", { name: "Конструктор отчётов", exact: true });

test("report invalidates its preview when parameters change and rebuilds the current selection", async () => {
  await seed(); await builder(); await run();
  await expect(result().getByRole("row").filter({ hasText: "AE-001" })).toBeVisible();
  await page.getByLabel("Поиск по товару", { exact: true }).fill("AE-002");
  await expect(result()).toHaveCount(0);
  await expect(page.getByText("Параметры или данные изменились. Постройте отчёт заново.", { exact: true })).toBeVisible();
  await run();
  await expect(result().getByRole("row").filter({ hasText: "AE-002" })).toBeVisible();
  await expect(result().getByRole("row").filter({ hasText: "AE-001" })).toHaveCount(0);
});

test("a real report reply held in IPC cannot reintroduce old filter results", async () => {
  await seed(); await builder();
  await app.evaluate(({ ipcMain }) => {
    const original = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, action: string, input: unknown) => unknown> })._invokeHandlers.get("storeflow:call")!;
    const gate: Gate = { waiting: false }; (globalThis as unknown as { analyticsGate: Gate }).analyticsGate = gate;
    let held = false;
    ipcMain.removeHandler("storeflow:call");
    ipcMain.handle("storeflow:call", async (event, action: string, input: unknown) => {
      const value = await original(event, action, input);
      if (action === "reportRun" && !held) { held = true; gate.waiting = true; await new Promise<void>(resolve => { gate.release = resolve; }); }
      return value;
    });
  });
  await run();
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { analyticsGate: Gate }).analyticsGate.waiting)).toBe(true);
  await page.getByLabel("Поиск по товару", { exact: true }).fill("AE-003");
  await app.evaluate(() => (globalThis as unknown as { analyticsGate: Gate }).analyticsGate.release?.());
  await expect(page.getByRole("button", { name: "Построить", exact: true })).toBeEnabled();
  await expect(result()).toHaveCount(0);
  await run();
  await expect(result().getByRole("row").filter({ hasText: "AE-003" })).toBeVisible();
});

test("limited report states its full row count and exports a clearly labelled full-selection total", async () => {
  await seed(); await builder();
  await page.getByRole("spinbutton", { name: "Строк не более", exact: true }).fill("1"); await run();
  await expect(result().getByRole("status")).toContainText("Показано 1 из 3 строк.");
  await expect(result()).toContainText("Итого по всему отбору");
  const file = path.join(dir, "limited-report.xlsx");
  await app.evaluate(({ dialog }, target) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: target }); }, file);
  await page.getByRole("button", { name: "Сохранить в файл", exact: true }).click();
  await expect.poll(() => fs.existsSync(file)).toBe(true);
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.readFile(file);
  expect(workbook.worksheets[0].getCell("A3").value).toBe("Итого по всему отбору");
  expect(workbook.worksheets[0].getCell("B3").value).toBe(3);
  await expect(page.getByRole("button", { name: "Сохранить в файл", exact: true })).toBeEnabled();
  await expect(result()).toBeVisible();
});

test("stock analytics can reveal rows past the former 100-row screen cutoff", async () => {
  await seed(101); await nav();
  await page.getByRole("tab", { name: "Склад и оборачиваемость", exact: true }).click();
  const panel = page.locator("section.panel").filter({ has: page.getByRole("heading", { name: "Оборачиваемость запасов", exact: true }) });
  await expect(panel.getByRole("row").filter({ hasText: "AE-" })).toHaveCount(100);
  await panel.getByRole("button", { name: "Показать ещё", exact: true }).click();
  await expect(panel.getByRole("row").filter({ hasText: "AE-" })).toHaveCount(101);
});

test("an analytics read failure has a retry that reaches the real worker", async () => {
  await seed();
  await app.evaluate(({ ipcMain }) => {
    const original = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, action: string, input: unknown) => unknown> })._invokeHandlers.get("storeflow:call")!;
    let failed = false;
    ipcMain.removeHandler("storeflow:call");
    ipcMain.handle("storeflow:call", (event, action: string, input: unknown) => {
      if (action === "financial" && !failed) { failed = true; throw new Error("Проверочный сбой аналитики"); }
      return original(event, action, input);
    });
  });
  await nav(); await page.getByRole("tab", { name: "Финансы", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Проверочный сбой аналитики");
  await page.getByRole("button", { name: "Повторить загрузку", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.locator(".analytics-page").getByText("Проверочный склад", { exact: true })).toBeVisible();
});

test("contradictory ABC boundaries are explained before another query is sent", async () => {
  await seed(); await nav(); await page.getByRole("tab", { name: /ABC/ }).click();
  await page.getByRole("spinbutton", { name: "X — вариация до, %", exact: true }).fill("90");
  await expect(page.getByRole("alert")).toContainText("порог X — не выше Y");
  await page.getByRole("spinbutton", { name: "Y — вариация до, %", exact: true }).fill("100");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Загрузка" })).toHaveCount(0);
});

test("an invalid report row limit is not silently replaced by a different limit", async () => {
  await seed(); await builder();
  await page.getByRole("spinbutton", { name: "Строк не более", exact: true }).fill("0"); await run();
  await expect(page.getByRole("alert")).toContainText("Проверьте показатели, число строк и порядок дат периода.");
  await expect(page.getByRole("button", { name: "Сохранить в файл", exact: true })).toBeDisabled();
  await page.getByRole("spinbutton", { name: "Строк не более", exact: true }).fill("2"); await run();
  await expect(result().getByRole("status")).toContainText("Показано 2 из 3 строк.");
});
