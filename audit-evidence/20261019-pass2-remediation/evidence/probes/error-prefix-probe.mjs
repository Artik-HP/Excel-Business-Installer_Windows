// Как выглядит текст ошибки действия в окне: с технической приставкой Electron («Error invoking remote method…») или чистый.
import { _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-prefix-"));
const env = { ...process.env, STOREFLOW_TEST_DATA: dir };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ args: ["."], env, cwd: root });
const page = await app.firstWindow();
await page.getByRole("heading", { name: "Главная", exact: true }).waitFor({ timeout: 20000 });
const raw = await page.evaluate(async () => {
  const out = {};
  await window.storeflow.call("productSave", { sku: "DUP-1", name: "Один", cost: 100, price: 200, minimum: 0 });
  try { await window.storeflow.call("productSave", { sku: "DUP-1", name: "Два", cost: 100, price: 200, minimum: 0 }); } catch (e) { out.duplicate = e.message; }
  try { await window.storeflow.call("productSave", { sku: "", name: "", cost: -1 }); } catch (e) { out.invalid = e.message; }
  return out;
});
console.log("сообщения, как их получает окно:\n" + JSON.stringify(raw, null, 1));
// и как это выглядит в баннере: повторное добавление товара с тем же артикулом через форму
await page.locator("nav").getByRole("button", { name: "Товары", exact: true }).click();
await page.getByRole("button", { name: "Добавить товар", exact: true }).click().catch(() => {});
await page.waitForTimeout(500);
const banner = await page.evaluate(() => [...document.querySelectorAll("[role=alert], .notice, .error")].map((e) => e.textContent?.trim()).filter(Boolean));
console.log("баннеры на экране: " + JSON.stringify(banner));
await app.close();
fs.rmSync(dir, { recursive: true, force: true });
