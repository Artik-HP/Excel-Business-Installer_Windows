# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: request-races.spec.ts >> document source picker keeps the selected posted kind
- Location: test\ui\request-races.spec.ts:130:1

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
  92  |   await expect(page.getByRole("row").filter({ hasText: cancelled.order.number })).toBeVisible();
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
> 142 |   await expect(page.locator(".pick-list")).toContainText("Продажа");
      |                                            ^ Error: expect(locator).toContainText(expected) failed
  143 |   await expect(page.locator(".pick-list")).not.toContainText("Поступление");
  144 | });
  145 | 
```