# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: request-races.spec.ts >> supplier orders keep the latest status filter after an older reply arrives
- Location: test\ui\request-races.spec.ts:78:1

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByRole('row').filter({ hasText: 'PO-2026-0002' })
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByRole('row').filter({ hasText: 'PO-2026-0002' }) with timeout 5000ms
  - waiting for getByRole('row').filter({ hasText: 'PO-2026-0002' })

```

```yaml
- complementary:
  - text: SF
  - strong: StoreFlow
  - text: Business Manager Рабочая база
  - navigation "Выбрать":
    - button "Главная"
    - button "Товары"
    - button "Склады и остатки"
    - button "Продажи"
    - button "Магазины"
    - button "Поставщики"
    - button "Закупки"
    - button "Прайс-листы"
    - button "Excel"
    - button "Конструктор переноса"
    - button "Аналитика"
    - button "Отчёты"
    - button "Документы"
    - button "Автоматизация"
    - button "Интеграции"
    - button "История операций"
    - button "AI-помощник"
    - button "Настройки"
  - text: Локальная база • офлайн v0.4.2
- banner:
  - text: StoreFlow Закупки
  - combobox "Магазин":
    - option "Вся сеть" [selected]
    - option "Pass5 store"
  - button "Тема"
  - button "Уведомления"
- main:
  - paragraph: Вся сеть / Рабочая база
  - heading "Закупки" [level=1]
  - searchbox "Поиск по названию, SKU, штрихкоду"
  - tablist:
    - tab "Расчёт закупки"
    - tab "Заказы поставщикам" [selected]
    - tab "Сравнение цен"
  - button "Новый заказ"
  - combobox "Статус":
    - option "Все статусы"
    - option "Открытые"
    - option "черновик"
    - option "утверждён"
    - option "отправлен"
    - option "принят частично"
    - option "принят"
    - option "закрыт с недопоставкой"
    - option "отменён" [selected]
  - combobox "Поставщик":
    - option "Все поставщики" [selected]
    - option "Pass5 supplier"
  - table:
    - rowgroup:
      - row "Номер Поставщик Магазин Статус Дата Ожидается Позиций Сумма Принято Действия":
        - columnheader "Номер"
        - columnheader "Поставщик"
        - columnheader "Магазин"
        - columnheader "Статус"
        - columnheader "Дата"
        - columnheader "Ожидается"
        - columnheader "Позиций"
        - columnheader "Сумма"
        - columnheader "Принято"
        - columnheader "Действия"
    - rowgroup:
      - row "PO-2026-0001 Pass5 supplier Pass5 store черновик 21.10.2026 — 1 10,00 грн. 0% Открыть":
        - cell "PO-2026-0001":
          - strong: PO-2026-0001
        - cell "Pass5 supplier"
        - cell "Pass5 store"
        - cell "черновик"
        - cell "21.10.2026"
        - cell "—"
        - cell "1"
        - cell "10,00 грн."
        - cell "0%"
        - cell "Открыть":
          - button "Открыть"
```

# Test source

```ts
  1   | import { test, expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
  2   | import fs from "node:fs";
  3   | import os from "node:os";
  4   | import path from "node:path";
  5   | import { randomUUID } from "node:crypto";
  6   | import type { Product, Store, Supplier } from "../../src/shared/contracts";
  7   | import type { PurchaseDetail } from "../../src/shared/purchasing";
  8   | 
  9   | // Real worker and renderer, with one IPC response held after its real handler completes.
  10  | // This reproduces a response arriving after the user has changed a filter.
  11  | let app: ElectronApplication;
  12  | let page: Page;
  13  | let dir: string;
  14  | test.beforeEach(async () => {
  15  |   dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-pass5-races-"));
  16  |   const env = { ...process.env, STOREFLOW_TEST_DATA: dir };
  17  |   delete env.ELECTRON_RUN_AS_NODE;
  18  |   app = await _electron.launch({ executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env });
  19  |   page = await app.firstWindow();
  20  |   await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
  21  | });
  22  | test.afterEach(async () => {
  23  |   await app?.close();
  24  |   if (dir) fs.rmSync(dir, { recursive: true, force: true });
  25  | });
  26  | const call = <T>(action: string, input: unknown) => page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [action, input] as const);
  27  | const nav = (name: string) => page.locator("nav").getByRole("button", { name, exact: true }).click();
  28  | type Gate = { waiting: boolean; release?: () => void };
  29  | async function hold(action: string, field: string, value: string) {
  30  |   await app.evaluate(({ ipcMain }, match) => {
  31  |     const original = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, action: string, input: unknown) => unknown> })._invokeHandlers.get("storeflow:call")!;
  32  |     const gate: Gate = { waiting: false };
  33  |     (globalThis as unknown as { __pass5Gate: Gate }).__pass5Gate = gate;
  34  |     let held = false;
  35  |     ipcMain.removeHandler("storeflow:call");
  36  |     ipcMain.handle("storeflow:call", async (event, action: string, input: Record<string, unknown>) => {
  37  |       const result = await original(event, action, input);
  38  |       if (!held && action === match.action && input[match.field] === match.value) {
  39  |         held = true;
  40  |         gate.waiting = true;
  41  |         await new Promise<void>((resolve) => { gate.release = resolve; });
  42  |       }
  43  |       return result;
  44  |     });
  45  |   }, { action, field, value });
  46  | }
  47  | async function waiting() {
  48  |   await expect.poll(() => app.evaluate(() => (globalThis as unknown as { __pass5Gate: Gate }).__pass5Gate.waiting)).toBe(true);
  49  | }
  50  | async function release() {
  51  |   await app.evaluate(() => (globalThis as unknown as { __pass5Gate: Gate }).__pass5Gate.release?.());
  52  |   // Let the released IPC response and React's render finish before checking persistence of the latest result.
  53  |   await page.waitForTimeout(200);
  54  | }
  55  | async function shop() {
  56  |   const store = await call<Store>("storeSave", { name: "Pass5 store", address: "", contact: "", active: true });
  57  |   const supplier = await call<Supplier>("supplierSave", { name: "Pass5 supplier", contact: "" });
  58  |   const products: Product[] = [];
  59  |   for (const suffix of ["A", "B"]) products.push(await call<Product>("productSave", { sku: `PASS5-${suffix}`, name: `Pass5 product ${suffix}`, cost: 1000, price: 2000, supplier: supplier.id }));
  60  |   return { store, supplier, products };
  61  | }
  62  | 
  63  | test("catalog ignores an old snapshot after the search has changed", async () => {
  64  |   await shop();
  65  |   await nav("Товары");
  66  |   await hold("snapshot", "search", "PASS5-A");
  67  |   const search = page.getByRole("searchbox").first();
  68  |   await search.fill("PASS5-A");
  69  |   await waiting();
  70  |   await search.fill("PASS5-B");
  71  |   await expect(page.getByRole("row").filter({ hasText: "PASS5-B" })).toBeVisible();
  72  |   await expect(page.getByRole("row").filter({ hasText: "PASS5-A" })).toHaveCount(0);
  73  |   await release();
  74  |   await expect(page.getByRole("row").filter({ hasText: "PASS5-B" })).toBeVisible();
  75  |   await expect(page.getByRole("row").filter({ hasText: "PASS5-A" })).toHaveCount(0);
  76  | });
  77  | 
  78  | test("supplier orders keep the latest status filter after an older reply arrives", async () => {
  79  |   const c = await shop();
  80  |   const draft = await call<PurchaseDetail>("purchaseSave", { store: c.store.id, supplier: c.supplier.id, lines: [{ product: c.products[0].id, qty: 1000 }] });
  81  |   const cancelled = await call<PurchaseDetail>("purchaseSave", { store: c.store.id, supplier: c.supplier.id, lines: [{ product: c.products[1].id, qty: 1000 }] });
  82  |   await call("purchaseCancel", { id: cancelled.order.id });
  83  |   await nav("Закупки");
  84  |   await hold("purchases", "status", "draft");
  85  |   await page.getByRole("tab", { name: "Заказы поставщикам", exact: true }).click();
  86  |   await page.getByLabel("Статус", { exact: true }).selectOption("draft");
  87  |   await waiting();
  88  |   await page.getByLabel("Статус", { exact: true }).selectOption("cancelled");
  89  |   await expect(page.getByRole("row").filter({ hasText: cancelled.order.number })).toBeVisible();
  90  |   await expect(page.getByRole("row").filter({ hasText: draft.order.number })).toHaveCount(0);
  91  |   await release();
> 92  |   await expect(page.getByRole("row").filter({ hasText: cancelled.order.number })).toBeVisible();
      |                                                                                   ^ Error: expect(locator).toBeVisible() failed
  93  |   await expect(page.getByRole("row").filter({ hasText: draft.order.number })).toHaveCount(0);
  94  | });
  95  | 
  96  | test("price comparison keeps the latest product search", async () => {
  97  |   const c = await shop();
  98  |   for (const product of c.products) await call("productSupplierSave", { product: product.id, supplier: c.supplier.id, code: "", price: 1000, leadDays: 1, primary: true });
  99  |   await nav("Закупки");
  100 |   await page.getByRole("tab", { name: "Сравнение цен", exact: true }).click();
  101 |   await hold("priceCompare", "search", "PASS5-A");
  102 |   const search = page.locator(".purchasing-page input").first();
  103 |   await search.fill("PASS5-A");
  104 |   await waiting();
  105 |   await search.fill("PASS5-B");
  106 |   await expect(page.getByRole("row").filter({ hasText: "PASS5-B" })).toBeVisible();
  107 |   await expect(page.getByRole("row").filter({ hasText: "PASS5-A" })).toHaveCount(0);
  108 |   await release();
  109 |   await expect(page.getByRole("row").filter({ hasText: "PASS5-B" })).toBeVisible();
  110 |   await expect(page.getByRole("row").filter({ hasText: "PASS5-A" })).toHaveCount(0);
  111 | });
  112 | 
  113 | test("document journal keeps its latest document kind", async () => {
  114 |   const input = { customer: "Pass5 customer", lines: [{ sku: "P5", name: "Item", qty: 1000, price: 1234 }] };
  115 |   await call("docCreate", { source: { kind: "offer", data: input }, lang: "ru" });
  116 |   await call("docCreate", { source: { kind: "invoice", data: input }, lang: "ru" });
  117 |   await nav("Документы");
  118 |   await page.getByRole("tab", { name: "Журнал", exact: true }).click();
  119 |   await hold("docJournal", "kind", "offer");
  120 |   await page.getByLabel("Вид", { exact: true }).selectOption("offer");
  121 |   await waiting();
  122 |   await page.getByLabel("Вид", { exact: true }).selectOption("invoice");
  123 |   await expect(page.getByRole("row").filter({ hasText: "IV-" })).toBeVisible();
  124 |   await expect(page.getByRole("row").filter({ hasText: "OF-" })).toHaveCount(0);
  125 |   await release();
  126 |   await expect(page.getByRole("row").filter({ hasText: "IV-" })).toBeVisible();
  127 |   await expect(page.getByRole("row").filter({ hasText: "OF-" })).toHaveCount(0);
  128 | });
  129 | 
  130 | test("document source picker keeps the selected posted kind", async () => {
  131 |   const c = await shop();
  132 |   for (const kind of ["receipt", "sale"]) await call("post", { id: randomUUID(), kind, store: c.store.id, lines: [{ product: c.products[0].id, qty: 1000 }] });
  133 |   await nav("Документы");
  134 |   await hold("docSources", "kind", "receipt");
  135 |   const filter = page.locator("select").filter({ has: page.locator('option[value="receipt"]') });
  136 |   await filter.selectOption("receipt");
  137 |   await waiting();
  138 |   await filter.selectOption("sale");
  139 |   await expect(page.locator(".pick-list")).toContainText("Продажа");
  140 |   await expect(page.locator(".pick-list")).not.toContainText("Поступление");
  141 |   await release();
  142 |   await expect(page.locator(".pick-list")).toContainText("Продажа");
  143 |   await expect(page.locator(".pick-list")).not.toContainText("Поступление");
  144 | });
  145 | 
```