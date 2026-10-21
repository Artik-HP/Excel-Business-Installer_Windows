import { test, expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Проход 2, 19.10.2026 (N-10): ошибка действия доходила до окна с технической приставкой Electron
// («Error invoking remote method 'storeflow:call': Error: …») и показывалась пользователю вместе с ней — в баннере и в окнах.
let app: ElectronApplication;
let page: Page;
let dir: string;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-errtext-"));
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
const call = (action: string, input: unknown) =>
  page.evaluate(async ([a, i]) => {
    try {
      await window.storeflow.call(a as never, i);
      return { ok: true as const };
    } catch (e) {
      return { ok: false as const, name: (e as Error).name, message: (e as Error).message };
    }
  }, [action, input] as const);

test("errors of actions reach the window as plain text, without Electron's technical prefix", async () => {
  expect((await call("productSave", { sku: "DUP-1", name: "Один", cost: 100, price: 200, minimum: 0 })).ok).toBe(true);
  const duplicate = await call("productSave", { sku: "DUP-1", name: "Два", cost: 100, price: 200, minimum: 0 });
  expect(duplicate).toEqual({ ok: false, name: "Error", message: "Артикул (SKU) уже существует" });
  // проверка схемы на стороне main и неизвестная операция — тоже без приставки
  const invalid = await call("productSave", { sku: "", name: "", cost: -1 });
  expect(invalid.ok).toBe(false);
  expect(invalid.ok === false && invalid.message).toMatch(/^Проверьте заполнение полей: /);
  const unknown = await call("noSuchAction", {});
  expect(unknown).toEqual({ ok: false, name: "Error", message: "Неизвестная операция" });
});

test("the error banner shows the text of the error, not the technical wrapper or the 'Error:' prefix of String(e)", async () => {
  // «Фоновая работа» запрашивается не из этого окна; берём любую ошибку действия, показанную общим баннером:
  // повтор артикула из формы товара (баннер) и отказ в разрешении окну для служебного действия
  await page.locator("nav").getByRole("button", { name: "Товары", exact: true }).click();
  for (const attempt of [1, 2]) {
    await page.getByRole("button", { name: "Добавить товар" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Название", { exact: true }).fill("Товар " + attempt);
    await dlg.getByLabel("Артикул", { exact: true }).fill("SKU-X");
    await dlg.getByRole("button", { name: "Сохранить", exact: true }).click();
    if (attempt === 1) await expect(dlg).toBeHidden();
    else await dlg.getByRole("button", { name: "Отмена" }).click();
  }
  const banner = page.getByRole("alert");
  await expect(banner).toContainText("Ошибка: Артикул (SKU) уже существует");
  await expect(banner).not.toContainText("Error");
  // текст служебного действия, недоступного окну, тоже без приставки
  const internal = await call("textWriteOptions", { extension: ".csv" });
  expect(internal).toEqual({ ok: false, name: "Error", message: "Недопустимая операция" });
});

// Проход 3, 20.10.2026 (O7): сообщения ядра создаются по-русски, а окно показывает их на языке интерфейса.
test("with the English or Ukrainian interface the error banner shows the core message translated", async () => {
  const cases = [
    { code: "en", settings: "Settings", products: "Products", add: "Add product", name: "Name", sku: "SKU", save: "Save", cancel: "Cancel", banner: "Error: The SKU already exists" },
    { code: "uk", settings: "Налаштування", products: "Товари", add: "Додати товар", name: "Назва", sku: "Артикул", save: "Зберегти", cancel: "Скасувати", banner: "Помилка: Артикул (SKU) уже існує" },
  ] as const;
  for (const c of cases) {
    await page.locator("nav").getByRole("button", { name: /^(Настройки|Settings|Налаштування)$/ }).first().click();
    await page.getByLabel(/^(Язык|Language|Мова)$/).first().selectOption(c.code);
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe(c.code);
    await page.locator("nav").getByRole("button", { name: c.products, exact: true }).click();
    for (const attempt of [1, 2]) {
      await page.getByRole("button", { name: c.add }).click();
      const dlg = page.getByRole("dialog");
      await dlg.getByLabel(c.name, { exact: true }).fill(`${c.code} ${attempt}`);
      await dlg.getByLabel(c.sku, { exact: true }).fill("SKU-" + c.code);
      await dlg.getByRole("button", { name: c.save, exact: true }).click();
      if (attempt === 1) await expect(dlg).toBeHidden();
      else await dlg.getByRole("button", { name: c.cancel }).click();
    }
    const banner = page.getByRole("alert");
    await expect(banner).toContainText(c.banner);
    await expect(banner).not.toContainText("уже существует");
    await banner.getByRole("button").click();
  }
  // ядро по-прежнему отдаёт исходный русский текст: перевод — забота окна
  const duplicate = await call("productSave", { sku: "SKU-en", name: "ещё", cost: 1, price: 1, minimum: 0 });
  expect(duplicate).toEqual({ ok: false, name: "Error", message: "Артикул (SKU) уже существует" });
});
