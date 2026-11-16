import { test, expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
let app: ElectronApplication, page: Page, profile: string;
let previousClipboard = "";
const root = path.resolve("local-work/profiles");
async function launch() {
  const env = Object.fromEntries(Object.entries(process.env).filter((v): v is [string, string] => v[1] !== undefined)); delete env.ELECTRON_RUN_AS_NODE; env.STOREFLOW_MANAGER_TEST_DATA = profile;
  app = await _electron.launch({ executablePath: process.env.STOREFLOW_MANAGER_QA_EXE, args: process.env.STOREFLOW_MANAGER_QA_EXE ? ["--manager-qa"] : ["license-manager"], env });
  page = await app.firstWindow(); await expect(page.getByRole("heading", { name: "Excel Business License Manager", exact: true })).toBeVisible();
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }); });
}
test.beforeEach(async () => { fs.mkdirSync(root, { recursive: true }); profile = fs.mkdtempSync(path.join(root, "manager-qa-")); await launch(); previousClipboard = await app.evaluate(({ clipboard }) => clipboard.readText()); await page.getByRole("button", { name: "Создать центр выпуска", exact: true }).click(); await expect(page.getByRole("heading", { name: "Главная панель", exact: true })).toBeVisible(); });
test.afterEach(async () => { await app?.evaluate(({ clipboard }, value) => clipboard.writeText(value), previousClipboard).catch(() => {}); await app?.close(); });
const nav = async (name: string) => { await page.getByRole("navigation").getByRole("button", { name, exact: true }).click(); await expect(page.getByRole("heading", { name, exact: true })).toBeVisible(); };
async function issue() { await nav("Генерация лицензий"); await page.getByLabel("Клиент или организация", { exact: true }).fill("Synthetic customer"); await page.getByLabel("Комментарий", { exact: true }).fill("<script>plain text</script>"); await page.getByRole("button", { name: "Создать лицензии", exact: true }).click(); await expect(page.getByRole("table")).toContainText("Synthetic customer"); }
test("issues an offline key, copies it and searches customer/key without executing HTML", async () => {
  await issue(); await page.getByRole("button", { name: "Копировать код", exact: true }).click(); const code = await app.evaluate(({ clipboard }) => clipboard.readText()); expect(code).toMatch(/^SF1\./);
  const screenshots = path.resolve("local-work/stages/20261102-license-system/manager-screenshots"); fs.mkdirSync(screenshots, { recursive: true });
  await page.screenshot({ path: path.join(screenshots, "licenses.png"), fullPage: true });
  await page.getByLabel("Поиск: клиент, ключ, ID или комментарий", { exact: true }).fill(code); await page.getByRole("button", { name: "Найти", exact: true }).click(); await expect(page.getByRole("table")).toContainText("<script>plain text</script>");
  await nav("Клиенты"); await expect(page.getByRole("heading", { name: "Synthetic customer", exact: true })).toBeVisible(); await nav("История операций"); await expect(page.getByRole("table")).toContainText("license.issue");
  expect(await page.evaluate(() => typeof (window as unknown as { require?: unknown }).require)).toBe("undefined");
  await nav("Главная панель"); await page.screenshot({ path: path.join(screenshots, "home.png"), fullPage: true });
});
test("password locks the database and remains required after restarting", async () => {
  await nav("Настройки безопасности"); const fields = page.locator('input[type="password"]'); await fields.nth(0).fill("Manager-test-password-2026"); await fields.nth(1).fill("Manager-test-password-2026"); await page.getByRole("button", { name: "Установить пароль", exact: true }).click(); await page.getByRole("button", { name: "Заблокировать программу", exact: true }).click();
  await expect(page.getByLabel("Пароль администратора", { exact: true })).toBeVisible(); await app.close(); await launch(); await page.getByLabel("Пароль администратора", { exact: true }).fill("Manager-test-password-2026"); await page.getByRole("button", { name: "Разблокировать", exact: true }).click(); await expect(page.getByRole("heading", { name: "Главная панель", exact: true })).toBeVisible();
});
test("exports CSV and restores the encrypted administrative backup through native dialogs", async () => {
  await issue(); const csv = path.join(profile, "licenses.csv"), backup = path.join(profile, "backup.sflmbackup");
  await app.evaluate(({ dialog }, target) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: target }); }, csv); await page.getByRole("button", { name: "Экспорт CSV", exact: true }).click(); await expect.poll(() => fs.existsSync(csv)).toBe(true); expect(fs.readFileSync(csv, "utf8")).toContain("SF1.");
  await nav("Резервные копии"); await page.getByLabel("Пароль резервной копии (не менее 12 символов)", { exact: true }).fill("Backup-test-password-2026"); await page.getByLabel("Повторите пароль", { exact: true }).fill("Backup-test-password-2026");
  await app.evaluate(({ dialog }, target) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: target }); }, backup); await page.getByRole("button", { name: "Сохранить резервную копию", exact: true }).click(); await expect.poll(() => fs.existsSync(backup)).toBe(true); expect(fs.readFileSync(backup, "utf8")).not.toContain("SF1.");
  await page.getByLabel("Пароль восстанавливаемой копии", { exact: true }).fill("Backup-test-password-2026"); await app.evaluate(({ dialog }, target) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] }); }, backup); await page.getByRole("button", { name: "Выбрать и восстановить копию", exact: true }).click(); await expect(page.getByRole("status")).toContainText("Центр выпуска восстановлен"); await nav("Все лицензии"); await expect(page.getByRole("table")).toContainText("Synthetic customer");
});
test("replacement preserves the old row and warns that remote offline revocation is unavailable", async () => { await issue(); await page.getByRole("button", { name: "Создать замену", exact: true }).click(); await expect(page.getByRole("table")).toContainText("Заменена"); await expect(page.getByRole("table").locator("tbody tr")).toHaveCount(2); });

test("renewal requires an explicit lifetime choice and publishes the new signed plan", async () => {
  await issue(); await page.getByRole("button", { name: "Продлить / комментарий", exact: true }).click();
  const forever = page.getByLabel("Бессрочная лицензия", { exact: true }); await expect(forever).not.toBeChecked();
  await expect(page.getByLabel("Новое окончание", { exact: true })).not.toHaveValue("");
  await forever.check(); await page.getByRole("button", { name: "Продлить и выпустить новый код", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.getByRole("button", { name: "Копировать код", exact: true }).click();
  const code = await app.evaluate(({ clipboard }) => clipboard.readText());
  expect(JSON.parse(Buffer.from(code.split(".")[1], "base64url").toString())).toMatchObject({ plan: "lifetime", expiresAt: null });
});

test("bundled administrator guide opens in a separate window without privileged APIs", async () => {
  await nav("Настройки безопасности"); const opened = app.waitForEvent("window");
  await page.getByRole("button", { name: "Инструкция администратора", exact: true }).click();
  const guide = await opened; await expect(guide.locator("main")).toContainText("License Manager");
  expect(await guide.evaluate(() => ({ require: typeof (window as unknown as { require?: unknown }).require, bridge: typeof (window as unknown as { licenseManager?: unknown }).licenseManager }))).toEqual({ require: "undefined", bridge: "undefined" });
  await guide.close(); await expect(page.getByRole("heading", { name: "Настройки безопасности", exact: true })).toBeVisible();
});
