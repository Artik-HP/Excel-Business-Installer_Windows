import { test, expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Проход 2, 19.10.2026 (O12): три кнопки раздела «Настройки» и «Склады и остатки», которые обход кнопок не мог нажать (после
// «Вернуться к рабочей базе» они исчезали или список сдвигался) и которых не касался ни один сквозной тест: «Сбросить демо»,
// «Полностью завершить StoreFlow» и «Показать ещё» в истории движений (последняя — в test/ui/list-limits.spec.ts).
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-settings-buttons-"));
  const env: Record<string, string> = {
    ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    STOREFLOW_TEST_DATA: dir,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    env,
  });
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
});
test.afterEach(async () => {
  await app?.close().catch(() => {});
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});
const nav = (name: string) => page.locator("nav").getByRole("button", { name, exact: true }).click();
const confirmDialog = () => page.getByRole("dialog", { name: "Подтверждение" }).getByRole("button", { name: "Подтверждение" }).click();
const call = <T>(action: string, input: unknown) =>
  page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [action, input] as const);

test("settings: 'Reset demo' asks for confirmation, recreates the demonstration data and stays in demo mode", async () => {
  await nav("Настройки");
  await page.getByRole("button", { name: "Открыть демо", exact: true }).click();
  await expect(page.locator("body").getByText("Демонстрационные данные", { exact: true })).toBeVisible();
  const before = await call<{ productCount: number; demo: boolean }>("snapshot", {});
  expect(before.demo).toBe(true);
  // своя запись в демо-базе: после сброса она исчезает
  await call("productSave", { sku: "MINE-1", name: "Моя тестовая запись", cost: 100, price: 200, minimum: 0 });
  expect((await call<{ productCount: number }>("snapshot", { search: "Моя тестовая" })).productCount).toBe(1);
  // отказ в подтверждении ничего не меняет
  await page.getByRole("button", { name: "Сбросить демо", exact: true }).click();
  await page.getByRole("dialog", { name: "Подтверждение" }).getByRole("button", { name: /Отмена|Cancel/ }).click();
  expect((await call<{ productCount: number }>("snapshot", { search: "Моя тестовая" })).productCount).toBe(1);
  // подтверждение пересоздаёт демо-данные
  await page.getByRole("button", { name: "Сбросить демо", exact: true }).click();
  await confirmDialog();
  await expect.poll(async () => (await call<{ productCount: number }>("snapshot", { search: "Моя тестовая" })).productCount).toBe(0);
  const after = await call<{ productCount: number; demo: boolean }>("snapshot", {});
  expect(after.demo).toBe(true);
  expect(after.productCount).toBe(before.productCount); // демо-данные снова такие же, как до своей записи
  // рабочая база осталась прежней и недоступна из демо: возврат к ней не теряет ничего (в тестовой папке она пуста)
  await page.getByRole("button", { name: "Вернуться к рабочей базе", exact: true }).click();
  await expect.poll(async () => (await call<{ demo: boolean }>("snapshot", {})).demo).toBe(false);
});

test("settings: 'Quit StoreFlow completely' asks for confirmation and closes the program only after it", async () => {
  await nav("Настройки");
  const quit = page.getByRole("button", { name: "Полностью завершить StoreFlow", exact: true });
  await expect(quit).toBeVisible();
  // отказ: программа продолжает работать
  await quit.click();
  await page.getByRole("dialog", { name: "Подтверждение" }).getByRole("button", { name: /Отмена|Cancel/ }).click();
  await expect(page.getByRole("heading", { name: "Настройки", level: 1 })).toBeVisible();
  expect(app.windows().length).toBe(1);
  // подтверждение: окно закрывается и процесс завершается
  const closed = app.waitForEvent("close", { timeout: 20000 });
  await quit.click();
  await confirmDialog();
  await closed;
});
