import { test, expect, _electron } from "@playwright/test";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ConnectionInfo } from "../../src/shared/connections";

for (const locale of [
  { lang: "ru", nav: "Интеграции", title: "Облачные подключения и REST / CRM / POS", run: "Синхронизировать сейчас", confirm: "Подтверждение", warning: "Синхронизация выполнена, но журнал не сохранён" },
  { lang: "uk", nav: "Інтеграції", title: "Хмарні підключення та REST / CRM / POS", run: "Синхронізувати зараз", confirm: "Підтвердження", warning: "Синхронізацію виконано, але журнал не збережено" },
  { lang: "en", nav: "Integrations", title: "Cloud connections and REST / CRM / POS", run: "Synchronize now", confirm: "Confirmation", warning: "Synchronization completed, but its history could not be saved" },
]) test(`sync shows completed-transfer warning after history corruption (${locale.lang})`, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-pass5-sync-ui-"));
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  const output = path.join(root, "output.csv");
  const history = path.join(data, "sync-profiles.json");
  let requests = 0;
  const server = http.createServer((_req, res) => {
    requests++;
    fs.writeFileSync(history, "damaged history");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify([{ SKU: "007", Name: "Чай" }]));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), STOREFLOW_TEST_DATA: data };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
    await page.evaluate(async (lang) => {
      await window.storeflow.call("settings", { language: lang, theme: "light", currency: "UAH", autoBackup: "off" });
    }, locale.lang);
    await page.reload();
    const connection = await page.evaluate(async (baseUrl) => window.storeflow.call<ConnectionInfo>("connectionSave", { name: "Local sync", provider: "rest", baseUrl, clientId: "", tenant: "common" }), `http://127.0.0.1:${(server.address() as { port: number }).port}/`);
    await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, output);
    await page.evaluate(async (id) => window.storeflow.call("connectionSyncSave", { id, direction: "download", resource: "data", range: "", confirm: true }), connection.id);
    await page.locator("nav").getByRole("button", { name: locale.nav, exact: true }).click();
    const panel = page.locator("section").filter({ has: page.getByRole("heading", { name: locale.title, exact: true }) });
    await panel.locator("select").first().selectOption(connection.id);
    await panel.getByRole("button", { name: locale.run, exact: true }).click();
    await page.getByRole("dialog", { name: locale.confirm }).getByRole("button", { name: locale.confirm, exact: true }).click();
    await expect(panel.getByRole("status")).toContainText(locale.warning);
    await expect(panel.getByRole("alert")).toHaveCount(0);
    expect(fs.readFileSync(output, "utf8")).toContain("007;Чай");
    expect(requests).toBe(1);
    expect(fs.readFileSync(history, "utf8")).toBe("damaged history");
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
