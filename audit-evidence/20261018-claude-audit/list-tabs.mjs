import { _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-tabs-"));
const env = { ...process.env, STOREFLOW_TEST_DATA: dir }; delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ args: ["."], env });
try {
  const page = await app.firstWindow();
  await page.getByRole("heading", { name: "Главная", exact: true }).waitFor({ timeout: 20000 });
  await page.evaluate(() => window.storeflow.call("demo", { enabled: true }));
  await page.waitForTimeout(600);
  const sections = await page.locator("nav button").evaluateAll((els) => [...new Set(els.map((e) => (e.textContent || "").trim()).filter(Boolean))]);
  const out = {};
  for (const s of sections) {
    await page.locator("nav").getByRole("button", { name: s, exact: true }).first().click();
    await page.waitForTimeout(400);
    out[s] = await page.evaluate(() => [...document.querySelectorAll("[role=tab]")].map((t) => (t.textContent || "").trim()));
  }
  console.log(JSON.stringify(out, null, 1));
} finally { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); }
