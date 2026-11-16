import { test, expect, _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { WorkflowFile } from "../../src/shared/workflow";

test("workflow import enforces cloud-sync permissions at the IPC boundary", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-import-permissions-"));
  const env: Record<string, string> = {
    ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    STOREFLOW_TEST_DATA: dir,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env,
  });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
    const file = path.join(dir, "workflow.json");
    const workflow = {
      format: "storeflow-workflow", version: 1,
      workflow: { name: "Synthetic cloud sync", enabled: false, trigger: { kind: "manual" },
        steps: [{ id: randomUUID(), kind: "cloudSync", profile: randomUUID() }] },
    } as WorkflowFile;
    fs.writeFileSync(file, JSON.stringify(workflow));
    await app.evaluate(({ dialog }, selected) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] });
    }, file);
    const call = (action: string, input = {}) => page.evaluate(async ([key, value]) => {
      try { return { ok: true, data: await window.storeflow.call(key as never, value) }; }
      catch (e) { return { ok: false, error: String(e) }; }
    }, [action, input] as const);
    expect((await call("userCreate", { name: "Owner", pin: "123456", role: "owner" })).ok).toBe(true);
    expect((await call("userCreate", { name: "Manager", pin: "654321", role: "manager" })).ok).toBe(true);
    await call("logout");
    await call("login", { name: "Manager", pin: "654321" });
    const denied = await call("workflowImport");
    expect(denied.ok).toBe(false);
    expect(denied.error).toContain("Недостаточно прав");
    expect((await call("workflowList")).data).toEqual([]);
    // An ordinary workflow remains importable by a manager.
    workflow.workflow.steps = [{ id: randomUUID(), kind: "notify", message: "Synthetic", level: "info", retries: 0, retryDelaySec: 60 }];
    fs.writeFileSync(file, JSON.stringify(workflow));
    expect((await call("workflowImport")).ok).toBe(true);
    // Owners retain cloud-sync import; no workflow or external request is executed.
    workflow.workflow.steps = [{ id: randomUUID(), kind: "cloudSync", profile: randomUUID(), retries: 0, retryDelaySec: 60 }];
    fs.writeFileSync(file, JSON.stringify(workflow));
    await call("logout");
    await call("login", { name: "Owner", pin: "123456" });
    expect((await call("workflowImport")).ok).toBe(true);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
