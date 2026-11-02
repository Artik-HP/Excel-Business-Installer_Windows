import { test, expect, _electron } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { Service } from "../../src/core/service";
import { Licensing } from "../../src/core/licensing";
import { createHash } from "node:crypto";
test("background: scheduled reports execute without a BrowserWindow, one instance, then UI can reopen", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-bg-ui-"));
  const data = path.join(root, "data");
  const out = path.join(root, "reports");
  fs.mkdirSync(data);
  fs.mkdirSync(out);
  const svc = new Service(data);
  const folder = svc.workflow.registerFolder(out);
  const job = svc.workflow.save(undefined, {
    name: "Background report",
    enabled: true,
    trigger: { kind: "interval", minutes: 5 },
    steps: [
      {
        id: randomUUID(),
        kind: "export",
        what: { kind: "report", report: "sales" },
        format: "csv",
        days: 30,
        folder: folder.id,
        name: "background",
        retries: 0,
        retryDelaySec: 60,
      },
    ],
  });
  svc.db.run(
    "UPDATE workflows SET last_fired=? WHERE id=?",
    new Date(Date.now() - 360000).toISOString(),
    job.id,
  );
  svc.db.run("INSERT OR REPLACE INTO settings VALUES('autoBackup','daily')");
  svc.workflow.dispose();
  svc.db.close();
  // Fixture represents a profile whose user already started the trial.
  // A background-only first launch intentionally must not grant a new trial.
  const accessRoot = process.env.STOREFLOW_PACKAGED_EXE
    ? path.join(process.env.STOREFLOW_VERIFICATION_ROOT!, createHash("sha256").update(data).digest("hex")) : data;
  new Licensing({ files: process.env.STOREFLOW_PACKAGED_EXE ? [path.join(accessRoot, "a.json"), path.join(accessRoot, "b.json")] : [path.join(data, "access-primary.json"), path.join(data, "access-mirror.json")], publicKey: "", start: true });
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (e): e is [string, string] => e[1] !== undefined,
      ),
    ),
    STOREFLOW_TEST_DATA: data,
    STOREFLOW_TEST_FAST_POLL: "1",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const executable = process.env.STOREFLOW_PACKAGED_EXE;
  const electronExe =
    executable ?? (createRequire(import.meta.url)("electron") as string);
  const app = await _electron.launch({
    executablePath: electronExe,
    args: executable
      ? ["--verify", "--background-worker"]
      : [".", "--background-worker"],
    env,
  });
  try {
    await expect
      .poll(
        () => fs.readdirSync(out).filter((f) => f.endsWith(".csv")).length,
        { timeout: 30000 },
      )
      .toBe(1);
    expect(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every((w) => !w.isVisible()),
      ),
    ).toBe(true);
    expect(
      await app.evaluate(
        ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
      ),
    ).toBe(0);
    await expect
      .poll(
        () =>
          fs.existsSync(path.join(data, "backups")) &&
          fs
            .readdirSync(path.join(data, "backups"))
            .some((f) => /^storeflow-\d+\.sqlite$/.test(f)),
      )
      .toBe(true);
    const runSecond = async (background: boolean) => {
      const args = [
        ...(executable ? ["--verify"] : ["."]),
        ...(background ? ["--background"] : []),
      ];
      const child = spawn(electronExe, args, {
        env,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let output = "";
      child.stdout.on("data", (s) => (output += s));
      child.stderr.on("data", (s) => (output += s));
      await new Promise<void>((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code) =>
          code === 0
            ? resolve()
            : reject(new Error("Second Electron exit " + code + ": " + output)),
        );
      });
    };
    await runSecond(true);
    expect(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every((w) => !w.isVisible()),
      ),
    ).toBe(true);
    expect(fs.readdirSync(out).filter((f) => f.endsWith(".csv"))).toHaveLength(
      1,
    );
    await runSecond(false);
    await expect
      .poll(
        () =>
          app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().some(
              (w) =>
                w.isVisible() &&
                w.webContents.getURL().endsWith("/renderer/index.html"),
            ),
          ),
        { timeout: 10000 },
      )
      .toBe(true);
    await expect
      .poll(() =>
        app.evaluate(async ({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()
            .find((w) => w.isVisible())!
            .webContents.executeJavaScript(
              'Array.from(document.querySelectorAll("h1,h2")).some(n=>n.textContent==="Главная")',
            ),
        ),
      )
      .toBe(true);
    const runs = (await app.evaluate(async ({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.isVisible())!
        .webContents.executeJavaScript(
          'window.storeflow.call("workflowRuns",{limit:20})',
        ),
    )) as { status: string }[];
    expect(runs.some((r) => r.status === "done")).toBe(true);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
