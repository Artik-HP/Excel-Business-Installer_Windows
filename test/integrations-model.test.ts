import { describe, it, expect, afterEach, vi } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { llmConfig } from "../src/shared/integrations";
import { Integrations } from "../src/core/integrations";
import type { FetchLike } from "../src/core/integrations/http";
import { IntegrationStore, type Cipher } from "../src/core/integrations/store";

// Необязательная внешняя модель для помощника: что именно уходит на сервер, как разбираются
// сбои и почему ключ и перенаправления не опасны. Вместо настоящего сервера — локальный.
const KEY = "sk-test-secret-key";
const real: FetchLike = (url, init) => fetch(url, init);
const cipher: Cipher = {
  available: () => true,
  encrypt: (text) => Buffer.from([...text].reverse().join(""), "utf8"),
  decrypt: (data) => [...data.toString("utf8")].reverse().join(""),
};
type Seen = { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string };
type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;
const servers: http.Server[] = [];
const dirs: string[] = [];
async function serve(handler: Handler) {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      handler(req, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  return { seen, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-llm-"));
  dirs.push(dir);
  return path.join(dir, "integrations.json");
}
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(
    servers.splice(0).map(
      (s) =>
        new Promise<void>((r) => {
          s.closeAllConnections();
          s.close(() => r());
        }),
    ),
  );
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const llm = (baseUrl: string, model = "test-model") => llmConfig.parse({ baseUrl, model });
const answer = (content: unknown): Handler => (_req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }));
};
async function ready(
  handler: Handler,
  options: { key?: string | null; enabled?: boolean } = {},
) {
  const srv = await serve(handler);
  const file = tmpFile();
  const store = new IntegrationStore(file, cipher);
  const integrations = new Integrations(store, real);
  integrations.save("llm", options.enabled ?? true, llm(`${srv.base}/v1/`));
  if (options.key !== null) integrations.setSecret("llm", options.key ?? KEY);
  return { integrations, store, file, srv };
}
const counting = () => {
  const state = { calls: 0 };
  const fetchImpl: FetchLike = (url, init) => {
    state.calls++;
    return real(url, init);
  };
  return { state, fetchImpl };
};

describe("Request to the model", () => {
  it("sends only the request text with the key and returns the model's answer", async () => {
    const { integrations, srv } = await ready(answer('{"name":"lowStock","threshold":5}'));
    const result = await integrations.askModel("Покажи товары, которых осталось меньше пяти");
    expect(result).toEqual({
      ok: true,
      message: "Модель ответила",
      text: '{"name":"lowStock","threshold":5}',
    });
    expect(srv.seen).toHaveLength(1);
    const [seen] = srv.seen;
    expect(seen.method).toBe("POST");
    expect(seen.url).toBe("/v1/chat/completions");
    expect(seen.headers.authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(seen.body) as {
      model: string;
      messages: { role: string; content: string }[];
    };
    expect(body).toMatchObject({ model: "test-model", temperature: 0, max_tokens: 900 });
    // две реплики: инструкция и текст запроса; других данных в запросе нет
    expect(body.messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(body.messages[1].content).toBe("Покажи товары, которых осталось меньше пяти");
    expect(body.messages[0].content).toContain("ONE JSON object");
    expect(body.messages[0].content).toMatch(/Today is \d{4}-\d{2}-\d{2}\./);
    expect(Object.keys(body).sort()).toEqual(["max_tokens", "messages", "model", "temperature"]);
  });
  it("works without a key only for a server on this computer", async () => {
    const local = await ready(answer("{}"), { key: null });
    expect((await local.integrations.askModel("x")).ok).toBe(true);
    expect(local.srv.seen[0].headers.authorization).toBeUndefined();
    const { state, fetchImpl } = counting();
    const remote = new Integrations(new IntegrationStore(tmpFile(), cipher), fetchImpl);
    remote.save("llm", true, llm("https://api.example.com/v1"));
    expect(await remote.askModel("x")).toMatchObject({ ok: false, message: "Не задан ключ API" });
    expect(state.calls).toBe(0);
  });
  it("refuses an insecure address, a missing model and a switched-off service before any request", async () => {
    const { state, fetchImpl } = counting();
    const mk = () => new Integrations(new IntegrationStore(tmpFile(), cipher), fetchImpl);
    const off = mk();
    off.save("llm", false, llm("https://api.example.com/v1"));
    expect((await off.askModel("x")).message).toMatch(/выключена/);
    const noModel = mk();
    noModel.save("llm", true, llm("https://api.example.com/v1", ""));
    noModel.setSecret("llm", "sk-key-123456");
    expect((await noModel.askModel("x")).message).toBe("Не указано имя модели");
    const noUrl = mk();
    noUrl.save("llm", true, llm(""));
    expect((await noUrl.askModel("x")).message).toBe("Не указан адрес сервера модели");
    expect(llmConfig.safeParse({ baseUrl: "http://example.com/v1", model: "m" }).success).toBe(false);
    expect(state.calls).toBe(0);
  });
  it("explains the usual failures and never shows the key", async () => {
    const empty = JSON.stringify({ choices: [{ message: { content: "   " } }] });
    const cases: [number, string, RegExp][] = [
      [401, "{}", /отклонил ключ/],
      [403, "{}", /отклонил ключ/],
      [404, "{}", /имя модели указаны неверно/],
      [429, "{}", /Слишком много запросов/],
      [500, `${KEY} в ответе`, /ошибкой 500/],
      [200, "это не JSON", /не похож на ожидаемый/],
      [200, JSON.stringify({ choices: [] }), /не похож на ожидаемый/],
      [200, empty, /не похож на ожидаемый/],
      [200, JSON.stringify({ choices: [{ message: { content: 42 } }] }), /не похож на ожидаемый/],
    ];
    for (const [status, payload, expected] of cases) {
      const { integrations } = await ready((_req, res) => {
        res.writeHead(status);
        res.end(payload);
      });
      const result = await integrations.askModel("x");
      expect(result.ok, `${status} ${payload}`).toBe(false);
      expect(result.message).toMatch(expected);
      expect(result.message).not.toContain(KEY);
      expect(result.text).toBe("");
    }
  });
  it("cuts an enormous answer and does not follow redirects", async () => {
    const big = await ready(answer("я".repeat(9000)));
    expect((await big.integrations.askModel("x")).text.length).toBeLessThanOrEqual(4000);
    const other = await serve(answer("{}"));
    const moved = await ready((_req, res) => {
      res.writeHead(307, { location: `${other.base}/stolen` });
      res.end();
    });
    const result = await moved.integrations.askModel("x");
    expect(result.ok).toBe(false);
    expect(other.seen).toHaveLength(0);
  });
  it("a test works before switching on, is remembered, and the key is stored encrypted", async () => {
    const { integrations, store, file } = await ready(answer("{}"), { enabled: false });
    expect(await integrations.test("llm")).toEqual({ ok: true, message: "Модель ответила", phase: "success" });
    expect(store.get("llm").lastTest).toMatchObject({ ok: true });
    expect(fs.readFileSync(file, "utf8")).not.toContain(KEY);
    expect(() => integrations.setSecret("llm", "ключ\nс переводом")).toThrow(/печатные/);
  });
  it("gives up after thirty seconds", async () => {
    vi.useFakeTimers();
    const stuck: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) =>
        init.signal.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    const integrations = new Integrations(new IntegrationStore(tmpFile(), cipher), stuck);
    integrations.save("llm", true, llm("http://localhost:11434/v1"));
    const pending = integrations.askModel("x");
    let settled = false;
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await pending).toMatchObject({ ok: false, message: "Сервер не ответил за 30 секунд" });
  });
  it("is not a message channel and is left out of mirroring", async () => {
    const { integrations, srv } = await ready(answer("{}"));
    await integrations.mirror({ level: "error", title: "т", body: "" });
    expect(srv.seen).toHaveLength(0);
  });
});
