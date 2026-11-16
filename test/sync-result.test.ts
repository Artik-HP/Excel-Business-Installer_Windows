import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Connections, libraryWriteOptions } from "../src/core/connections";
import { ConnectionStore } from "../src/core/connections/store";
import { SyncProfiles } from "../src/core/connections/sync";
import { Service } from "../src/core/service";
import { randomUUID } from "node:crypto";

const dirs: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
async function harness() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-pass5-sync-"));
  dirs.push(root);
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  const store = new ConnectionStore(path.join(data, "vault.json"), { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() });
  const id = store.save({ name: "Local", provider: "rest", baseUrl: "http://127.0.0.1:9999/", clientId: "", tenant: "common" }).id;
  const connections = new Connections(store, async () => new Response(JSON.stringify([{ SKU: "007", Name: "Чай" }])), async () => {}, libraryWriteOptions);
  const profiles = new SyncProfiles(data, connections);
  const output = path.join(root, "output.csv");
  const rows = await profiles.save({ id, direction: "download", resource: "data", range: "" }, output);
  const history = path.join(data, "sync-profiles.json");
  const original = fs.readFileSync(history);
  return { connections, profiles, output, history, original, profileId: rows[0].id };
}
function breakHistory(h: Awaited<ReturnType<typeof harness>>, fault: "read" | "write") {
  if (fault === "read") fs.writeFileSync(h.history, "damaged history");
  else {
    const rename = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to) === h.history) throw Object.assign(new Error("synthetic history write failure"), { code: "EACCES" });
      return rename(from, to);
    });
  }
}
describe("sync outcome survives a history failure", () => {
  it("records a completed-transfer warning in workflow history without retrying the transfer", async () => {
    const h = await harness();
    const svc = new Service(path.dirname(h.history));
    let calls = 0;
    const download = h.connections.download.bind(h.connections);
    vi.spyOn(h.connections, "download").mockImplementation(async (...args) => {
      calls++;
      const result = await download(...args);
      breakHistory(h, "read");
      return result;
    });
    svc.host = { exec: async (fn) => fn(), event: () => {}, sync: (id) => h.profiles.run(id) };
    try {
      const workflow = svc.workflow.save(undefined, { name: "Pass5 sync", enabled: true, trigger: { kind: "manual" }, steps: [{ id: randomUUID(), kind: "cloudSync", profile: h.profileId, retries: 2, retryDelaySec: 5 }] });
      const run = svc.workflow.run(workflow.id);
      svc.workflow.pump();
      await svc.workflow.settle();
      const detail = svc.workflow.detail(run.id);
      expect(detail.status).toBe("done");
      expect(calls).toBe(1);
      expect(detail.log.some(entry => entry.message.includes("Синхронизация выполнена"))).toBe(true);
    } finally { svc.workflow.dispose(); svc.db.close(); }
  });
  it.each(["read", "write"] as const)("completed download returns its result and a warning after history %s failure", async (fault) => {
    const h = await harness();
    const download = h.connections.download.bind(h.connections);
    vi.spyOn(h.connections, "download").mockImplementation(async (...args) => { const result = await download(...args); breakHistory(h, fault); return result; });
    await expect(h.profiles.run(h.profileId)).resolves.toMatchObject({ fileName: "output.csv", rows: 1, warning: expect.stringMatching(/Синхронизация выполнена/) });
    expect(fs.readFileSync(h.output, "utf8")).toContain("007;Чай");
    expect(fs.readFileSync(h.history)).toEqual(fault === "read" ? Buffer.from("damaged history") : h.original);
    vi.restoreAllMocks();
    fs.writeFileSync(h.history, h.original);
    // The per-file lock is released even after bookkeeping fails.
    await expect(h.profiles.run(h.profileId)).resolves.toMatchObject({ fileName: "output.csv", rows: 1 });
    expect(h.profiles.list()[0].lastRun?.ok).toBe(true);
  });
  it.each(["read", "write"] as const)("preserves the primary transfer error after history %s failure", async (fault) => {
    const h = await harness();
    const primary = new Error("synthetic primary transfer failure");
    vi.spyOn(h.connections, "download").mockImplementation(async () => { breakHistory(h, fault); throw primary; });
    await expect(h.profiles.run(h.profileId)).rejects.toBe(primary);
    expect(fs.existsSync(h.output)).toBe(false);
  });
});
