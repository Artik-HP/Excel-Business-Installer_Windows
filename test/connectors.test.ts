import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { connectorActions, connectorBaseProblem, connectorConfigSchema, type ConnectorConfig, type ConnectorId, type ConnectorResult } from "../src/shared/connectors";
import { ConnectorHub } from "../src/core/connectors";
import { ConnectorStore } from "../src/core/connectors/store";
import { connectorJson, redactConnectorData } from "../src/core/connectors/http";
import type { Cipher } from "../src/core/integrations/store";
import type { FetchLike } from "../src/core/integrations/http";

const dirs: string[] = [];
const testRoot = path.resolve("local-work/stages/20261102-commercial/connector-tests");
const TOKEN = "test-only-connector-secret";
const cipher: Cipher = { available: () => true, encrypt: value => Buffer.from([...value].reverse().join("")), decrypt: value => [...value.toString()].reverse().join("") };
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) { if (!dir.startsWith(testRoot + path.sep)) throw new Error("Unsafe test cleanup"); fs.rmSync(dir, { recursive: true, force: true }); }
});
function tempFile() { fs.mkdirSync(testRoot, { recursive: true }); const dir = fs.mkdtempSync(path.join(testRoot, "case-")); dirs.push(dir); return path.join(dir, "connectors.json"); }
const config = (change: Partial<ConnectorConfig> = {}) => connectorConfigSchema.parse({ baseUrl: "https://example.invalid/odata/standard.odata", owner: "owner", repo: "repo", projectId: "project", resourceId: "resource", teamId: "team", entity: "Catalog_Products", ...change });
function fixture(id: ConnectorId = "github", data: unknown = [], change: Partial<ConnectorConfig> = {}, status = 200) {
  const file = tempFile(), store = new ConnectorStore(file, cipher), seen: { url: string; init: Parameters<FetchLike>[1] }[] = [];
  store.save(id, true, config(change)); if (id !== "docker") store.setSecret(id, TOKEN);
  const request: FetchLike = async (url, init) => { seen.push({ url, init }); return new Response(JSON.stringify(data), { status }); };
  const docker = vi.fn(async () => '"24.0.0"');
  const hub = new ConnectorHub(store, request, docker, () => 100000);
  const run = (operation: string, payload: unknown = {}, confirmed = false) => hub.handle("connectorRun", { id, operation, payload, confirmed }) as Promise<ConnectorResult>;
  return { file, store, hub, seen, request, docker, run };
}

describe("Connector validation and encrypted store", () => {
  it.each(["http://example.org", "https://user:pass@example.org", "https://example.org?a=token", "https://example.org/#fragment", "postgresql://db/test", "file:///secret"])('rejects unsafe endpoint %s', value => { expect(connectorBaseProblem(value)).not.toBeNull(); expect(connectorConfigSchema.safeParse({ baseUrl: value }).success).toBe(false); });
  it.each(["https://example.org/api", "http://localhost:9000/api", "http://127.0.0.1:9000", "http://[::1]:9000", ""])('accepts safe endpoint %s', value => expect(connectorBaseProblem(value)).toBeNull());
  it("does not accept token fields in regular settings", () => expect(connectorActions.connectorSave.safeParse({ id: "github", enabled: true, config: { token: TOKEN } }).success).toBe(false));
  it("rejects command and path injection in identifiers", () => { expect(connectorConfigSchema.safeParse({ resourceId: "app; shutdown" }).success).toBe(false); expect(connectorConfigSchema.safeParse({ entity: "../private" }).success).toBe(false); });
  it("never exposes a configured secret in list or stored plaintext", () => { const f = fixture(); expect(f.store.get("github").secret).toBe(true); expect(JSON.stringify(f.store.list())).not.toContain(TOKEN); expect(fs.readFileSync(f.file, "utf8")).not.toContain(TOKEN); });
  it("rejects saving secret when Windows encryption unavailable", () => { const file = tempFile(), store = new ConnectorStore(file, { ...cipher, available: () => false }); expect(() => store.setSecret("github", TOKEN)).toThrow("Шифрование"); expect(fs.existsSync(file)).toBe(false); });
  it("preserves a corrupt settings file without replacement", () => { const file = tempFile(); fs.writeFileSync(file, "{broken"); const store = new ConnectorStore(file, cipher); expect(() => store.save("github", true, config())).toThrow("целостность"); expect(fs.readFileSync(file, "utf8")).toBe("{broken"); });
  it("shows pending until tested, and invalidates status when settings change", async () => { const f = fixture("github", { id: 1, full_name: "owner/repo" }); expect(f.store.get("github").status).toBe("pending"); await f.run("test"); expect(f.store.get("github").status).toBe("connected"); f.store.save("github", true, config({ repo: "changed" })); expect(f.store.get("github").status).toBe("pending"); });
  it("changing a token invalidates earlier access verification", async () => { const f = fixture("github", { id: 1 }); await f.run("test"); f.store.setSecret("github", "new-test-token"); expect(f.store.get("github").status).toBe("pending"); });
  it("disconnect clears token and disables connector", async () => { const f = fixture(); await f.hub.handle("connectorDisconnect", { id: "github" }); expect(f.store.secret("github")).toBeNull(); expect(f.store.get("github").status).toBe("disabled"); });
  it("refuses normal operations when disabled but allows an explicit access test", async () => { const f = fixture("github", { id: 1 }); f.store.save("github", false, config()); expect((await f.run("commits")).ok).toBe(false); expect(f.seen).toHaveLength(0); expect((await f.run("test")).ok).toBe(true); });
});

describe("Read adapter contracts", () => {
  it.each([
    ["github", "branches", [], "/repos/owner/repo/branches?per_page=50"],
    ["github", "commits", [{ sha: "sha", commit: { message: "change" } }], "/repos/owner/repo/commits?per_page=30"],
    ["github", "ci", { workflow_runs: [{ id: 1, conclusion: "success" }] }, "/repos/owner/repo/actions/runs?per_page=30"],
    ["github", "releases", [{ tag_name: "v5.4.0" }], "/repos/owner/repo/releases?per_page=30"],
    ["github", "issues", [], "/repos/owner/repo/issues?state=all&per_page=50"],
    ["github", "pulls", [], "/repos/owner/repo/pulls?state=all&per_page=50"],
    ["vercel", "projects", { projects: [{ id: "p", name: "web" }] }, "/v9/projects?limit=50&teamId=team"],
    ["vercel", "deployments", { deployments: [{ uid: "d", state: "ERROR" }] }, "/v6/deployments?limit=50&projectId=project&teamId=team"],
    ["vercel", "logs", [{ type: "stdout", payload: { text: "build failed" } }], "/v3/deployments/resource/events?limit=100&follow=0&teamId=team"],
    ["slack", "channels", { ok: true, channels: [{ id: "C1", name: "ops" }] }, "/api/conversations.list?limit=100&exclude_archived=true&types=public_channel,private_channel"],
    ["northflank", "projects", { data: { projects: [{ id: "p", name: "api" }] } }, "/v1/projects"],
    ["northflank", "services", { data: { services: [{ id: "s", name: "backend" }] } }, "/v1/projects/project/services"],
    ["northflank", "deployment", { data: { id: "s", status: { deployment: { status: "COMPLETED" } } } }, "/v1/projects/project/services/resource"],
    ["northflank", "logs", { data: [{ ts: "now", log: "ready" }] }, "/v1/projects/project/services/resource/logs?queryType=range&duration=3600&lineLimit=100"],
    ["neon", "snapshots", { snapshots: [] }, "/odata/standard.odata/snapshots"],
    ["neon", "export", { id: "resource", snapshot: { items: [] } }, "/odata/standard.odata/snapshots/resource"],
  ] as const)("%s %s uses a fixed documented route", async (id, op, data, expected) => {
    const f = fixture(id, data), result = await f.run(op);
    expect(result.ok).toBe(true); expect(new URL(f.seen[0].url).pathname + new URL(f.seen[0].url).search).toBe(expected);
    expect(f.seen[0].init.method).toBe("GET"); expect(f.seen[0].init.redirect).toBe("manual"); expect(f.seen[0].init.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });
  it("Vercel environment output contains names and targets, never values", async () => { const f = fixture("vercel", { envs: [{ id: "e", key: "DATABASE_URL", value: "postgresql://sensitive", target: ["production"], type: "encrypted" }] }); const result = await f.run("environment"); expect(result.ok).toBe(true); expect(JSON.stringify(result)).not.toContain("postgresql"); expect(result.data).toEqual([{ id: "e", key: "DATABASE_URL", type: "encrypted", target: ["production"] }]); });
  it("Linear uses a read-only GraphQL query with variables", async () => { const f = fixture("linear", { data: { team: { issues: { nodes: [] } } } }, { auth: "raw" }); expect((await f.run("issues")).ok).toBe(true); const body = JSON.parse(f.seen[0].init.body!); expect(body.query).toContain("query StoreFlowIssues"); expect(body.variables).toEqual({ team: "team" }); expect(f.seen[0].init.headers.authorization).toBe(TOKEN); });
  it("Linear rejects GraphQL errors even with HTTP 200", async () => { const f = fixture("linear", { data: {}, errors: [{ message: TOKEN }] }); const result = await f.run("test"); expect(result.ok).toBe(false); expect(JSON.stringify(result)).not.toContain(TOKEN); });
  it("1C previews new, duplicate, invalid and conflicting keys without writes", async () => { const f = fixture("onec", { value: [{ Ref_Key: "1", Description: "New" }, { Ref_Key: "1", Description: "Duplicate" }, { Ref_Key: "2", Description: "Changed" }, { Description: "Missing key" }] }); const result = await f.run("preview", { existing: [{ key: "2", name: "Old" }] }); expect(result.ok).toBe(true); expect((result.data as { rows: { status: string }[] }).rows.map(v => v.status)).toEqual(["new", "duplicate", "conflict", "invalid"]); expect(f.seen[0].init.method).toBe("GET"); });
  it("1C supports OData v3 d.results response", async () => { const f = fixture("onec", { d: { results: [{ Ref_Key: "a", Description: "Item" }] } }); expect((await f.run("catalog")).ok).toBe(true); });
  it("1C access check refuses unrelated JSON endpoint", async () => { const f = fixture("onec", { status: "OK" }); expect((await f.run("test")).ok).toBe(false); });
  it("1C never exposes unsupported writes as available operations", async () => { const f = fixture("onec"); expect((await f.run("createDocument", {}, true)).ok).toBe(false); expect(f.seen).toHaveLength(0); });
});

describe("Explicit external mutations", () => {
  it.each([["slack", "notify"], ["linear", "createIssue"], ["neon", "import"], ["docker", "start"], ["docker", "stop"], ["docker", "restart"]] as const)("%s %s requires separate confirmation", async (id, op) => { const f = fixture(id); expect((await f.run(op)).ok).toBe(false); expect(f.seen).toHaveLength(0); expect(f.docker).not.toHaveBeenCalled(); });
  it("Slack test only checks auth and never sends a message", async () => { const f = fixture("slack", { ok: true, team: "team" }); expect((await f.run("test")).ok).toBe(true); expect(f.seen[0].url).toBe("https://slack.com/api/auth.test"); expect(f.seen[0].init.method).toBe("GET"); });
  it("Slack sends only configured event type to selected channel", async () => { const f = fixture("slack", { ok: true, channel: "C1", ts: "1" }, { channel: "C1", events: ["backup"] }); expect((await f.run("notify", { message: "Backup ready", event: "backup" }, true)).ok).toBe(true); expect(JSON.parse(f.seen[0].init.body!)).toEqual({ channel: "C1", text: "Backup ready", unfurl_links: false, unfurl_media: false }); expect((await f.run("notify", { message: "again", event: "backup" }, true)).ok).toBe(false); expect(f.seen).toHaveLength(1); });
  it("Slack rejects disabled event categories", async () => { const f = fixture("slack", { ok: true }, { channel: "C1", events: ["backup"] }); expect((await f.run("notify", { message: "hello", event: "task" }, true)).ok).toBe(false); expect(f.seen).toHaveLength(0); });
  it("Slack reports API failure despite HTTP 200", async () => { const f = fixture("slack", { ok: false, error: "missing_scope" }); expect((await f.run("test")).ok).toBe(false); });
  it("Linear creation checks service confirmation and does not fabricate success", async () => { const f = fixture("linear", { data: { issueCreate: { success: false } } }); expect((await f.run("createIssue", { title: "Failure", description: "token=do-not-send" }, true)).ok).toBe(false); expect(f.seen[0].init.body).not.toContain("do-not-send"); });
  it("Neon refuses credentials in snapshot before transmission", async () => { const f = fixture("neon"); expect((await f.run("import", { snapshotId: "day1", snapshot: { DATABASE_URL: "private" } }, true)).ok).toBe(false); expect(f.seen).toHaveLength(0); });
  it("Docker lists only bounded public container metadata", async () => { const f = fixture("docker"); f.docker.mockResolvedValue('{"ID":"a","Names":"api","State":"running","Secret":"private"}\n'); const result = await f.run("containers"); expect(result.ok).toBe(true); expect(f.docker).toHaveBeenCalledWith(["ps", "--all", "--format", "{{json .}}"]); expect(JSON.stringify(result)).not.toContain("private"); });
  it("Docker mutation uses execFile arguments, never a shell string", async () => { const f = fixture("docker"); f.docker.mockResolvedValue("resource\n"); expect((await f.run("restart", {}, true)).ok).toBe(true); expect(f.docker).toHaveBeenCalledWith(["restart", "resource"]); });
  it("Docker refuses container names starting with command flags", async () => { const f = fixture("docker", [], { resourceId: "--help" }); expect((await f.run("stop", {}, true)).ok).toBe(false); expect(f.docker).not.toHaveBeenCalled(); });
});

describe("Network boundaries and diagnostics", () => {
  it.each([401, 403, 429, 500, 302])("HTTP %s is an honest failure and hides server details", async status => { const f = fixture("github", { error: TOKEN }, {}, status), result = await f.run("test"); expect(result.ok).toBe(false); expect(JSON.stringify(result)).not.toContain(TOKEN); expect(f.store.get("github").status).toBe("error"); });
  it("rejects response larger than the bounded limit", async () => { const f = fixture("github", { padding: "x".repeat(512 * 1024) }); expect((await f.run("test")).message).toContain("512"); });
  it("a network exception cannot leak the destination or token", async () => { const bad: FetchLike = async () => { throw new Error(`https://secret/${TOKEN}`); }; await expect(connectorJson(bad, "https://example.invalid", {})).rejects.toThrow("проверьте"); });
  it("an aborted request produces a timeout diagnostic", async () => { vi.useFakeTimers(); const bad: FetchLike = async (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")))); const pending = expect(connectorJson(bad, "https://example.invalid", {})).rejects.toThrow("10 секунд"); await vi.advanceTimersByTimeAsync(10001); await pending; });
  it("rate limits repeated read calls before API dispatch", async () => { const f = fixture("github", []); for (let i = 0; i < 20; i++) await f.run("commits"); expect((await f.run("commits")).ok).toBe(false); expect(f.seen).toHaveLength(20); });
  it("redacts known tokens, connection strings and secret keys recursively", () => { const safe = redactConnectorData({ log: `Bearer abc token=foo postgresql://user:pass@db/db ${TOKEN}`, nested: { password: "secret", value: TOKEN } }, TOKEN); expect(JSON.stringify(safe)).not.toMatch(/user:pass|\babc\b|foo|test-only|"secret"/); });
});
