import type { LicenseStatus } from "../../src/shared/licensing";
import { test, expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
let app: ElectronApplication, page: Page, profile: string;
async function start() { const env = Object.fromEntries(Object.entries(process.env).filter((v): v is [string,string] => v[1] !== undefined)); delete env.ELECTRON_RUN_AS_NODE; env.STOREFLOW_TEST_DATA = profile; app = await _electron.launch({ executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env }); page = await app.firstWindow(); await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible(); }
test.beforeEach(async () => { fs.mkdirSync(path.resolve("local-work/profiles"), { recursive: true }); profile = fs.mkdtempSync(path.resolve("local-work/profiles/offline-license-")); await start(); });
test.afterEach(async () => { await app?.close(); });
test("settings exposes the installation UUID and activation entry without opening files", async () => {
  await expect(page.getByRole("complementary", { name: "Три дня бесплатного доступа", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Понятно", exact: true }).click(); await app.close(); await start();
  await expect(page.getByRole("complementary", { name: "Три дня бесплатного доступа", exact: true })).toHaveCount(0);
  await page.locator("nav").getByRole("button", { name: "Настройки", exact: true }).click(); await expect(page.getByRole("heading", { name: "Лицензия и активация", exact: true })).toBeVisible(); await expect(page.getByLabel("Идентификатор установки", { exact: true })).toHaveValue(/^[a-f0-9-]{36}$/); await page.getByRole("button", { name: "Ввести ключ активации", exact: true }).click(); await expect(page.getByLabel("Код активации", { exact: true })).toBeVisible();
});
test("invalid offline signatures leave the ongoing trial and UUID unchanged", async () => {
  const before = await page.evaluate(() => window.storeflow.call<LicenseStatus>("licenseStatus", {})); await page.getByRole("button", { name: "Активировать", exact: true }).click(); await page.getByLabel("Код активации", { exact: true }).fill("SF1.invalid.signature"); await page.getByRole("button", { name: "Проверить и активировать", exact: true }).click(); await expect(page.getByRole("alert")).toContainText("Код активации неверен"); const after = await page.evaluate(() => window.storeflow.call<LicenseStatus>("licenseStatus", {})); expect(after.startedAt).toBe(before.startedAt); expect(after.deviceId).toBe(before.deviceId); expect(after.writable).toBe(true);
});
test("signed offline activation, local check and local deactivation need no network", async () => {
  test.skip(!process.env.STOREFLOW_ACTIVATION_CODE_FILE, "Requires the matching isolated verification key");
  const code = fs.readFileSync(process.env.STOREFLOW_ACTIVATION_CODE_FILE!, "utf8").trim(); await app.evaluate(({ net }) => { net.fetch = async () => { throw Error("Network forbidden by offline test"); }; });
  const active = await page.evaluate(code => window.storeflow.call<LicenseStatus>("licenseActivate", { code }), code); expect(active.writable).toBe(true); expect((await page.evaluate(() => window.storeflow.call<LicenseStatus>("licenseRefresh", {}))).writable).toBe(true); expect((await page.evaluate(() => window.storeflow.call<LicenseStatus>("licenseDeactivate", { confirm: true }))).writable).toBe(false); expect((await page.evaluate(code => window.storeflow.call<LicenseStatus>("licenseActivate", { code }), code)).writable).toBe(true); await app.close(); await start(); expect((await page.evaluate(() => window.storeflow.call<LicenseStatus>("licenseStatus", {}))).status).toBe("activated");
});
