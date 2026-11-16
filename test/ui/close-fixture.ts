import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

/** Keep the inspector attached until the real window-close/recovery handshake finishes. */
export async function closeFixture(app: ElectronApplication, page: Page) {
  let stdout = "";
  const stream = app.process().stdout;
  const collect = (bytes: Buffer) => { stdout = (stdout + bytes.toString()).slice(-65536); };
  stream?.on("data", collect);
  try {
    const window = await app.browserWindow(page), id = await window.evaluate(win => win.id);
    await app.evaluate(({ app, BrowserWindow, ipcMain }, id) => {
      const win = BrowserWindow.fromId(id); if (!win) throw Error("Fixture window is missing");
      const state = { requests: 0, replies: 0, accepted: 0, elapsedMs: 0 }, started = Date.now();
      const send = win.webContents.send.bind(win.webContents);
      win.webContents.send = (channel: string, ...args: unknown[]) => { if (channel === "storeflow:prepareClose") state.requests++; send(channel, ...args); };
      ipcMain.on("storeflow:closeReply", (_event, _token: unknown, ok: unknown) => { state.replies++; if (ok === true) state.accepted++; });
      app.once("will-quit", () => { state.elapsedMs = Date.now() - started; console.log("SF_NATIVE_FIXTURE_CLOSE " + JSON.stringify(state)); });
    }, id);
    const finished = app.waitForEvent("close", { timeout: 15000 });
    await window.evaluate(win => { setImmediate(() => win.close()); });
    await finished;
    await expect.poll(() => stdout.includes("SF_NATIVE_FIXTURE_CLOSE "), { timeout: 1000 }).toBe(true);
    const line = stdout.split(/\r?\n/).find(line => line.startsWith("SF_NATIVE_FIXTURE_CLOSE "))!;
    const state = JSON.parse(line.slice("SF_NATIVE_FIXTURE_CLOSE ".length)) as { requests: number; replies: number; accepted: number; elapsedMs: number };
    const receipt = test.info().outputPath("native-close.json"); fs.mkdirSync(path.dirname(receipt), { recursive: true }); fs.writeFileSync(receipt, JSON.stringify(state, null, 2));
    expect(state).toMatchObject({ requests: 1, replies: 1, accepted: 1 });
    expect(state.elapsedMs).toBeLessThan(12000);
  } finally { stream?.off("data", collect); }
}
