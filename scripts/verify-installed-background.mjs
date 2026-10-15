import { _electron, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
const executable = path.resolve(process.argv[2] || "");
const evidence = path.resolve(process.argv[3] || "release");
if (
  !fs.existsSync(
    path.join(
      path.dirname(executable),
      "Uninstall StoreFlow Business Manager.exe",
    ),
  )
)
  throw new Error("An NSIS installation is required");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "sf-installed-background-"));
const env = { ...process.env, STOREFLOW_TEST_DATA: data };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({
  executablePath: executable,
  args: ["--verify"],
  env,
});
let task;
let exited = false;
const result = {
  temporaryData: data,
  registered: false,
  actionVerified: false,
  closesToBackground: false,
  reopensExistingInstance: false,
  deregistered: false,
  gracefulQuit: false,
};
try {
  const page = await app.firstWindow();
  await page
    .locator("nav")
    .getByRole("button", { name: "Настройки", exact: true })
    .click();
  const checkbox = page.getByLabel("Запускать задания при входе в Windows", {
    exact: true,
  });
  await expect(checkbox).toBeEnabled();
  task = (
    await page.evaluate(() => window.storeflow.call("backgroundStatus", {}))
  ).taskName;
  // Registration is asynchronous; the controlled checkbox updates after schtasks succeeds.
  await checkbox.click();
  await expect
    .poll(
      async () =>
        fs.existsSync(path.join(data, "background.json")) &&
        JSON.parse(fs.readFileSync(path.join(data, "background.json"), "utf8"))
          .enabled,
      { timeout: 15000 },
    )
    .toBe(true);
  await expect(checkbox).toBeChecked();
  const rawXml = (
    await exec("schtasks.exe", ["/Query", "/TN", task, "/XML"], {
      windowsHide: true,
      encoding: "buffer",
    })
  ).stdout;
  // schtasks /XML redirects UTF-16LE on Windows, independent of the console code page.
  const xml = rawXml.toString(
    rawXml.subarray(0, 100).includes(0) ? "utf16le" : "utf8",
  );
  fs.mkdirSync(evidence, { recursive: true });
  fs.writeFileSync(path.join(evidence, "installed-task.xml"), xml, "utf8");
  result.registered = true;
  if (
    !xml.includes("--background") ||
    !xml.includes(path.basename(executable)) ||
    xml.includes("HighestAvailable") ||
    (xml.includes("<RunLevel>") &&
      !xml.includes("<RunLevel>LeastPrivilege</RunLevel>"))
  )
    throw new Error("Unexpected scheduled task action or privilege");
  result.actionVerified = true;
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.isVisible())
      .close(),
  );
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every((w) => !w.isVisible()),
      ),
    )
    .toBe(true);
  result.closesToBackground = true;
  const second = spawn(executable, ["--verify"], {
    env,
    windowsHide: true,
    stdio: "ignore",
  });
  await new Promise((resolve, reject) => {
    second.on("error", reject);
    second.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error("Second instance failed: " + code)),
    );
  });
  await expect
    .poll(() =>
      app.evaluate(
        ({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length,
      ),
    )
    .toBe(1);
  result.reopensExistingInstance = true;
  await checkbox.click();
  await expect
    .poll(async () => {
      if (
        JSON.parse(fs.readFileSync(path.join(data, "background.json"), "utf8"))
          .enabled
      )
        return false;
      try {
        await exec("schtasks.exe", ["/Query", "/TN", task], {
          windowsHide: true,
        });
        return false;
      } catch {
        return true;
      }
    })
    .toBe(true);
  result.deregistered = true;
  fs.mkdirSync(evidence, { recursive: true });
  await page.screenshot({
    path: path.join(evidence, "installed-background.png"),
  });
  await page
    .getByRole("button", { name: "Полностью завершить StoreFlow", exact: true })
    .click();
  const closed = app.waitForEvent("close");
  await page
    .getByRole("dialog", { name: "Подтверждение", exact: true })
    .getByRole("button", { name: "Подтверждение", exact: true })
    .click();
  await closed;
  exited = true;
  result.gracefulQuit = true;
  fs.writeFileSync(
    path.join(evidence, "installed-background.json"),
    JSON.stringify({ ok: true, ...result }, null, 2),
  );
  console.log(JSON.stringify({ ok: true, ...result }, null, 2));
} finally {
  if (!exited) await app.close().catch(() => {});
  if (task && !result.deregistered)
    await exec("schtasks.exe", ["/Delete", "/TN", task, "/F"], {
      windowsHide: true,
    }).catch(() => {});
  fs.rmSync(data, { recursive: true, force: true });
}
