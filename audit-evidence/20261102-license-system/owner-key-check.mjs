import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { _electron } from "@playwright/test";
const stage = path.resolve("local-work/stages/20261102-license-system");
const receipt = JSON.parse(fs.readFileSync(path.join(stage, "OWNER_RECEIPT.json"), "utf8"));
const code = fs.readFileSync(receipt.keyFile, "utf8").trim();
const config = JSON.parse(fs.readFileSync("assets/activation-public-key.json", "utf8"));
assert(config.publicKey && !config.edition && !config.verificationRoot);
const profile = fs.mkdtempSync(path.resolve("local-work/profiles/license-owner-check-"));
const env = { ...process.env, STOREFLOW_TEST_DATA: profile }; delete env.ELECTRON_RUN_AS_NODE;
let app;
const open = async () => { app = await _electron.launch({ args: ["."], env }); const page = await app.firstWindow(); await page.getByRole("heading", { name: "Главная", exact: true }).waitFor(); await app.evaluate(({ net }) => { globalThis.__licenseNetworkCalls = 0; net.fetch = async () => { globalThis.__licenseNetworkCalls++; throw Error("Network disabled for offline acceptance"); }; }); return page; };
const result = { ok: false, codePrinted: false, realIssuer: true, privateKeyReadByProbe: false, networkDisabled: true, profile };
try {
  let page = await open();
  const active = await page.evaluate(code => window.storeflow.call("licenseActivate", { code }), code);
  assert.equal(active.status, "activated"); assert.equal(active.writable, true);
  await page.locator("nav").getByRole("button", { name: "Настройки", exact: true }).click();
  await page.getByRole("heading", { name: "Лицензия и активация", exact: true }).waitFor();
  assert.equal(await page.getByLabel("Идентификатор установки", { exact: true }).inputValue(), active.deviceId);
  await page.getByRole("region", { name: "Доступ StoreFlow", exact: true }).getByRole("status").filter({ hasText: "StoreFlow активирован" }).waitFor();
  await page.getByRole("region", { name: "Лицензия и активация", exact: true }).screenshot({ path: path.join(stage, "owner-settings.png") });
  assert.equal(await app.evaluate(() => globalThis.__licenseNetworkCalls), 0);
  await app.close(); page = await open();
  const restarted = await page.evaluate(() => window.storeflow.call("licenseStatus", {}));
  assert.equal(restarted.status, "activated"); assert.equal(restarted.licenseId, active.licenseId); assert.equal(restarted.deviceId, active.deviceId);
  assert.equal(await app.evaluate(() => globalThis.__licenseNetworkCalls), 0);
  result.ok = true; result.licenseId = active.licenseId; result.plan = active.plan; result.survivesRestart = true; result.networkCalls = 0;
} catch (error) { result.error = error.message; process.exitCode = 1; }
finally { await app?.close().catch(() => {}); fs.writeFileSync(path.join(stage, "OWNER_KEY_ACCEPTANCE.json"), JSON.stringify(result, null, 2) + "\n"); console.log(JSON.stringify(result, null, 2)); }
