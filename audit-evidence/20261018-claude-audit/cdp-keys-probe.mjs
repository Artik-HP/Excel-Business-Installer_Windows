// Проверка сочетаний клавиш настоящими (доверенными) событиями ввода через CDP: русская раскладка даёт «а» на клавише F.
import { _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-cdpkeys-"));
const env = { ...process.env, STOREFLOW_TEST_DATA: dir };
delete env.ELECTRON_RUN_AS_NODE;
delete env.STOREFLOW_PACKAGED_EXE;
const app = await _electron.launch({ args: ["."], env });
const page = await app.firstWindow();
await page.getByRole("heading", { name: "Главная", exact: true }).waitFor({ timeout: 20000 });
let ok = true;
try {
  const client = await page.context().newCDPSession(page);
  const press = async (key, code, vk, text) => {
    await client.send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 2, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await client.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 2, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  };
  await page.locator("h1").click();
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("type") === "search");
  console.log("до сочетания поиск в фокусе:", await focused());
  await press("а", "KeyF", 70); // русская/украинская раскладка, физическая клавиша F
  await page.waitForTimeout(200);
  const afterCyrillic = await focused();
  console.log("после Ctrl+(а на клавише F):", afterCyrillic);
  await page.locator("h1").click();
  await press("f", "KeyF", 70); // латинская
  await page.waitForTimeout(200);
  const afterLatin = await focused();
  console.log("после Ctrl+F латинской:", afterLatin);
  ok = afterCyrillic && afterLatin;
} catch (e) {
  console.log("CDP недоступен или сбой:", String(e).slice(0, 200));
  ok = false;
}
await app.close();
fs.rmSync(dir, { recursive: true, force: true });
process.exit(ok ? 0 : 1);
