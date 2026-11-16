import { _electron } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-auth-read-audit-"));
fs.mkdirSync(path.join(root, "users.json"));
const env = { ...process.env, STOREFLOW_TEST_DATA: root };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: path.resolve("release/audit-20261016-independent/win-unpacked/StoreFlow Business Manager.exe"), args: ["--verify"], env });
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => Boolean(window.storeflow));
  const result = await page.evaluate(async () => {
    const session = await window.storeflow.call("session");
    const snapshot = await window.storeflow.call("snapshot");
    return { session, snapshotAccessibleWithoutLogin: Boolean(snapshot), expectedProtection: true };
  });
  fs.writeFileSync(new URL("./auth-runtime.json", import.meta.url), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  if (!result.session.protected || result.snapshotAccessibleWithoutLogin) process.exitCode = 1;
} finally {
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
}
