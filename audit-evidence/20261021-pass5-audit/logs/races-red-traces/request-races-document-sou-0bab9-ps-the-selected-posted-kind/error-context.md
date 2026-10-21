# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: request-races.spec.ts >> document source picker keeps the selected posted kind
- Location: test\ui\request-races.spec.ts:126:1

# Error details

```
Error: expect(locator).toContainText(expected) failed

Locator: locator('.pick-list')
Expected substring: "Продажа"
Received string:    "Поступление21.10.2026 · Pass5 store · 10,00 грн."
Timeout: 5000ms

Call log:
  - Expect "toContainText" locator('.pick-list') with timeout 5000ms
  - waiting for locator('.pick-list')
    14 × locator resolved to <ul class="pick-list">…</ul>
       - unexpected value "Поступление21.10.2026 · Pass5 store · 10,00 грн."

```

```yaml
- list:
  - listitem:
    - radio "Поступление 21.10.2026 Pass5 store"
    - strong: Поступление
    - text: 21.10.2026 · Pass5 store · 10,00 грн.
```

# Test source

```ts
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
  120 |   await expect(page.getByRole("row").filter({ hasText: "INV-" })).toBeVisible();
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
> 137 |   await expect(page.locator(".pick-list")).toContainText("Продажа");
      |                                            ^ Error: expect(locator).toContainText(expected) failed
  138 |   await expect(page.locator(".pick-list")).not.toContainText("Поступление");
  139 | });
  140 | 
```