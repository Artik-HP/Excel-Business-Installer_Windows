import { test, expect, _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("the backup button rejects a junction to the demo database and accepts a new file", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-backup-"));
  const profile = path.join(root, "profile");
  const alias = path.join(root, "alias");
  fs.mkdirSync(profile);
  const env: Record<string, string> = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  env.STOREFLOW_TEST_DATA = profile;
  delete env.ELECTRON_RUN_AS_NODE;
  const executablePath = process.env.STOREFLOW_PACKAGED_EXE;
  const app = await _electron.launch({ executablePath, args: executablePath ? ["--verify"] : ["."], env });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
    await page.evaluate(async () => {
      await window.storeflow.call("demo", { enabled: true });
      await window.storeflow.call("demo", { enabled: false });
    });
    const demo = path.join(profile, "demo.sqlite");
    const before = fs.readFileSync(demo);
    fs.symlinkSync(profile, alias, process.platform === "win32" ? "junction" : "dir");
    const pickSavePath = (filePath: string) => app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, filePath);
    await page.locator("nav").getByRole("button", { name: "Настройки", exact: true }).click();
    const backup = page.getByRole("button", { name: "Создать резервную копию", exact: true });
    await pickSavePath(path.join(alias, "demo.sqlite"));
    await backup.click();
    await expect(page.locator(".error-banner")).toHaveText(/Нельзя перезаписать базу приложения/);
    expect(fs.readFileSync(demo).equals(before)).toBe(true);

    const output = path.join(alias, "separate.sqlite");
    await pickSavePath(output);
    await backup.click();
    await expect.poll(() => fs.existsSync(output)).toBe(true);
    await expect(page.locator(".error-banner")).toHaveCount(0);
    expect(fs.readFileSync(output).subarray(0, 16).toString()).toBe("SQLite format 3\0");
  } finally {
    await app.close();
    if (fs.existsSync(alias)) fs.unlinkSync(alias);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
