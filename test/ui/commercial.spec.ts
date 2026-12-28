import { expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import { test } from "./profile-fixture";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
let app: ElectronApplication, page: Page, profile: string;
const call = <T>(action: string, input: unknown = {}) => page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [action, input] as const);
const nav = (name: string) => page.locator("nav").getByRole("button", { name, exact: true }).click();
test.beforeEach(async ({ profile: testProfile }) => {
  profile = testProfile;
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)); delete env.ELECTRON_RUN_AS_NODE; env.STOREFLOW_TEST_DATA = profile;
  app = await _electron.launch({ executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env });
  page = await app.firstWindow(); await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
});
test.afterEach(async () => { await app?.close(); });
test("a failed installer restores editing after the real save-and-quit preparation", async () => {
  test.skip(process.platform !== "win32", "Authenticode fixture uses the Windows system where.exe; it is never executed");
  const payload = fs.readFileSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "where.exe"));
  await app.evaluate(({ app, net, dialog, shell }, fixture) => {
    const version = app.getVersion().split(".").map(Number); version[2]++;
    const next = version.join("."), prefix = "https://github.com/Artik-HP/Excel-Business-Installer_Windows/releases/";
    net.fetch = async url => String(url).endsWith("/releases/latest") ? new Response(JSON.stringify({ tag_name: "v" + next, draft: false, prerelease: false, published_at: new Date().toISOString(), body: "Synthetic fixture", html_url: prefix + "tag/v" + next, assets: [{ id: 1, name: `StoreFlow-Setup-${next}.exe`, size: fixture.size, digest: "sha256:" + fixture.hash, browser_download_url: prefix + "download/v" + next + "/fixture.exe" }] })) : new Response(Buffer.from(fixture.content, "base64"));
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    shell.openPath = async () => "synthetic launch failure";
  }, { content: payload.toString("base64"), hash: createHash("sha256").update(payload).digest("hex"), size: payload.length });
  await call("updateCheck");
  const download = await call<{ id: string }>("updateDownload", { asset: 1 });
  await expect(call("updateInstall", { download: download.id, confirmed: true })).rejects.toThrow("Не удалось запустить установщик");
  await expect.poll(() => page.evaluate(() => document.documentElement.inert)).toBe(false);
  expect((await call<{ items: unknown[] }>("backupCenterList")).items.length).toBeGreaterThan(0);
});
test("an update downloads through the GitHub redirect in the real Electron network stack", async () => {
  const payload = Buffer.from("synthetic installer");
  const requested: string[] = [];
  const server = http.createServer((req, res) => {
    requested.push(req.url!);
    if (req.url!.includes("/download/")) { res.writeHead(302, { location: "https://release-assets.githubusercontent.com/fixture" }); res.end(); }
    else res.end(payload);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    // Only host names are replaced: the redirect is handled by Electron itself, nothing leaves this computer.
    await app.evaluate(({ app, net }, fixture) => {
      const version = app.getVersion().split(".").map(Number); version[2]++;
      const next = version.join("."), prefix = "https://github.com/Artik-HP/Excel-Business-Installer_Windows/releases/";
      const local = (url: string) => fixture.base + new URL(url).pathname;
      const fetch = net.fetch.bind(net), request = net.request.bind(net);
      net.fetch = async (url, init) => String(url).endsWith("/releases/latest") ? new Response(JSON.stringify({ tag_name: "v" + next, draft: false, prerelease: false, published_at: new Date().toISOString(), body: "Synthetic fixture", html_url: prefix + "tag/v" + next, assets: [{ id: 1, name: `StoreFlow-Setup-${next}.exe`, size: fixture.size, digest: "sha256:" + fixture.hash, browser_download_url: prefix + "download/v" + next + "/fixture.exe" }] })) : fetch(local(String(url)), init);
      net.request = options => request(typeof options === "string" ? local(options) : { ...options, url: local(options.url!) });
    }, { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hash: createHash("sha256").update(payload).digest("hex"), size: payload.length });
    await call("updateCheck");
    expect(await call("updateDownload", { asset: 1 })).toMatchObject({ bytes: payload.length });
    expect(requested.at(-1)).toBe("/fixture");
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
test("model catalogue and usage cross main IPC using the real Electron network stack", async () => {
  const server = http.createServer((_req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "synthetic-model", name: "Synthetic model", pricing: { prompt: "0.000001", completion: "0.000002" } }] })); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    await call("integrationSave", { id: "llm", enabled: true, config: { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, model: "synthetic-model" } });
    expect(await call("integrationModels")).toMatchObject([{ id: "synthetic-model", promptUsdPerToken: 0.000001 }]);
    expect(await call("integrationUsage")).toMatchObject({ requests: 0, costUsd: 0 });
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
test("verified backup, preview and dark theme use the real IPC boundary", async ({}, testInfo) => {
  await nav("Настройки"); const panel = page.getByRole("region", { name: "Центр резервного копирования и восстановления", exact: true });
  await expect(panel).toBeVisible(); await panel.getByRole("button", { name: "Создать проверенную копию", exact: true }).click();
  await expect(panel.getByRole("status")).toContainText("Копия создана и проверена");
  await panel.getByRole("button", { name: "Предпросмотр восстановления", exact: true }).first().click();
  await expect(page.getByRole("dialog")).toContainText("SHA-256");
  await page.getByRole("dialog").screenshot({ path: testInfo.outputPath("backup-preview.png") });
  await page.keyboard.press("Escape");
  await page.getByRole("combobox", { name: "Тема", exact: true }).selectOption("dark");
  await panel.screenshot({ path: testInfo.outputPath("backup-dark.png") });
});
test("connector centre starts with eight truthful disabled states and has a real settings form", async ({}, testInfo) => {
  await nav("Интеграции"); const panel = page.getByRole("region", { name: "Центр интеграций", exact: true });
  await expect(panel).toBeVisible(); const result = await call<{ items: { id: string; status: string }[] }>("connectorList");
  expect(result.items).toHaveLength(8); expect(result.items.every(i => i.status === "disabled")).toBe(true);
  await panel.getByLabel("Сервис", { exact: true }).selectOption("onec"); await expect(panel).toContainText("OData");
  await panel.screenshot({ path: testInfo.outputPath("integrations.png") });
});
test("diagnostics is written by native save dialog with no paths or credentials", async () => {
  const target = path.join(profile, "diagnostics.json");
  await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, target);
  await nav("Настройки"); await page.getByRole("button", { name: "Сохранить диагностику", exact: true }).click();
  await expect(page.getByRole("region", { name: "Обновления и диагностика" })).toContainText("отчёт сохранён");
  const report = JSON.parse(fs.readFileSync(target, "utf8")); expect(report.format).toBe("storeflow-diagnostics/1");
  expect(JSON.stringify(report)).not.toContain(profile); expect(report.license.status).toBe("trial");
});
test("raw IPC cannot install an arbitrary path, issue shell commands or bypass confirmation", async () => {
  await expect(call("updateInstall", { download: "C:/evil.exe", confirmed: true })).rejects.toThrow();
  expect(await call("connectorRun", { id: "docker", operation: "exec", payload: {}, confirmed: true })).toMatchObject({ ok: false, message: "Операция не поддерживается выбранным адаптером" });
  await expect(call("backupCenterRestore", { token: "00000000-0000-4000-8000-000000000000", components: ["database"], confirmed: false })).rejects.toThrow();
});
