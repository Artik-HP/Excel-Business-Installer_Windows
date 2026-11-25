import { test } from "./profile-fixture";
import { expect, _electron, type ElectronApplication, type Page } from "@playwright/test";

let app: ElectronApplication, page: Page;
test.beforeEach(async ({profile}) => {
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string,string] => e[1] !== undefined));
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ["."], env: { ...env, STOREFLOW_TEST_DATA: profile } });
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
});
test.afterEach(async () => { await app?.close(); });

for (const [message, expected] of [
  ["Недостаточно прав для этого действия", "Проверьте полномочия"],
  ["Недостаточно места на диске для резервной копии", "Освободите место на диске"],
]) test(`visible error advice: ${message}`, async () => {
  await page.locator("nav").getByRole("button", { name: "Товары", exact: true }).click();
  await page.getByRole("button", { name: "Добавить товар", exact: true }).click();
  await page.getByLabel("Артикул", { exact: true }).fill("KEEP-553");
  await page.getByLabel("Название", { exact: true }).fill("Синтетический товар");
  // A controlled main-process failure exercises the real IPC/preload/form/banner path.
  // It does not simulate disk hardware failure or an actual role denial.
  await app.evaluate(({ ipcMain }, msg) => {
    ipcMain.removeHandler("storeflow:call");
    ipcMain.handle("storeflow:call", () => { throw new Error(msg); });
  }, message);
  await page.getByRole("dialog", { name: "Добавить товар", exact: true }).getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.locator(".error-advice")).toContainText(expected);
  await expect(page.locator(".error-advice")).not.toContainText("Уменьшите количество");
  await expect(page.getByLabel("Артикул", { exact: true })).toHaveValue("KEEP-553");
});
