import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { taskXml, BackgroundSettings } from "../src/core/background";
import { Service } from "../src/core/service";
import { ConnectionStore } from "../src/core/connections/store";
import { Connections, libraryWriteOptions } from "../src/core/connections";
import { SyncProfiles } from "../src/core/connections/sync";
const dirs: string[] = [];
const services: Service[] = [];
const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-bg-"));
  dirs.push(dir);
  return dir;
};
afterEach(async () => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    await s.workflow.settle();
    s.db.close();
  }
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});
it("builds a least-privilege user task with no credentials, no time limit and no parallel instances", () => {
  const value = taskXml(
    "C:\\Program Files\\A & B\\StoreFlow.exe",
    "DOMAIN\\Test",
  );
  expect(value).toContain("A &amp; B");
  expect(value).toContain("InteractiveToken");
  expect(value).toContain("LeastPrivilege");
  expect(value).toContain("IgnoreNew");
  expect(value).toContain("PT0S");
  expect(value).toContain("--background");
  expect(value).not.toContain("Password");
});
it("registers/removes only its own task and persists settings only after successful registration", async () => {
  const dir = tmp();
  const calls: { exe: string; args: string[] }[] = [];
  const settings = new BackgroundSettings(
    dir,
    "C:\\Apps\\StoreFlow.exe",
    true,
    async (exe, args) => {
      calls.push({ exe, args });
      if (exe === "whoami.exe") return "DOMAIN\\Test";
      if (args.includes("/Create")) {
        const file = args[args.indexOf("/XML") + 1];
        expect(fs.readFileSync(file, "utf16le")).toContain("--background");
      }
      return "OK";
    },
  );
  await settings.set(true);
  expect(settings.enabled).toBe(true);
  await settings.set(false);
  expect(settings.enabled).toBe(false);
  expect(
    calls
      .filter((c) => c.exe === "schtasks.exe")
      .every((c) => c.args.includes(settings.taskName)),
  ).toBe(true);
  const failed = new BackgroundSettings(
    tmp(),
    "C:\\Apps\\StoreFlow.exe",
    true,
    async () => {
      throw new Error("Access denied");
    },
  );
  await expect(failed.set(true)).rejects.toThrow("denied");
  expect(failed.enabled).toBe(false);
});
it("runs an API synchronization step through the existing workflow journal and retry engine", async () => {
  const svc = new Service(tmp());
  services.push(svc);
  let calls = 0;
  svc.host = {
    exec: async (fn) => fn(),
    event: () => {},
    sync: async () => {
      calls++;
      if (calls === 1) throw new Error("Offline");
      return { ok: true };
    },
  };
  const now = new Date();
  svc.workflow.clock = () => now;
  const workflow = svc.workflow.save(undefined, {
    name: "Cloud",
    enabled: true,
    trigger: { kind: "manual" },
    steps: [
      {
        id: randomUUID(),
        kind: "cloudSync",
        profile: randomUUID(),
        retries: 1,
        retryDelaySec: 5,
      },
    ],
  });
  const run = svc.workflow.run(workflow.id);
  svc.workflow.pump();
  await svc.workflow.settle();
  expect(svc.workflow.detail(run.id).status).toBe("queued");
  now.setSeconds(now.getSeconds() + 6);
  svc.workflow.pump();
  await svc.workflow.settle();
  expect(calls).toBe(2);
  expect(svc.workflow.detail(run.id).status).toBe("done");
});
it("serializes synchronization and keeps a backup of an existing local file", async () => {
  const root = tmp();
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  const store = new ConnectionStore(path.join(data, "vault.json"), {
    available: () => true,
    encrypt: (s) => Buffer.from(s),
    decrypt: (b) => b.toString(),
  });
  const id = store.save({
    name: "REST",
    provider: "rest",
    baseUrl: "http://127.0.0.1:9999/",
    clientId: "",
    tenant: "common",
  }).id;
  const connections = new Connections(
    store,
    async () => {
      await new Promise((r) => setTimeout(r, 15));
      return new Response(
        JSON.stringify([
          ["SKU", "Name"],
          ["007", "Tea"],
        ]),
      );
    },
    async () => {},
    libraryWriteOptions,
  );
  const profiles = new SyncProfiles(data, connections);
  const file = path.join(root, "table.csv");
  fs.writeFileSync(file, "original");
  const rows = await profiles.save(
    { id, direction: "download", resource: "data", range: "" },
    file,
  );
  const first = profiles.run(rows[0].id);
  await expect(profiles.run(rows[0].id)).rejects.toThrow("уже выполняется");
  await first;
  expect(profiles.list()[0].lastRun?.ok).toBe(true);
  expect(fs.readdirSync(root).some((s) => s.includes("before-sync"))).toBe(
    true,
  );
  expect(fs.readFileSync(file, "utf8")).toContain("Tea");
  await expect(
    profiles.save(
      { id, direction: "upload", resource: "data", range: "" },
      file,
    ),
  ).rejects.toThrow("идемпотентного");
});
