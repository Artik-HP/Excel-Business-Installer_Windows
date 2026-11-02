import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { modelCatalog } from "../src/core/integrations/model-catalog";
import { Integrations } from "../src/core/integrations";
import { IntegrationStore } from "../src/core/integrations/store";
import { llmConfig } from "../src/shared/integrations";
import type { FetchLike } from "../src/core/integrations/http";
const base = path.resolve("local-work/stages/20261102-commercial/model-tests"); fs.mkdirSync(base, { recursive: true });
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
const config = llmConfig.parse({ baseUrl: "https://openrouter.ai/api/v1", model: "primary" });
const catalog = { data: [{ id: "primary", name: "Primary", context_length: 10000, pricing: { prompt: "0.000001", completion: "0.000002" } }, { id: "secondary", pricing: { prompt: "0.000001", completion: "0.000002" } }] };
function fixture(patch: Record<string, unknown> = {}, replies: Response[] = []) {
  const dir = fs.mkdtempSync(path.join(base, "p-")); dirs.push(dir);
  const calls: { url: string; body?: string }[] = [];
  const fetcher: FetchLike = async (url, init) => { calls.push({ url: String(url), body: init.body }); return String(url).endsWith("/models") ? Response.json(catalog) : replies.shift() ?? Response.json({ choices: [{ message: { content: "test answer" } }], usage: { prompt_tokens: 5, completion_tokens: 2, cost: 0.001 } }); };
  const store = new IntegrationStore(path.join(dir, "i.json"), { available: () => true, encrypt: value => Buffer.from(value), decrypt: value => value.toString() });
  store.save("llm", true, llmConfig.parse({ ...config, ...patch })); store.setSecret("llm", "synthetic-token");
  return { integrations: new Integrations(store, fetcher), calls, store };
}
describe("model discovery and AI spending policy", () => {
  it("blocks attached content before contacting the model when privacy is disabled", async () => {
    const f = fixture({ allowFileContent: false });
    const result = await f.integrations.chat([{ role: "user", content: "Summarize", attachments: [{ name: "synthetic.txt", kind: "text", text: "PRIVATE SYNTHETIC CONTENT", truncated: false }] }], "chat", "ru");
    expect(result.ok).toBe(false); expect(f.calls).toHaveLength(0);
  });
  it("uses the provider catalogue, parses per-token prices and keeps unknown prices unknown", async () => { const models = await modelCatalog(async () => Response.json({ data: [...catalog.data, { id: "no-price" }] }), null, config); expect(models[0].promptUsdPerToken).toBe(0.000001); expect(models[2].promptUsdPerToken).toBeNull(); });
  it.each(["http://external.invalid/v1", "https://user:pass@api.invalid/v1", "https://api.invalid/v1?key=secret", "https://api.invalid/v1#part"])("blocks unsafe catalogue URL %s before fetch", async baseUrl => { let called = false; await expect(modelCatalog(async () => { called = true; return Response.json(catalog); }, null, { ...config, baseUrl })).rejects.toThrow(); expect(called).toBe(false); });
  it.each([302, 401, 429, 500])("rejects catalogue API status %d without returning server secrets", async status => { await expect(modelCatalog(async () => new Response("secret text", { status }), null, config)).rejects.not.toThrow("secret text"); });
  it("blocks requests when the local budget is zero", async () => { const f = fixture({ dailyBudgetUsd: 0 }); expect((await f.integrations.askModel("hello")).ok).toBe(false); expect(f.calls).toHaveLength(0); });
  it("requires known prices for a positive local budget", async () => { const f = fixture({ dailyBudgetUsd: 10 }); expect((await f.integrations.askModel("hello")).ok).toBe(false); expect(f.calls).toHaveLength(0); });
  it("uses confirmed usage cost and releases its conservative reservation", async () => { const f = fixture({ dailyBudgetUsd: 10, maxTokens: 256 }); await f.integrations.models(); expect((await f.integrations.askModel("hello")).ok).toBe(true); expect(f.integrations.usage().costUsd).toBe(0.001); expect(f.integrations.usage().reservedUsd).toBe(0); expect(JSON.parse(f.calls[1].body!).max_tokens).toBe(256); });
  it("retains reservation when the provider omits billing information", async () => { const f = fixture({ dailyBudgetUsd: 10 }, [Response.json({ choices: [{ message: { content: "answer" } }] })]); await f.integrations.models(); await f.integrations.askModel("hello"); expect(f.integrations.usage().unknownCostRequests).toBe(1); expect(f.integrations.usage().reservedUsd).toBeGreaterThan(0); });
  it("tries the configured fallback once after a temporary server failure", async () => { const f = fixture({ fallbackModel: "secondary" }, [new Response("server error", { status: 503 })]); expect((await f.integrations.askModel("hello")).ok).toBe(true); expect(f.calls.map(call => JSON.parse(call.body!).model)).toEqual(["primary", "secondary"]); });
  it("does not retry authentication failure on a fallback model", async () => { const f = fixture({ fallbackModel: "secondary" }, [new Response("secret", { status: 401 })]); expect((await f.integrations.askModel("hello")).ok).toBe(false); expect(f.calls).toHaveLength(1); });
});
