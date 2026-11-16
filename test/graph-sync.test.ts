import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ConnectionHttp } from "../src/core/connections/http";
import {
  createProviders,
  type Requester,
} from "../src/core/connections/providers";
import { ConnectionStore } from "../src/core/connections/store";
import { Connections, libraryWriteOptions } from "../src/core/connections";
import { connectionConfig } from "../src/shared/connections";
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const config = connectionConfig.parse({
  name: "Drive",
  provider: "oneDrive",
  clientId: "test",
});
const url = "https://test.up.1drv.com/upload?ticket=SYNTHETIC";

describe("Graph upload sessions", () => {
  it("uploads 5 MiB fragments without forwarding an OAuth header", async () => {
    const ranges: string[] = [],
      size = 11 * 1024 * 1024;
    const http = new ConnectionHttp(async (target, init) => {
      expect(target).toBe(url);
      expect(new Headers(init.headers).has("authorization")).toBe(false);
      const range = new Headers(init.headers).get("Content-Range")!;
      ranges.push(range);
      const end = Number(range.match(/-(\d+)\//)![1]);
      return end + 1 === size
        ? json({ id: "file" }, 201)
        : json({ nextExpectedRanges: [`${end + 1}-`] }, 202);
    });
    const request: Requester = async (target, init) => {
      expect(target).toContain("/createUploadSession");
      expect(init?.method).toBe("POST");
      return json({
        uploadUrl: url,
        expirationDateTime: new Date(Date.now() + 3600000).toISOString(),
      });
    };
    await createProviders(http)
      .get("oneDrive")
      .upload(config, "report.xlsx", "", Buffer.alloc(size), request);
    expect(ranges).toEqual([
      `bytes 0-5242879/${size}`,
      `bytes 5242880-10485759/${size}`,
      `bytes 10485760-${size - 1}/${size}`,
    ]);
  });
  it("resumes the persisted session after recreating Connections and verifies the remote offset", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-graph-"));
    dirs.push(dir);
    const store = new ConnectionStore(path.join(dir, "connections.json"), {
      available: () => true,
      encrypt: (s) => Buffer.from(s),
      decrypt: (b) => b.toString(),
    });
    const info = store.save(config);
    store.setSecret(info.id, {
      tokens: { access: "BEARER", expires: Date.now() + 3600000 },
    });
    const file = path.join(dir, "report.xlsx"),
      size = 6 * 1024 * 1024;
    fs.writeFileSync(file, Buffer.alloc(size));
    let created = 0,
      failed = false;
    const ranges: string[] = [];
    const transport = async (target: string, init: RequestInit) => {
      if (target.includes("createUploadSession")) {
        created++;
        expect(new Headers(init.headers).get("Authorization")).toBe(
          "Bearer BEARER",
        );
        return json({
          uploadUrl: url,
          expirationDateTime: new Date(Date.now() + 3600000).toISOString(),
        });
      }
      expect(new Headers(init.headers).has("Authorization")).toBe(false);
      if (init.method === "GET")
        return json({ nextExpectedRanges: ["5242880-"] });
      const range = new Headers(init.headers).get("Content-Range")!;
      ranges.push(range);
      if (range.startsWith("bytes 0-"))
        return json({ nextExpectedRanges: ["5242880-"] }, 202);
      if (!failed) {
        failed = true;
        throw new Error("SYNTHETIC NETWORK FAILURE");
      }
      return json({ id: "done" }, 201);
    };
    const first = new Connections(
      store,
      transport,
      async () => {},
      libraryWriteOptions,
    );
    await expect(
      first.upload(info.id, "report.xlsx", "", file),
    ).rejects.toThrow("соединения");
    expect(
      fs.readFileSync(path.join(dir, "connections.json"), "utf8"),
    ).not.toContain(url);
    const next = new Connections(
      new ConnectionStore(path.join(dir, "connections.json"), {
        available: () => true,
        encrypt: (s) => Buffer.from(s),
        decrypt: (b) => b.toString(),
      }),
      transport,
      async () => {},
      libraryWriteOptions,
    );
    await next.upload(info.id, "report.xlsx", "", file);
    expect(created).toBe(1);
    expect(ranges.filter((r) => r.startsWith("bytes 0-"))).toHaveLength(1);
    expect(Object.keys(store.secret(info.id).uploads ?? {})).toHaveLength(0);
  });
  it("rejects an upload capability pointing outside Microsoft before sending any fragment", async () => {
    let sent = false;
    const http = new ConnectionHttp(async () => {
      sent = true;
      return json({});
    });
    await expect(
      createProviders(http)
        .get("oneDrive")
        .upload(config, "a.xlsx", "", Buffer.alloc(5 * 1024 * 1024), async () =>
          json({
            uploadUrl: "https://attacker.example/upload",
            expirationDateTime: new Date(Date.now() + 100000).toISOString(),
          }),
        ),
    ).rejects.toThrow("недоверенную");
    expect(sent).toBe(false);
  });
});
describe("Graph delta", () => {
  it("reads every page, preserves deletions and advances the checkpoint only after a complete response", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-delta-"));
    dirs.push(dir);
    const store = new ConnectionStore(path.join(dir, "connections.json"), {
      available: () => true,
      encrypt: (s) => Buffer.from(s),
      decrypt: (b) => b.toString(),
    });
    const info = store.save(config);
    store.setSecret(info.id, {
      tokens: { access: "ACCESS", expires: Date.now() + 3600000 },
    });
    const cursor =
        "https://graph.microsoft.com/v1.0/me/drive/root/delta?token=2",
      next = "https://graph.microsoft.com/v1.0/me/drive/root/delta?page=2";
    const calls: string[] = [];
    const cx = new Connections(
      store,
      async (target) => {
        calls.push(target);
        if (target === cursor)
          return json({ value: [], "@odata.deltaLink": cursor });
        if (target === next)
          return json({
            value: [{ id: "B", deleted: {} }],
            "@odata.deltaLink": cursor,
          });
        return json({
          value: [{ id: "A", name: "a.xlsx" }],
          "@odata.nextLink": next,
        });
      },
      async () => {},
      libraryWriteOptions,
    );
    expect(await cx.changes(info.id, "")).toEqual([
      { id: "A", name: "a.xlsx", type: "file" },
      { id: "B", name: "B", type: "deleted" },
    ]);
    expect(await cx.changes(info.id, "")).toEqual([]);
    expect(calls.at(-1)).toBe(cursor);
    const bad = new Connections(
      store,
      async () =>
        json({ value: [], "@odata.nextLink": "https://attacker.example/next" }),
      async () => {},
      libraryWriteOptions,
    );
    await expect(bad.changes(info.id, "")).rejects.toThrow("недоверенную");
    expect(store.entry(info.id).delta?.[""]).toBe(cursor);
  });
  it("rejects silent page truncation", async () => {
    const http = new ConnectionHttp(async () => json({}));
    let page = 0;
    await expect(
      createProviders(http)
        .get("oneDrive")
        .inspect(config, "", async () =>
          json({
            value: [],
            "@odata.nextLink": `https://graph.microsoft.com/v1.0/me/drive/root/children?page=${++page}`,
          }),
        ),
    ).rejects.toThrow("превышает");
    expect(page).toBe(20);
  });
});
