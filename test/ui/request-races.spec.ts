import { test, expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Product, Store, Supplier } from "../../src/shared/contracts";
import type { DocBuild } from "../../src/shared/documents";
import type { PurchaseDetail } from "../../src/shared/purchasing";

// Real worker and renderer, with one IPC response held after its real handler completes.
// This reproduces a response arriving after the user has changed a filter.
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-pass5-races-"));
  const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), STOREFLOW_TEST_DATA: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env });
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
});
test.afterEach(async () => {
  await app?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});
const call = <T>(action: string, input: unknown) => page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [action, input] as const);
const nav = (name: string) => page.locator("nav").getByRole("button", { name, exact: true }).click();
type Gate = { waiting: boolean; release?: () => void };
async function hold(action: string, field: string, value: string) {
  await app.evaluate(({ ipcMain }, match) => {
    const original = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, action: string, input: unknown) => unknown> })._invokeHandlers.get("storeflow:call")!;
    const gate: Gate = { waiting: false };
    (globalThis as unknown as { __pass5Gate: Gate }).__pass5Gate = gate;
    let held = false;
    ipcMain.removeHandler("storeflow:call");
    ipcMain.handle("storeflow:call", async (event, action: string, input: Record<string, unknown>) => {
      const result = await original(event, action, input);
      if (!held && action === match.action && input[match.field] === match.value) {
        held = true;
        gate.waiting = true;
        await new Promise<void>((resolve) => { gate.release = resolve; });
      }
      return result;
    });
  }, { action, field, value });
}
async function waiting() {
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { __pass5Gate: Gate }).__pass5Gate.waiting)).toBe(true);
}
async function release() {
  await app.evaluate(() => (globalThis as unknown as { __pass5Gate: Gate }).__pass5Gate.release?.());
  // Let the released IPC response and React's render finish before checking persistence of the latest result.
  await page.waitForTimeout(200);
}
async function shop() {
  const store = await call<Store>("storeSave", { name: "Pass5 store", address: "", contact: "", active: true });
  const supplier = await call<Supplier>("supplierSave", { name: "Pass5 supplier", contact: "" });
  const products: Product[] = [];
  for (const suffix of ["A", "B"]) products.push(await call<Product>("productSave", { sku: `PASS5-${suffix}`, name: `Pass5 product ${suffix}`, cost: 1000, price: 2000, supplier: supplier.id }));
  return { store, supplier, products };
}

test("catalog ignores an old snapshot after the search has changed", async () => {
  await shop();
  await nav("Товары");
  await hold("snapshot", "search", "PASS5-A");
  const search = page.getByRole("searchbox").first();
  await search.fill("PASS5-A");
  await waiting();
  await search.fill("PASS5-B");
  await expect(page.getByRole("row").filter({ hasText: "PASS5-B" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "PASS5-A" })).toHaveCount(0);
  await release();
  await expect(page.getByRole("row").filter({ hasText: "PASS5-B" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "PASS5-A" })).toHaveCount(0);
});

test("supplier orders keep the latest status filter after an older reply arrives", async () => {
  const c = await shop();
  const draft = await call<PurchaseDetail>("purchaseSave", { store: c.store.id, supplier: c.supplier.id, lines: [{ product: c.products[0].id, qty: 1000 }] });
  const cancelled = await call<PurchaseDetail>("purchaseSave", { store: c.store.id, supplier: c.supplier.id, lines: [{ product: c.products[1].id, qty: 1000 }] });
  await call("purchaseCancel", { id: cancelled.order.id });
  await nav("Закупки");
  await hold("purchases", "status", "draft");
  await page.getByRole("tab", { name: "Заказы поставщикам", exact: true }).click();
  await page.getByLabel("Статус", { exact: true }).selectOption("draft");
  await waiting();
  await page.getByLabel("Статус", { exact: true }).selectOption("cancelled");
  await expect(page.getByRole("row").filter({ hasText: cancelled.order.number })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: draft.order.number })).toHaveCount(0);
  await release();
  await expect(page.getByRole("row").filter({ hasText: cancelled.order.number })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: draft.order.number })).toHaveCount(0);
  const search = page.getByRole("searchbox", { name: "Поиск по номеру заказа" });
  await search.fill(draft.order.number.toLowerCase());
  await expect(page.getByText("Заказов нет", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Статус", exact: true }).selectOption("open");
  await expect(page.getByRole("row").filter({ hasText: draft.order.number })).toBeVisible();
});

test("dashboard opens low-stock balances and reservations follow customer and point filters", async () => {
  const { store, products } = await shop();
  const other = await call<Store>("storeSave", { name: "Юг", active: true });
  await call("post", { id: randomUUID(), kind: "receipt", store: store.id, lines: [{ product: products[0].id, qty: 3000 }] });
  await call("reservationCreate", { product: products[0].id, store: store.id, qty: 1000, customer: "Семён%_" });
  await call("reservationCreate", { product: products[0].id, store: store.id, qty: 1000, customer: "Семен другой" });
  await page.reload();
  await page.getByRole("button", { name: /Низкие остатки/ }).click();
  await expect(page.getByRole("checkbox", { name: "Только низкие остатки" })).toBeChecked();
  const balances = page.locator("main .table-wrap").first();
  await expect(balances).toContainText(products[1].sku);
  const panel = page.getByRole("region", { name: "Резервы", exact: true });
  await panel.getByRole("searchbox", { name: "Поиск по клиенту" }).fill("семен%_");
  await expect(panel.getByRole("row").filter({ hasText: "Семён%_" })).toBeVisible();
  await expect(panel.getByText("Семен другой")).toHaveCount(0);
  await panel.getByRole("combobox", { name: "Точка резерва" }).selectOption(other.id);
  await expect(panel.getByText("Резервы по заданным фильтрам не найдены")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Снять резерв", exact: true })).toHaveCount(0);
});

test("price comparison keeps the latest product search", async () => {
  const c = await shop();
  for (const product of c.products) await call("productSupplierSave", { product: product.id, supplier: c.supplier.id, code: "", price: 1000, leadDays: 1, primary: true });
  await nav("Закупки");
  await page.getByRole("tab", { name: "Сравнение цен", exact: true }).click();
  await hold("priceCompare", "search", "PASS5-A");
  const search = page.locator(".purchasing-page input").first();
  await search.fill("PASS5-A");
  await waiting();
  await search.fill("PASS5-B");
  await expect(page.getByRole("row").filter({ hasText: "PASS5-B" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "PASS5-A" })).toHaveCount(0);
  await release();
  await expect(page.getByRole("row").filter({ hasText: "PASS5-B" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "PASS5-A" })).toHaveCount(0);
});

test("document journal keeps its latest document kind", async () => {
  const input = { customer: "Pass5 customer", lines: [{ sku: "P5", name: "Item", qty: 1000, price: 1234 }] };
  await call("docCreate", { source: { kind: "offer", data: input }, lang: "ru" });
  await call("docCreate", { source: { kind: "invoice", data: input }, lang: "ru" });
  await nav("Документы");
  await page.getByRole("tab", { name: "Журнал", exact: true }).click();
  await hold("docJournal", "kind", "offer");
  await page.getByLabel("Вид", { exact: true }).selectOption("offer");
  await waiting();
  await page.getByLabel("Вид", { exact: true }).selectOption("invoice");
  await expect(page.getByRole("row").filter({ hasText: "IV-" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "OF-" })).toHaveCount(0);
  await release();
  await expect(page.getByRole("row").filter({ hasText: "IV-" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "OF-" })).toHaveCount(0);
});

test("document journal searches a number and narrows by issued or cancelled status", async () => {
  const data = { customer: "Покупатель", lines: [{ sku: "A", name: "Позиция", qty: 1000, price: 1234 }] };
  const cancelled = await call<DocBuild>("docCreate", { source: { kind: "offer", data }, lang: "ru" });
  const issued = await call<DocBuild>("docCreate", { source: { kind: "invoice", data }, lang: "ru" });
  await call("docCancel", { id: cancelled.journalId });
  await nav("Документы");
  await page.getByRole("tab", { name: "Журнал", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Поиск по номеру или названию" });
  const status = page.getByRole("combobox", { name: "Статус", exact: true });
  const row = (number: string) => page.getByRole("row").filter({ hasText: number });
  await expect(row(cancelled.model.number)).toBeVisible();
  await expect(row(issued.model.number)).toBeVisible();
  await search.fill(cancelled.model.number.toLowerCase());
  await expect(row(issued.model.number)).toHaveCount(0);
  await expect(row(cancelled.model.number)).toBeVisible();
  await status.selectOption("issued");
  await expect(page.getByText("Документы по заданным фильтрам не найдены")).toBeVisible();
  await status.selectOption("cancelled");
  await expect(row(cancelled.model.number)).toBeVisible();
  await search.clear();
  await expect(row(cancelled.model.number)).toBeVisible();
  await expect(row(issued.model.number)).toHaveCount(0);
});

test("price comparison reveals more rows and resets its limit for a new search", async () => {
  const supplier = await call<Supplier>("supplierSave", { name: "Поставщик цены", contact: "" });
  await page.evaluate(async (id) => {
    for (let i = 0; i <= 200; i++) {
      const sku = `COMPARE-${String(i).padStart(3, "0")}`;
      const product = await window.storeflow.call<Product>("productSave", { sku, name: sku, cost: 100, price: 200 });
      await window.storeflow.call("productSupplierSave", { product: product.id, supplier: id, price: 100 });
    }
  }, supplier.id);
  await nav("Закупки");
  await page.getByRole("tab", { name: "Сравнение цен", exact: true }).click();
  const rows = page.getByRole("table").getByRole("row");
  const more = page.getByRole("button", { name: "Показать ещё", exact: true });
  await expect(rows).toHaveCount(201);
  await more.click();
  await expect(rows).toHaveCount(202);
  const last = page.getByRole("row").filter({ hasText: "COMPARE-200" });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  const search = page.getByRole("searchbox", { name: "Поиск по названию или артикулу", exact: true });
  await search.fill("compare-200");
  await expect(page.getByRole("row").filter({ hasText: "COMPARE-200" })).toBeVisible();
  await search.clear();
  await expect(rows).toHaveCount(201);
  await expect(more).toBeVisible();
});

test("document source picker keeps the selected posted kind", async () => {
  const c = await shop();
  for (const kind of ["receipt", "sale"]) await call("post", { id: randomUUID(), kind, store: c.store.id, lines: [{ product: c.products[0].id, qty: 1000 }] });
  await nav("Документы");
  await hold("docSources", "kind", "receipt");
  const filter = page.locator("select").filter({ has: page.locator('option[value="receipt"]') });
  await filter.selectOption("receipt");
  await waiting();
  await filter.selectOption("sale");
  await expect(page.locator(".pick-list")).toContainText("Продажа");
  await expect(page.locator(".pick-list")).not.toContainText("Поступление");
  await release();
  await expect(page.locator(".pick-list")).toContainText("Продажа");
  await expect(page.locator(".pick-list")).not.toContainText("Поступление");
});
