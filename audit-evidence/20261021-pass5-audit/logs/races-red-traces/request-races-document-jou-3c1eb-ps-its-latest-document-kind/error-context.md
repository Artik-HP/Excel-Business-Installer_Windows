# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: request-races.spec.ts >> document journal keeps its latest document kind
- Location: test\ui\request-races.spec.ts:110:1

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByRole('row').filter({ hasText: 'INV-' })
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByRole('row').filter({ hasText: 'INV-' }) with timeout 5000ms
  - waiting for getByRole('row').filter({ hasText: 'INV-' })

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
  - text: StoreFlow Документы
  - combobox "Магазин":
    - option "Вся сеть" [selected]
  - button "Тема"
  - button "Уведомления"
- main:
  - paragraph: Вся сеть / Рабочая база
  - heading "Документы" [level=1]
  - searchbox "Поиск по названию, SKU, штрихкоду"
  - status:
    - text: Загрузка…
    - button "Отмена"
  - paragraph: "Печатные формы: накладные и акты, заказ поставщику, коммерческое предложение, счёт, прайс-лист, ценники и отчёты. Любой документ можно посмотреть на экране и сохранить в PDF или XLSX."
  - tablist:
    - tab "Сформировать"
    - tab "Журнал" [selected]
    - tab "Профиль компании"
  - paragraph: "Документ в журнале — неизменяемый снимок: правки товаров и реквизитов его не меняют."
  - text: Вид
  - combobox "Вид":
    - option "все операции"
    - option "Поступление"
    - option "Продажа"
    - option "Возврат продажи"
    - option "Списание"
    - option "Возврат поставщику"
    - option "Инвентаризация"
    - option "Перемещение"
    - option "Коммерческое предложение"
    - option "Счёт на оплату" [selected]
  - table:
    - rowgroup:
      - row "Номер Документ Дата Статус":
        - columnheader "Номер"
        - columnheader "Документ"
        - columnheader "Дата"
        - columnheader "Статус"
        - columnheader
    - rowgroup:
      - 'row "IV-2026-0001 Счёт на оплату 21.10.2026, 08:09:55 выдан Открыть Сохранить PDF: IV-2026-0001 Сохранить XLSX: IV-2026-0001 Отменить: IV-2026-0001"':
        - cell "IV-2026-0001":
          - code: IV-2026-0001
        - cell "Счёт на оплату"
        - cell "21.10.2026, 08:09:55"
        - cell "выдан"
        - 'cell "Открыть Сохранить PDF: IV-2026-0001 Сохранить XLSX: IV-2026-0001 Отменить: IV-2026-0001"':
          - button "Открыть" [disabled]
          - 'button "Сохранить PDF: IV-2026-0001" [disabled]': PDF
          - 'button "Сохранить XLSX: IV-2026-0001" [disabled]': XLSX
          - 'button "Отменить: IV-2026-0001" [disabled]': Отменить
  - paragraph: Документы формируются для внутреннего учёта и не заменяют первичные, налоговые и фискальные документы.
```

# Test source

```ts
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
  72  |   await release();
  73  |   await expect(page.getByRole("row").filter({ hasText: "PASS5-B" })).toBeVisible();
  74  |   await expect(page.getByRole("row").filter({ hasText: "PASS5-A" })).toHaveCount(0);
  75  | });
  76  | 
  77  | test("supplier orders keep the latest status filter after an older reply arrives", async () => {
  78  |   const c = await shop();
  79  |   const draft = await call<PurchaseDetail>("purchaseSave", { store: c.store.id, supplier: c.supplier.id, lines: [{ product: c.products[0].id, qty: 1000 }] });
  80  |   const cancelled = await call<PurchaseDetail>("purchaseSave", { store: c.store.id, supplier: c.supplier.id, lines: [{ product: c.products[1].id, qty: 1000 }] });
  81  |   await call("purchaseCancel", { id: cancelled.order.id });
  82  |   await nav("Закупки");
  83  |   await hold("purchases", "status", "draft");
  84  |   await page.getByRole("tab", { name: "Заказы поставщикам", exact: true }).click();
  85  |   await page.getByLabel("Статус", { exact: true }).selectOption("draft");
  86  |   await waiting();
  87  |   await page.getByLabel("Статус", { exact: true }).selectOption("cancelled");
  88  |   await expect(page.getByRole("row").filter({ hasText: cancelled.order.number })).toBeVisible();
  89  |   await release();
  90  |   await expect(page.getByRole("row").filter({ hasText: cancelled.order.number })).toBeVisible();
  91  |   await expect(page.getByRole("row").filter({ hasText: draft.order.number })).toHaveCount(0);
  92  | });
  93  | 
  94  | test("price comparison keeps the latest product search", async () => {
  95  |   const c = await shop();
  96  |   for (const product of c.products) await call("productSupplierSave", { product: product.id, supplier: c.supplier.id, code: "", price: 1000, leadDays: 1, primary: true });
  97  |   await nav("Закупки");
  98  |   await page.getByRole("tab", { name: "Сравнение цен", exact: true }).click();
  99  |   await hold("priceCompare", "search", "PASS5-A");
  100 |   const search = page.locator(".purchasing-page input").first();
  101 |   await search.fill("PASS5-A");
  102 |   await waiting();
  103 |   await search.fill("PASS5-B");
  104 |   await expect(page.getByRole("row").filter({ hasText: "PASS5-B" })).toBeVisible();
  105 |   await release();
  106 |   await expect(page.getByRole("row").filter({ hasText: "PASS5-B" })).toBeVisible();
  107 |   await expect(page.getByRole("row").filter({ hasText: "PASS5-A" })).toHaveCount(0);
  108 | });
  109 | 
  110 | test("document journal keeps its latest document kind", async () => {
  111 |   const input = { customer: "Pass5 customer", lines: [{ sku: "P5", name: "Item", qty: 1000, price: 1234 }] };
  112 |   await call("docCreate", { source: { kind: "offer", data: input }, lang: "ru" });
  113 |   await call("docCreate", { source: { kind: "invoice", data: input }, lang: "ru" });
  114 |   await nav("Документы");
  115 |   await page.getByRole("tab", { name: "Журнал", exact: true }).click();
  116 |   await hold("docJournal", "kind", "offer");
  117 |   await page.getByLabel("Вид", { exact: true }).selectOption("offer");
  118 |   await waiting();
  119 |   await page.getByLabel("Вид", { exact: true }).selectOption("invoice");
> 120 |   await expect(page.getByRole("row").filter({ hasText: "INV-" })).toBeVisible();
      |                                                                   ^ Error: expect(locator).toBeVisible() failed
  121 |   await release();
  122 |   await expect(page.getByRole("row").filter({ hasText: "INV-" })).toBeVisible();
  123 |   await expect(page.getByRole("row").filter({ hasText: "OF-" })).toHaveCount(0);
  124 | });
  125 | 
  126 | test("document source picker keeps the selected posted kind", async () => {
  127 |   const c = await shop();
  128 |   for (const kind of ["receipt", "sale"]) await call("post", { id: randomUUID(), kind, store: c.store.id, lines: [{ product: c.products[0].id, qty: 1000 }] });
  129 |   await nav("Документы");
  130 |   await hold("docSources", "kind", "receipt");
  131 |   const filter = page.locator("select").filter({ has: page.locator('option[value="receipt"]') });
  132 |   await filter.selectOption("receipt");
  133 |   await waiting();
  134 |   await filter.selectOption("sale");
  135 |   await expect(page.locator(".pick-list")).toContainText("Продажа");
  136 |   await release();
  137 |   await expect(page.locator(".pick-list")).toContainText("Продажа");
  138 |   await expect(page.locator(".pick-list")).not.toContainText("Поступление");
  139 | });
  140 | 
```