# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: audit-ui.spec.ts >> U02 incomplete grouped product rows reach diagnostics
- Location: excel-audit\20261017-200935\audit-ui.spec.ts:29:1

# Error details

```
Error: expect(locator).toContainText(expected) failed

Locator: getByRole('dialog', { name: 'Торговые таблицы', exact: true }).getByTestId('trade-quality')
Expected substring: "Проверено строк: 3"
Received string:    "Проверено строк: 1 · Замечаний: 0Повторный снимок: 0 · Отрицательное значение: 0 · Ошибка значения: 0 · Нет идентификатора: 0Выбрать строки этой страницыСнять выборВыбратьФайлСтрока исходникаАртикул / SKUМагазин / складСтолбецЗначениеПричинаНазад1 / 1ВперёдИсключить выбранные строки (0)"
Timeout: 2500ms

Call log:
  - Expect "toContainText" getByRole('dialog', { name: 'Торговые таблицы', exact: true }).getByTestId('trade-quality') with timeout 2500ms
  - waiting for getByRole('dialog', { name: 'Торговые таблицы', exact: true }).getByTestId('trade-quality')
    9 × locator resolved to <section data-testid="trade-quality">…</section>
      - unexpected value "Проверено строк: 1 · Замечаний: 0Повторный снимок: 0 · Отрицательное значение: 0 · Ошибка значения: 0 · Нет идентификатора: 0Выбрать строки этой страницыСнять выборВыбратьФайлСтрока исходникаАртикул / SKUМагазин / складСтолбецЗначениеПричинаНазад1 / 1ВперёдИсключить выбранные строки (0)"

```

```yaml
- paragraph: "Проверено строк: 1 · Замечаний: 0"
- paragraph: "Повторный снимок: 0 · Отрицательное значение: 0 · Ошибка значения: 0 · Нет идентификатора: 0"
- button "Выбрать строки этой страницы"
- button "Снять выбор"
- table:
  - rowgroup:
    - row "Выбрать Файл Строка исходника Артикул / SKU Магазин / склад Столбец Значение Причина":
      - columnheader "Выбрать"
      - columnheader "Файл"
      - columnheader "Строка исходника"
      - columnheader "Артикул / SKU"
      - columnheader "Магазин / склад"
      - columnheader "Столбец"
      - columnheader "Значение"
      - columnheader "Причина"
  - rowgroup
- button "Назад" [disabled]
- text: 1 / 1
- button "Вперёд" [disabled]
- button "Исключить выбранные строки (0)" [disabled]
```

# Test source

```ts
  1  | import {test,expect,_electron,type ElectronApplication,type Page} from "@playwright/test";
  2  | import fs from "node:fs";
  3  | import path from "node:path";
  4  | import os from "node:os";
  5  | let app:ElectronApplication,page:Page,root:string;
  6  | const evidence=process.env.STOREFLOW_EXCEL_AUDIT_DIR!;
  7  | test.beforeEach(async()=>{
  8  |   root=fs.mkdtempSync(path.join(os.tmpdir(),"sf-excel-independent-ui-"));
  9  |   const env={...process.env,STOREFLOW_TEST_DATA:path.join(root,"data")};delete env.ELECTRON_RUN_AS_NODE;
  10 |   app=await _electron.launch({executablePath:process.env.STOREFLOW_PACKAGED_EXE,args:["--verify"],env});
  11 |   page=await app.firstWindow();await expect(page.getByRole("heading",{name:"Главная",exact:true})).toBeVisible();
  12 | });
  13 | test.afterEach(async()=>{await app?.close();const real=fs.realpathSync(root),temp=fs.realpathSync(os.tmpdir());if(!real.startsWith(temp+path.sep)||!path.basename(real).startsWith("sf-excel-independent-ui-"))throw new Error("Unexpected cleanup path");fs.rmSync(real,{recursive:true,force:true});});
  14 | async function open(name:string){
  15 |   const source=path.join(root,name);fs.copyFileSync(path.join(evidence,"fixtures",name),source);
  16 |   await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},source);
  17 |   await page.locator("nav").getByRole("button",{name:"Excel",exact:true}).click();
  18 |   await page.getByRole("button",{name:"Торговые таблицы",exact:true}).click();
  19 |   const modal=page.getByRole("dialog",{name:"Торговые таблицы",exact:true});
  20 |   await modal.getByRole("button",{name:"Открыть торговые файлы",exact:true}).click();
  21 |   return modal;
  22 | }
  23 | test("U01 date/time survives the actual trading import screen",async()=>{
  24 |   const modal=await open("datetime.xlsx");
  25 |   await expect(modal.locator("table")).toContainText("2026-10-17");
  26 |   await page.screenshot({path:path.join(evidence,"U01-datetime.png"),fullPage:true});
  27 |   await expect(modal.locator("table")).toContainText("15:30:45");
  28 | });
  29 | test("U02 incomplete grouped product rows reach diagnostics",async()=>{
  30 |   const modal=await open("grouped-incomplete.xlsx");
  31 |   await modal.getByRole("tab",{name:"Проверка данных",exact:true}).click();
  32 |   await modal.getByRole("button",{name:"Проверить данные",exact:true}).click();
  33 |   await expect(modal.getByTestId("trade-quality")).toBeVisible();
  34 |   await page.screenshot({path:path.join(evidence,"U02-grouped.png"),fullPage:true});
> 35 |   await expect(modal.getByTestId("trade-quality")).toContainText("Проверено строк: 3");
     |                                                    ^ Error: expect(locator).toContainText(expected) failed
  36 | });
  37 | test("U03 computed numeric column keeps a numeric native type",async()=>{
  38 |   const modal=await open("computed.xlsx");
  39 |   await modal.getByLabel("Операция со столбцом",{exact:true}).selectOption("calculate");
  40 |   await modal.getByLabel("Новое имя",{exact:true}).fill("Computed");
  41 |   await modal.getByLabel("Выражение",{exact:true}).fill("[Stock] * 0");
  42 |   await modal.getByRole("button",{name:"Изменить рабочую копию",exact:true}).click();
  43 |   await expect(modal.locator("table")).toContainText("Computed");
  44 |   await page.screenshot({path:path.join(evidence,"U03-computed.png"),fullPage:true});
  45 |   await expect(modal.locator("thead")).toContainText("Computed · number");
  46 | });
  47 | test("U04 renaming a hidden column keeps it hidden",async()=>{
  48 |   const modal=await open("hidden.xlsx");
  49 |   await modal.getByLabel("Столбец",{exact:true}).selectOption("Stock");
  50 |   await modal.getByLabel("Операция со столбцом",{exact:true}).selectOption("hide");
  51 |   await modal.getByRole("button",{name:"Изменить рабочую копию",exact:true}).click();
  52 |   await expect(modal.locator("thead")).not.toContainText("Stock");
  53 |   await modal.getByLabel("Операция со столбцом",{exact:true}).selectOption("rename");
  54 |   await modal.getByLabel("Новое имя",{exact:true}).fill("Qty");
  55 |   await modal.getByRole("button",{name:"Изменить рабочую копию",exact:true}).click();
  56 |   await page.screenshot({path:path.join(evidence,"U04-hidden.png"),fullPage:true});
  57 |   await expect(modal.locator("thead")).not.toContainText("Qty");
  58 | });
  59 | 
```