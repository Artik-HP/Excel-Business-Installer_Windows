# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: assistant.spec.ts >> assistant: a request becomes a plan with a preview and a file with real numbers
- Location: test\ui\assistant.spec.ts:117:1

# Error details

```
Test timeout of 60000ms exceeded while running "beforeEach" hook.
```

```
Error: expect(locator).toBeVisible() failed

Locator: getByRole('heading', { name: 'Главная', exact: true })
Expected: visible
Error: Target page, context or browser has been closed

Call log:
  - Expect "toBeVisible" getByRole('heading', { name: 'Главная', exact: true }) with timeout 5000ms
  - waiting for getByRole('heading', { name: 'Главная', exact: true })

```

# Test source

```ts
  1   | import {
  2   |   test,
  3   |   expect,
  4   |   _electron,
  5   |   type ElectronApplication,
  6   |   type Page,
  7   | } from "@playwright/test";
  8   | import ExcelJS from "exceljs";
  9   | import fs from "node:fs";
  10  | import os from "node:os";
  11  | import path from "node:path";
  12  | import type { Product, Store, Supplier } from "../../src/shared/contracts";
  13  | import type { PurchaseOrderRow } from "../../src/shared/purchasing";
  14  | 
  15  | // Помощник в реальном окне: запрос → план → предпросмотр → файл Excel; меняющий шаг только после
  16  | // подтверждения; примеры из задания; непонятный запрос ничего не делает; английский интерфейс.
  17  | let app: ElectronApplication;
  18  | let page: Page;
  19  | let dir: string;
  20  | test.beforeEach(async () => {
  21  |   dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-as-"));
  22  |   const env: Record<string, string> = {
  23  |     ...Object.fromEntries(
  24  |       Object.entries(process.env).filter(
  25  |         (entry): entry is [string, string] => entry[1] !== undefined,
  26  |       ),
  27  |     ),
  28  |     STOREFLOW_TEST_DATA: dir,
  29  |   };
  30  |   delete env.ELECTRON_RUN_AS_NODE;
  31  |   app = await _electron.launch({
  32  |     args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
  33  |     executablePath: process.env.STOREFLOW_PACKAGED_EXE,
  34  |     env,
  35  |   });
  36  |   page = await app.firstWindow();
  37  |   await expect(
  38  |     page.getByRole("heading", { name: "Главная", exact: true }),
> 39  |   ).toBeVisible();
      |     ^ Error: expect(locator).toBeVisible() failed
  40  | });
  41  | test.afterEach(async () => {
  42  |   await app?.close();
  43  |   if (dir) fs.rmSync(dir, { recursive: true, force: true });
  44  | });
  45  | 
  46  | const nav = (name: string) =>
  47  |   page.locator("nav").getByRole("button", { name, exact: true }).click();
  48  | const call = <T>(action: string, input: unknown) =>
  49  |   page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [
  50  |     action,
  51  |     input,
  52  |   ] as const);
  53  | const confirmDialog = () =>
  54  |   page
  55  |     .getByRole("dialog", { name: "Подтверждение" })
  56  |     .getByRole("button", { name: "Подтверждение" })
  57  |     .click();
  58  | async function mockSave(file: string) {
  59  |   await app.evaluate(
  60  |     ({ dialog }, file) => {
  61  |       dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  62  |       dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  63  |       dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  64  |     },
  65  |     file,
  66  |   );
  67  | }
  68  | const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  69  | 
  70  | /** Чай: поступило 40, продано 38 → осталось 2 (минимум 5); Кофе: 3 штуки, продаж нет. */
  71  | async function shop() {
  72  |   const store = await call<Store>("storeSave", {
  73  |     name: "Центр",
  74  |     address: "",
  75  |     contact: "",
  76  |     active: true,
  77  |   });
  78  |   const alpha = await call<Supplier>("supplierSave", { name: "Альфа", contact: "" });
  79  |   const tea = await call<Product>("productSave", {
  80  |     sku: "T-1",
  81  |     name: "Чай чёрный",
  82  |     category: "Чай",
  83  |     cost: 1000,
  84  |     price: 2000,
  85  |     minimum: 5000,
  86  |     supplier: alpha.id,
  87  |   });
  88  |   const coffee = await call<Product>("productSave", {
  89  |     sku: "C-1",
  90  |     name: "Кофе зерновой",
  91  |     category: "Кофе",
  92  |     cost: 3000,
  93  |     price: 5000,
  94  |     supplier: alpha.id,
  95  |   });
  96  |   const post = (kind: string, product: string, qty: number, days: number) =>
  97  |     call("post", {
  98  |       id: crypto.randomUUID(),
  99  |       kind,
  100 |       store: store.id,
  101 |       created: daysAgo(days),
  102 |       lines: [{ product, qty }],
  103 |     });
  104 |   await post("receipt", tea.id, 40000, 25);
  105 |   await post("sale", tea.id, 20000, 20);
  106 |   await post("sale", tea.id, 10000, 10);
  107 |   await post("sale", tea.id, 8000, 3);
  108 |   await post("receipt", coffee.id, 3000, 40);
  109 |   return { store, alpha, tea, coffee };
  110 | }
  111 | const ask = async (text: string) => {
  112 |   await page.getByLabel("Что нужно сделать").fill(text);
  113 |   await page.getByRole("button", { name: "Составить план" }).click();
  114 | };
  115 | const plan = () => page.getByRole("region", { name: "План", exact: true });
  116 | 
  117 | test("assistant: a request becomes a plan with a preview and a file with real numbers", async () => {
  118 |   await shop();
  119 |   await nav("AI-помощник");
  120 |   await expect(page.getByRole("heading", { name: "AI-помощник", exact: true })).toBeVisible();
  121 |   await ask("Покажи товары, которых осталось меньше пяти");
  122 |   await expect(plan().getByRole("heading", { name: "Товары с малым остатком" })).toBeVisible();
  123 |   await expect(plan().getByText("Разобрано локальными правилами")).toBeVisible();
  124 |   // «Я понял так»: параметры видны до любого действия
  125 |   await expect(plan().locator(".as-params")).toContainText("меньше 5");
  126 |   await expect(plan().locator(".as-params")).toContainText("все точки");
  127 |   const rows = plan().getByRole("row");
  128 |   await expect(rows.filter({ hasText: "Чай чёрный" })).toContainText("T-1");
  129 |   await expect(rows.filter({ hasText: "Кофе зерновой" })).toBeVisible();
  130 | 
  131 |   const out = path.join(dir, "остатки.xlsx");
  132 |   await mockSave(out);
  133 |   await plan()
  134 |     .getByRole("button", { name: "Сохранить: Сохранить таблицу в файл Excel" })
  135 |     .click();
  136 |   await expect(page.getByText(`Сохранено: ${out}`)).toBeVisible();
  137 |   const wb = new ExcelJS.Workbook();
  138 |   await wb.xlsx.readFile(out);
  139 |   const sheet = wb.worksheets[0];
```