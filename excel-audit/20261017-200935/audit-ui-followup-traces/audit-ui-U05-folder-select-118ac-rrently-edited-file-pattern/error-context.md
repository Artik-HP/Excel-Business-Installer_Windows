# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: audit-ui.spec.ts >> U05 folder selection preserves a concurrently edited file pattern
- Location: excel-audit\20261017-200935\audit-ui.spec.ts:60:1

# Error details

```
Error: expect(locator).toHaveValue(expected) failed

Locator:  getByRole('dialog', { name: 'Новый сценарий', exact: true }).getByRole('group', { name: 'Когда', exact: true }).getByLabel('Маска файла', { exact: true })
Expected: "*.csv"
Received: "*.xlsx"
Timeout:  2500ms

Call log:
  - Expect "toHaveValue" getByRole('dialog', { name: 'Новый сценарий', exact: true }).getByRole('group', { name: 'Когда', exact: true }).getByLabel('Маска файла', { exact: true }) with timeout 2500ms
  - waiting for getByRole('dialog', { name: 'Новый сценарий', exact: true }).getByRole('group', { name: 'Когда', exact: true }).getByLabel('Маска файла', { exact: true })
    9 × locator resolved to <input maxlength="60" value="*.xlsx" aria-label="Маска файла"/>
      - unexpected value "*.xlsx"

```

```yaml
- textbox "Маска файла": "*.xlsx"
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
  35 |   await expect(modal.getByTestId("trade-quality")).toContainText("Проверено строк: 3");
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
  60 | test("U05 folder selection preserves a concurrently edited file pattern",async()=>{
  61 |   const inbox=path.join(root,"inbox");fs.mkdirSync(inbox);
  62 |   await page.locator("nav").getByRole("button",{name:"Автоматизация",exact:true}).click();
  63 |   await page.getByLabel("Из шаблона",{exact:true}).selectOption({label:"Прайс поставщика из папки"});
  64 |   const editor=page.getByRole("dialog",{name:"Новый сценарий",exact:true}),when=editor.getByRole("group",{name:"Когда",exact:true});
  65 |   await app.evaluate(({dialog},folder)=>{dialog.showOpenDialog=async()=>{await new Promise(r=>setTimeout(r,700));return{canceled:false,filePaths:[folder]};};},inbox);
  66 |   await when.getByRole("button",{name:"Выбрать папку: Папка",exact:true}).click();
  67 |   await when.getByLabel("Маска файла",{exact:true}).fill("*.csv");
  68 |   await expect(when.getByLabel("Папка",{exact:true})).not.toHaveValue("");
  69 |   await page.screenshot({path:path.join(evidence,"U05-workflow-pattern.png"),fullPage:true});
> 70 |   await expect(when.getByLabel("Маска файла",{exact:true})).toHaveValue("*.csv");
     |                                                             ^ Error: expect(locator).toHaveValue(expected) failed
  71 | });
  72 | 
  73 | test("U06 legacy editor supports the displayed column 120",async()=>{
  74 |   const source=path.join(root,"wide-legacy.csv");fs.copyFileSync(path.join(evidence,"fixtures","wide-legacy.csv"),source);
  75 |   await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},source);
  76 |   await page.locator("nav").getByRole("button",{name:"Excel",exact:true}).click();
  77 |   await page.getByRole("button",{name:"Открыть таблицу",exact:true}).click();
  78 |   await page.getByRole("button",{name:"Редактор таблицы",exact:true}).click();
  79 |   const editor=page.getByRole("dialog"),cell=editor.getByRole("textbox",{name:"2 · Col117",exact:true});
  80 |   await cell.fill("Changed");await cell.press("Tab");
  81 |   await expect(editor.getByRole("button",{name:"Сохранить всю книгу",exact:true})).toBeEnabled();
  82 |   await page.screenshot({path:path.join(evidence,"U06-wide-editor.png"),fullPage:true});
  83 |   await expect(editor.getByRole("alert")).toHaveCount(0);
  84 | });
  85 | 
```