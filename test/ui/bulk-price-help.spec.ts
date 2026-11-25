import { test } from "./profile-fixture";
import { expect, _electron, type ElectronApplication, type Page} from "@playwright/test";
import {Service} from "../../src/core/service";

let app: ElectronApplication;
let page: Page;
test.beforeEach(async ({profile}) => {
  const service = new Service(profile);
  try {
    service.ledger.saveProduct({sku:"HELP-PRICE", name:"Price help fixture", cost:10000, price:15000});
  } finally { service.workflow.dispose(); service.db.close(); }
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string,string] => entry[1] !== undefined));
  env.STOREFLOW_TEST_DATA = profile;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({executablePath:process.env.STOREFLOW_PACKAGED_EXE, args:process.env.STOREFLOW_PACKAGED_EXE?["--verify"]:["."], env});
  page = await app.firstWindow();
  await expect(page.getByRole("heading", {name:"Главная", exact:true})).toBeVisible();
  const window = await app.browserWindow(page);
  await window.evaluate(win => {win.setIgnoreMouseEvents(true); win.focus();});
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
});
test.afterEach(async () => {await app?.close();});

for (const language of [
  {code:"ru", products:"Товары", title:"Изменить цены выбранных", reason:"Отметьте хотя бы один товар в таблице."},
  {code:"uk", products:"Товари", title:"Змінити ціни вибраних", reason:"Позначте хоча б один товар у таблиці."},
  {code:"en", products:"Products", title:"Change prices of selected", reason:"Select at least one product in the table."},
]) {
  test(`bulk price help ${language.code}: explains product selection and keeps the disabled action safe`, async () => {
    if (language.code !== "ru") {
      await page.locator("nav").getByRole("button", {name:"Настройки", exact:true}).click();
      await page.locator('select[data-help-id="App.026"]').selectOption(language.code);
    }
    await page.locator("nav").getByRole("button", {name:language.products, exact:true}).click();
    const shell = page.locator('span.help-disabled-shell[data-help-id="App.007"]');
    await expect(shell.getByRole("button")).toBeDisabled();
    await shell.focus();
    const popup = page.locator(".help-tooltip");
    await expect(popup).toBeVisible();
    await expect(popup).toContainText(language.reason);
    await expect(popup).toContainText("150");
    await page.keyboard.press("Enter");
    await expect(page.locator("dialog")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("row").filter({hasText:"HELP-PRICE"}).getByRole("checkbox").check();
    const button = page.locator('button[data-help-id="App.007"]');
    await expect(button).toBeEnabled();
    await button.click();
    await expect(page.locator("dialog").getByRole("heading", {name:language.title, exact:true})).toBeVisible();
    await expect(page.locator("dialog .field-hint")).toContainText("150");
    const products = await page.evaluate(() => window.storeflow.call<{price:number}[]>("productSearch", {search:"HELP-PRICE"}));
    expect(products[0].price).toBe(15000);
    await page.locator('input[data-help-id="App.058"]').fill("125,50");
    await page.locator('button[data-help-id="App.059"]').click();
    await expect(page.locator("dialog")).toHaveCount(0);
    const updated = await page.evaluate(() => window.storeflow.call<{price:number}[]>("productSearch", {search:"HELP-PRICE"}));
    expect(updated[0].price).toBe(12550);
  });
}

test("bulk price selection reason remains visible with hover help disabled", async () => {
  await page.locator("nav").getByRole("button", {name:"Настройки", exact:true}).click();
  await page.getByLabel("Показывать всплывающие подсказки", {exact:true}).uncheck();
  await page.locator("nav").getByRole("button", {name:"Товары", exact:true}).click();
  const shell = page.locator('span.help-disabled-shell[data-help-id="App.007"]');
  await expect(shell.getByRole("button")).toBeDisabled();
  await expect(shell.getByRole("note")).toHaveText("Отметьте хотя бы один товар в таблице.");
});
