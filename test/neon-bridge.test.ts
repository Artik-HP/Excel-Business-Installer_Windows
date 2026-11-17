import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createBridge, snapshotHash, snapshotProblem, MIGRATION_SQL } from "../server/neon-bridge/server.mjs";

const TOKEN = "synthetic-neon-bridge-token-32-characters";
const servers: Server[] = [];
afterEach(async () => { for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); } });
async function fixture(options: { fail?: boolean; corrupt?: boolean } = {}) {
  const state = new Map<string, Record<string, unknown>>();
  const imports: string[] = [];
  const query = vi.fn(async (sql: string, params: unknown[]) => {
    if (options.fail) throw new Error("postgresql://real:secret@private/db");
    if (sql.startsWith("SELECT 1")) return [{ ok: 1 }];
    if (sql.includes("WHERE id")) return state.has(String(params[0])) ? [{ ...state.get(String(params[0]))!, ...(options.corrupt ? { sha256: "bad" } : {}) }] : [];
    return [...state.values()].map(row => ({ id: row.id, sha256: row.sha256, created_at: row.created_at }));
  });
  const transaction = vi.fn(async (statements: { text: string; params: unknown[] }[]) => {
    if (options.fail) throw new Error("database secret");
    const [id, sha256, source] = statements[0].params;
    const key = String(id);
    const newSnapshot = !state.has(key);
    if (newSnapshot) state.set(key, { id, sha256, snapshot: JSON.parse(String(source)), created_at: "2026-11-02T00:00:00Z" });
    if (statements[0].text.includes("FROM inserted")) {
      if (newSnapshot) imports.push(key);
      return [[], [state.get(key)!]];
    }
    imports.push(key);
    return [[state.get(String(id))!], []];
  });
  const server = createBridge({ token: TOKEN, query, transaction }); servers.push(server);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (route: string, body?: unknown, headers: Record<string, string> = {}) => fetch(root + route, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { state, imports, query, transaction, server, request };
}
describe("Neon bridge", () => {
  it.each(["privateKey", "private_key", "secret", "authorization", "passphrase", "credential", "connectionString"])("rejects obvious secret field %s before database use", key => expect(snapshotProblem({ nested: { [key]: "synthetic-value" } })).not.toBeNull());
  it("refuses a short administrative secret", () => expect(() => createBridge({ token: "short", query: async () => [], transaction: async () => [] })).toThrow("32"));
  it("requires authentication before every route, including health", async () => { const f = await fixture(); expect((await f.request("/health", undefined, { authorization: "Bearer wrong" })).status).toBe(401); expect(f.query).not.toHaveBeenCalled(); });
  it("blocks browser-origin calls", async () => { const f = await fixture(); expect((await f.request("/health", undefined, { origin: "https://other.invalid" })).status).toBe(403); });
  it("health tests actual database connectivity", async () => { const f = await fixture(); const response = await f.request("/health"); expect(response.status).toBe(200); expect(f.query).toHaveBeenCalledWith("SELECT 1 AS ok", []); });
  it("masks database connection error details", async () => { const f = await fixture({ fail: true }); const response = await f.request("/health"); expect(response.status).toBe(503); expect(await response.text()).not.toContain("secret"); });
  it("uses schema migration SQL with immutable snapshot keys and separate audit", () => { expect(MIGRATION_SQL).toHaveLength(2); expect(MIGRATION_SQL[0]).toContain("PRIMARY KEY"); expect(MIGRATION_SQL[1]).toContain("storeflow_bridge_audit"); });
  it("stores and exports a validated JSON snapshot, checking the hash", async () => { const f = await fixture(), snapshot = { products: [{ sku: "A", quantity: 1000 }] }; const saved = await f.request("/snapshots", { id: "day1", snapshot }); expect(saved.status).toBe(200); const read = await f.request("/snapshots/day1"); expect(read.status).toBe(200); expect((await read.json()).snapshot).toEqual(snapshot); expect(f.transaction.mock.calls[0][0][0].params[2]).toBe(JSON.stringify(snapshot)); });
  it("canonical hash tolerates PostgreSQL JSONB key ordering", () => expect(snapshotHash({ b: 2, a: { z: 3, c: 1 } })).toBe(snapshotHash({ a: { c: 1, z: 3 }, b: 2 })));
  it("retries the same id and content without duplicating the snapshot or its import record", async () => { const f = await fixture(), body = { id: "day1", snapshot: { items: [] } }; expect((await f.request("/snapshots", body)).status).toBe(200); expect((await f.request("/snapshots", body)).status).toBe(200); expect(f.state.size).toBe(1); expect(f.imports).toEqual(["day1"]); });
  it("does not overwrite or record a rejected snapshot on id collision", async () => { const f = await fixture(); await f.request("/snapshots", { id: "day1", snapshot: { a: 1 } }); expect((await f.request("/snapshots", { id: "day1", snapshot: { a: 2 } })).status).toBe(409); expect(f.state.get("day1")?.snapshot).toEqual({ a: 1 }); expect(f.imports).toEqual(["day1"]); });
  it("rejects a corrupted stored snapshot during export", async () => { const f = await fixture({ corrupt: true }); await f.request("/snapshots", { id: "day1", snapshot: { a: 1 } }); expect((await f.request("/snapshots/day1")).status).toBe(409); });
  it.each([{ password: "secret" }, { nested: { apiKey: "secret" } }, { url: "postgresql://secret@db/db" }, []])("rejects confidential or unsupported snapshot %j", async snapshot => { const f = await fixture(); expect((await f.request("/snapshots", { id: "a", snapshot })).status).toBe(400); expect(f.transaction).not.toHaveBeenCalled(); });
  it("rejects oversized snapshots", () => expect(snapshotProblem({ value: "x".repeat(200001) })).toContain("200"));
  it("rejects extra fields such as arbitrary SQL", async () => { const f = await fixture(); expect((await f.request("/snapshots", { id: "a", snapshot: {}, sql: "DROP TABLE" })).status).toBe(400); expect(f.transaction).not.toHaveBeenCalled(); });
  it("does not accept commands or parameters through URL", async () => { const f = await fixture(); expect((await f.request("/health?sql=DROP")).status).toBe(400); expect((await f.request("/unknown")).status).toBe(404); });
  it("returns not found for missing snapshot", async () => { const f = await fixture(); expect((await f.request("/snapshots/missing")).status).toBe(404); });
  it.each(["text/plain", "application/jsonp"])("rejects non-JSON imports with content type %s", async type => { const f = await fixture(); expect((await f.request("/snapshots", { id: "a", snapshot: {} }, { "content-type": type })).status).toBe(415); expect(f.transaction).not.toHaveBeenCalled(); });
  it("responds with 413 for an oversized request body before calling the database", async () => {
    const f = await fixture();
    const response = await f.request("/snapshots", { id: "a", snapshot: { value: "x".repeat(211000) } });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "body too large" });
    expect(f.transaction).not.toHaveBeenCalled();
  });
  it("lists metadata without exporting business rows", async () => { const f = await fixture(); await f.request("/snapshots", { id: "a", snapshot: { business: "private" } }); const response = await f.request("/snapshots"); expect(await response.text()).not.toContain("private"); });
  it("rate limits the authenticated bridge", async () => { const f = await fixture(); for (let i = 0; i < 60; i++) await f.request("/health"); expect((await f.request("/health")).status).toBe(429); });
});
