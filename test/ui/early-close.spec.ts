import {test, expect, _electron, type ElectronApplication} from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let app: ElectronApplication;
let root: string;
let closed = false;
let stdout = "";
test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-early-close-"));
  const env: Record<string, string> = {...Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined)), STOREFLOW_TEST_DATA: path.join(root, "profile")};
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env});
  closed = false;
  stdout = "";
  app.on("close", () => {closed = true;});
  app.process().stdout?.on("data", bytes => {stdout += String(bytes);});
  await expect((await app.firstWindow()).getByRole("heading", {name: "Главная", exact: true})).toBeVisible();
});
test.afterEach(async () => {
  if (!closed) await app.close();
  const target = path.resolve(root);
  if (path.dirname(target).toLowerCase() !== path.resolve(os.tmpdir()).toLowerCase() || !path.basename(target).startsWith("sf-early-close-")) throw new Error("Unsafe early-close cleanup");
  fs.rmSync(target, {recursive: true, force: true, maxRetries: 20, retryDelay: 200});
});

async function closeDuringLoad(duplicate: boolean, neverReady = false) {
  const finished = app.waitForEvent("close");
  await app.evaluate(({app, BrowserWindow, ipcMain, dialog}, input) => {
    const win = BrowserWindow.getAllWindows()[0];
    const state = {sends: 0, replies: 0, warnings: [] as string[], closeAt: 0, elapsed: 0};
    const send = win.webContents.send.bind(win.webContents);
    win.webContents.send = (channel: string, ...args: unknown[]) => {
      if (channel === "storeflow:prepareClose") {
        state.sends++;
        send(channel, ...args);
        if (input.duplicate) send(channel, ...args);
        return;
      }
      send(channel, ...args);
    };
    ipcMain.on("storeflow:closeReply", () => {state.replies++;});
    dialog.showMessageBox = async (...args: unknown[]) => {
      state.warnings.push((args.at(-1) as {message: string}).message);
      return {response: 2, checkboxChecked: false};
    };
    // Hold the actual JS request so closing definitely precedes registration.
    // This hook exists only in the test process, including a real packaged EXE.
    win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
      if (details.resourceType === "script") setTimeout(() => callback({cancel: false}), input.neverReady ? 25000 : 500);
      else callback({cancel: false});
    });
    win.webContents.once("did-start-navigation", () => {
      setImmediate(() => {
        state.closeAt = Date.now();
        win.close();
        if (input.duplicate) {win.close(); win.close();}
      });
    });
    app.once("will-quit", () => {
      state.elapsed = Date.now() - state.closeAt;
      console.log("SF_EARLY_CLOSE " + JSON.stringify(state));
    });
    win.reload();
  }, {duplicate, neverReady});
  await finished;
  const line = stdout.split(/\r?\n/).find(x => x.startsWith("SF_EARLY_CLOSE "));
  expect(line, stdout).toBeDefined();
  const state = JSON.parse(line!.slice("SF_EARLY_CLOSE ".length)) as {sends:number;replies:number;warnings:string[];elapsed:number};
  fs.writeFileSync(test.info().outputPath("close-state.json"), JSON.stringify(state, null, 2));
  return state;
}

test("close before the renderer guard is installed waits for readiness and exits without a warning", async () => {
  const state = await closeDuringLoad(false);
  expect(state.warnings).toEqual([]);
  expect(state.sends).toBe(1);
  expect(state.replies).toBe(1);
  expect(state.elapsed).toBeLessThan(12000);
});
test("repeated close and duplicate delivery prepare the same request only once", async () => {
  const state = await closeDuringLoad(true);
  expect(state.warnings).toEqual([]);
  expect(state.sends).toBe(1);
  expect(state.replies).toBe(1);
  expect(state.elapsed).toBeLessThan(12000);
});
test("a renderer that never installs the guard retains the bounded warning instead of silently skipping recovery", async () => {
  const state = await closeDuringLoad(false, true);
  expect(state.sends).toBe(0);
  expect(state.replies).toBe(0);
  expect(state.warnings).toHaveLength(1);
  expect(state.warnings[0]).toContain("Последние изменения могут быть потеряны");
  expect(state.elapsed).toBeGreaterThanOrEqual(19000);
  expect(state.elapsed).toBeLessThan(28000);
});
