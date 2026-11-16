# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: documents.spec.ts >> documents: changing the language immediately invalidates an issued preview and export target
- Location: test\ui\documents.spec.ts:345:1

# Error details

```
Error: expect(locator).toContainText(expected) failed

Locator: getByRole('region', { name: 'Предпросмотр' })
Expected substring: "Goods receipt"
Received string:    "ТОВ «Ромашка»Київ, вул. Тестова 1Налоговый / регистрационный номер: 12345678+380 44 111 22 33Приходная накладная№ RC-2026-0001 · 16.10.2026ПолучательЦентрКиев, Крещатик 1№АртикулНаименованиеЕд.Кол-воЦенаСумма1T-1Чай чёрный крупнолистовойшт510,00 грн.50,00 грн.Итого50,00 грн.ПринялОтправилДякуємо за співпрацюДокумент сформирован в программе StoreFlow Business Manager для внутреннего учёта. Он не заменяет первичные, налоговые и фискальные документы: соответствие требованиям законодательства (налоговые накладные, РРО/ПРРО, НДС) нужно проверять отдельно."
Timeout: 5000ms

Call log:
  - Expect "toContainText" getByRole('region', { name: 'Предпросмотр' }) with timeout 5000ms
  - waiting for getByRole('region', { name: 'Предпросмотр' })
    14 × locator resolved to <section class="panel doc-preview" aria-label="Предпросмотр">…</section>
       - unexpected value "ТОВ «Ромашка»Київ, вул. Тестова 1Налоговый / регистрационный номер: 12345678+380 44 111 22 33Приходная накладная№ RC-2026-0001 · 16.10.2026ПолучательЦентрКиев, Крещатик 1№АртикулНаименованиеЕд.Кол-воЦенаСумма1T-1Чай чёрный крупнолистовойшт510,00 грн.50,00 грн.Итого50,00 грн.ПринялОтправилДякуємо за співпрацюДокумент сформирован в программе StoreFlow Business Manager для внутреннего учёта. Он не заменяет первичные, налоговые и фискальные документы: соответствие требованиям законодательства (налоговые накладные, РРО/ПРРО, НДС) нужно проверять отдельно."

```

```yaml
- region "Предпросмотр":
  - strong: ТОВ «Ромашка»
  - text: "Київ, вул. Тестова 1 Налоговый / регистрационный номер: 12345678 +380 44 111 22 33"
  - heading "Приходная накладная" [level=1]
  - text: № RC-2026-0001 · 16.10.2026
  - heading "Получатель" [level=2]
  - paragraph: Центр Киев, Крещатик 1
  - table:
    - rowgroup:
      - row "№ Артикул Наименование Ед. Кол-во Цена Сумма":
        - columnheader "№"
        - columnheader "Артикул"
        - columnheader "Наименование"
        - columnheader "Ед."
        - columnheader "Кол-во"
        - columnheader "Цена"
        - columnheader "Сумма"
    - rowgroup:
      - row "1 T-1 Чай чёрный крупнолистовой шт 5 10,00 грн. 50,00 грн.":
        - cell "1"
        - cell "T-1"
        - cell "Чай чёрный крупнолистовой"
        - cell "шт"
        - cell "5"
        - cell "10,00 грн."
        - cell "50,00 грн."
    - rowgroup:
      - row "Итого 50,00 грн.":
        - cell
        - cell
        - cell "Итого"
        - cell
        - cell
        - cell
        - cell "50,00 грн."
  - text: Принял Отправил
  - paragraph: Дякуємо за співпрацю
  - paragraph: "Документ сформирован в программе StoreFlow Business Manager для внутреннего учёта. Он не заменяет первичные, налоговые и фискальные документы: соответствие требованиям законодательства (налоговые накладные, РРО/ПРРО, НДС) нужно проверять отдельно."
```

# Test source

```ts
  262 |   expect(labels.pages).toHaveLength(3);
  263 |   expect(labels.sizes[0].width).toBeCloseTo(mm(58), 0);
  264 |   expect(labels.sizes[0].height).toBeCloseTo(mm(40), 0);
  265 | });
  266 | 
  267 | test("PDF: a draft cannot be printed until the document is issued", async () => {
  268 |   const c = await shop();
  269 |   await call("post", {
  270 |     id: crypto.randomUUID(),
  271 |     kind: "receipt",
  272 |     store: c.store.id,
  273 |     lines: [{ product: c.tea.id, qty: 5000 }],
  274 |   });
  275 |   const snapshot = await call<{ documents: { id: string }[] }>("snapshot", {});
  276 |   const id = snapshot.documents[0].id;
  277 |   await mockDialogs(path.join(dir, "x.pdf"));
  278 |   await expect(
  279 |     call("docPdf", { source: { kind: "posted", id }, lang: "ru" }),
  280 |   ).rejects.toThrow(/Сначала сформируйте/);
  281 |   expect(fs.existsSync(path.join(dir, "x.pdf"))).toBe(false);
  282 |   const issued = await call<{ model: { number: string }; journalId: string }>(
  283 |     "docCreate",
  284 |     { source: { kind: "posted", id }, lang: "uk" },
  285 |   );
  286 |   await call("docPdf", {
  287 |     source: { kind: "journal", id: issued.journalId },
  288 |     lang: "uk",
  289 |   });
  290 |   const text = (await readPdf(path.join(dir, "x.pdf"))).pages[0];
  291 |   expect(text).toContain("Прибуткова накладна");
  292 |   expect(text).toContain(issued.model.number);
  293 |   expect(text).toContain("Стор. 1 / 1");
  294 |   expect(text).not.toContain("ЧЕРНЕТКА");
  295 | });
  296 | 
  297 | test("documents: preview a receipt, issue it with a number, save PDF and XLSX", async () => {
  298 |   const c = await shop();
  299 |   await call("post", {
  300 |     id: crypto.randomUUID(),
  301 |     kind: "receipt",
  302 |     store: c.store.id,
  303 |     lines: [{ product: c.tea.id, qty: 5000 }],
  304 |   });
  305 |   await nav("Документы");
  306 |   const preview = page.getByRole("region", { name: "Предпросмотр" });
  307 |   await expect(preview).toContainText("Заполните поля слева");
  308 |   await page.getByRole("radio", { name: /Поступление/ }).check();
  309 |   await expect(preview).toContainText("Приходная накладная");
  310 |   await expect(preview).toContainText("ЧЕРНОВИК");
  311 |   await expect(
  312 |     page.getByRole("button", { name: "Сохранить PDF" }),
  313 |   ).toBeDisabled();
  314 |   await expect(
  315 |     page.getByText("Черновик: номер будет присвоен при формировании"),
  316 |   ).toBeVisible();
  317 |   await page.getByRole("button", { name: "Сформировать документ" }).click();
  318 |   await expect(preview).toContainText(/RC-\d{4}-0001/);
  319 |   await expect(preview).not.toContainText("ЧЕРНОВИК");
  320 |   // в списке документ отмечен номером, повторно формировать его нельзя
  321 |   await expect(page.locator(".pick-list")).toContainText("RC-");
  322 |   await expect(
  323 |     page.getByRole("button", { name: "Сформировать документ" }),
  324 |   ).toBeDisabled();
  325 |   const pdf = path.join(dir, "накладная.pdf");
  326 |   await mockDialogs(pdf);
  327 |   await page.getByRole("button", { name: "Сохранить PDF" }).click();
  328 |   await expect.poll(() => fs.existsSync(pdf)).toBe(true);
  329 |   const text = (await readPdf(pdf)).pages[0];
  330 |   expect(text).toContain("Приходная накладная");
  331 |   expect(text).toMatch(/RC-\d{4}-0001/);
  332 |   expect(text).toContain("Чай чёрный крупнолистовой");
  333 |   const xlsx = path.join(dir, "накладная.xlsx");
  334 |   await mockDialogs(xlsx);
  335 |   await page.getByRole("button", { name: "Сохранить XLSX" }).click();
  336 |   await expect.poll(() => fs.existsSync(xlsx)).toBe(true);
  337 |   const book = new ExcelJS.Workbook();
  338 |   await book.xlsx.readFile(xlsx);
  339 |   const values: unknown[] = [];
  340 |   book.worksheets[0].eachRow((r) => values.push(...(r.values as unknown[])));
  341 |   expect(values).toContain("T-1");
  342 |   expect(values).toContain(50);
  343 | });
  344 | 
  345 | test("documents: changing the language immediately invalidates an issued preview and export target", async () => {
  346 |   const c = await shop();
  347 |   await call("post", { id: crypto.randomUUID(), kind: "receipt", store: c.store.id,
  348 |     lines: [{ product: c.tea.id, qty: 5000 }] });
  349 |   await nav("Документы");
  350 |   await page.getByRole("radio", { name: /Поступление/ }).check();
  351 |   const preview = page.getByRole("region", { name: "Предпросмотр" });
  352 |   await expect(preview).toContainText("ЧЕРНОВИК");
  353 |   await page.getByRole("button", { name: "Сформировать документ" }).click();
  354 |   const save = page.getByRole("button", { name: "Сохранить PDF" });
  355 |   await expect(save).toBeEnabled();
  356 |   await page.clock.install();
  357 |   await page.clock.pauseAt(new Date());
  358 |   await page.getByLabel("Язык документа", { exact: true }).selectOption("en");
  359 |   await expect(save).toBeDisabled();
  360 |   await expect(preview).not.toContainText("Приходная накладная");
  361 |   await page.clock.runFor(400);
> 362 |   await expect(preview).toContainText("Goods receipt");
      |                         ^ Error: expect(locator).toContainText(expected) failed
  363 |   // The changed document is a fresh draft and must be issued before export.
  364 |   await expect(save).toBeDisabled();
  365 |   await expect(page.getByRole("button", { name: "Сформировать документ" })).toBeEnabled();
  366 | });
  367 | 
  368 | test("documents: a commercial offer is built with the product search, numbered and kept in the journal", async () => {
  369 |   await shop();
  370 |   await nav("Документы");
  371 |   await page.getByLabel("Вид документа", { exact: true }).selectOption("offer");
  372 |   const preview = page.getByRole("region", { name: "Предпросмотр" });
  373 |   await page.getByLabel("Покупатель", { exact: true }).fill("ТОВ «Клієнт»");
  374 |   await page
  375 |     .getByLabel("Реквизиты покупателя (по одной строке)")
  376 |     .fill("Одеса\nЄДРПОУ 1");
  377 |   // без позиций документа ещё нет
  378 |   await expect(preview).toContainText("Заполните поля слева");
  379 |   await page
  380 |     .getByLabel("Добавить товар: название, артикул или штрихкод")
  381 |     .fill("T-1");
  382 |   await page.getByRole("button", { name: /T-1.*Чай/ }).click();
  383 |   await page.getByLabel("Кол-во: T-1").fill("2,5");
  384 |   // 2,5 × 20,00 = 50,00
  385 |   await expect(preview).toContainText("ТОВ «Клієнт»");
  386 |   await expect(preview).toContainText("50,00");
  387 |   await page.getByRole("button", { name: "Сформировать документ" }).click();
  388 |   await expect(preview).toContainText(/OF-\d{4}-0001/);
  389 |   await page.getByRole("tab", { name: "Журнал", exact: true }).click();
  390 |   const row = page.getByRole("row", { name: /OF-\d{4}-0001/ });
  391 |   await expect(row).toContainText("Коммерческое предложение");
  392 |   await expect(row).toContainText("выдан");
  393 |   await row.getByRole("button", { name: "Открыть" }).click();
  394 |   const dialog = page.getByRole("dialog", { name: "Коммерческое предложение" });
  395 |   await expect(dialog).toContainText("ТОВ «Клієнт»");
  396 |   await dialog.getByRole("button", { name: "×" }).click();
  397 |   await row.getByRole("button", { name: /^Отменить/ }).click();
  398 |   await confirmDialog();
  399 |   const cancelled = page.getByRole("row", { name: /OF-\d{4}-0001/ });
  400 |   await expect(cancelled).toContainText("отменён");
  401 |   await expect(
  402 |     cancelled.getByRole("button", { name: /^Отменить/ }),
  403 |   ).toHaveCount(0);
  404 | });
  405 | 
  406 | test("documents: the company profile and logo reach the preview and the PDF", async () => {
  407 |   await shop();
  408 |   await call("companySave", {
  409 |     name: "",
  410 |     legalName: "",
  411 |     taxId: "",
  412 |     address: "",
  413 |     phone: "",
  414 |     email: "",
  415 |     site: "",
  416 |     bank: "",
  417 |     account: "",
  418 |     footer: "",
  419 |   });
  420 |   await nav("Документы");
  421 |   await page
  422 |     .getByRole("tab", { name: "Профиль компании", exact: true })
  423 |     .click();
  424 |   await page.getByLabel("Название", { exact: true }).fill("Тест-Фирма");
  425 |   await page.getByLabel("Адрес", { exact: true }).fill("Львов, пл. Рынок 1");
  426 |   const logo = path.join(dir, "logo.png");
  427 |   fs.writeFileSync(logo, PNG);
  428 |   await mockDialogs(undefined, logo);
  429 |   await page.getByRole("button", { name: "Выбрать логотип" }).click();
  430 |   await expect(page.locator("img.logo-preview")).toBeVisible();
  431 |   await page.getByRole("button", { name: "Сохранить профиль" }).click();
  432 |   await page.getByRole("tab", { name: "Сформировать", exact: true }).click();
  433 |   await page
  434 |     .getByLabel("Вид документа", { exact: true })
  435 |     .selectOption("priceList");
  436 |   const preview = page.getByRole("region", { name: "Предпросмотр" });
  437 |   await expect(preview).toContainText("Тест-Фирма");
  438 |   await expect(preview).toContainText("Львов, пл. Рынок 1");
  439 |   await expect(preview.locator("img.sfd-logo")).toBeVisible();
  440 |   const pdf = path.join(dir, "прайс.pdf");
  441 |   await mockDialogs(pdf);
  442 |   await page.getByRole("button", { name: "Сохранить PDF" }).click();
  443 |   await expect.poll(() => fs.existsSync(pdf)).toBe(true);
  444 |   const text = (await readPdf(pdf)).pages[0];
  445 |   expect(text).toContain("Тест-Фирма");
  446 |   expect(text).toContain("Прайс-лист");
  447 |   expect(text).toContain("Чай чёрный крупнолистовой");
  448 |   // убрать логотип
  449 |   await page
  450 |     .getByRole("tab", { name: "Профиль компании", exact: true })
  451 |     .click();
  452 |   await page.getByRole("button", { name: "Убрать логотип" }).click();
  453 |   await expect(page.locator("img.logo-preview")).toHaveCount(0);
  454 | });
  455 | 
  456 | test("documents: price list filters and price tags with a product search", async () => {
  457 |   await shop();
  458 |   await nav("Документы");
  459 |   await page
  460 |     .getByLabel("Вид документа", { exact: true })
  461 |     .selectOption("priceList");
  462 |   const preview = page.getByRole("region", { name: "Предпросмотр" });
```