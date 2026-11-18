import { describe, it, expect, afterEach, vi } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import {
  integrationActions,
  telegramConfig,
  webhookConfig,
  webhookUrlProblem,
} from "../src/shared/integrations";
import { Integrations } from "../src/core/integrations";
import { httpPost, type FetchLike } from "../src/core/integrations/http";
import {
  formatText,
  headerValueOk,
  telegramFailure,
  telegramReason,
  telegramTokenOk,
} from "../src/core/integrations/providers";
import { localizeError } from "../src/shared/error-i18n";
import { IntegrationStore, type Cipher } from "../src/core/integrations/store";

const TOKEN = "123456789:AAH-secret_token_value_0123456789abc";
const real: FetchLike = (url, init) => fetch(url, init);

// «Шифрование» для тестов: обращённая строка. Главное — открытого токена на диске нет.
const cipher = (available = true): Cipher => ({
  available: () => available,
  encrypt: (text) => Buffer.from([...text].reverse().join(""), "utf8"),
  decrypt: (data) => [...data.toString("utf8")].reverse().join(""),
});

type Seen = {
  method?: string;
  url?: string;
  headers: http.IncomingHttpHeaders;
  body: string;
};
const servers: http.Server[] = [];
const dirs: string[] = [];
async function serve(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, seen: Seen) => void,
) {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const entry: Seen = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      };
      seen.push(entry);
      handler(req, res, entry);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  const port = (server.address() as AddressInfo).port;
  return { seen, base: `http://127.0.0.1:${port}`, server };
}
function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-int-"));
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

function setup(options: { available?: boolean; telegramBase?: string; now?: () => Date } = {}) {
  const file = tmpFile();
  const store = new IntegrationStore(file, cipher(options.available ?? true));
  const integrations = new Integrations(store, real, {
    telegramBase: options.telegramBase,
    now: options.now,
  });
  return { file, store, integrations };
}
const telegram = (chatId = "42", mirror = false, minLevel: "info" | "warn" | "error" = "warn") =>
  telegramConfig.parse({ chatId, mirror, minLevel });
const webhook = (url: string, extra: Record<string, unknown> = {}) =>
  webhookConfig.parse({ url, ...extra });

describe("Webhook address and settings schemas", () => {
  it("accepts https and loopback http only, without credentials", () => {
    expect(webhookUrlProblem("https://example.com/hook")).toBeNull();
    expect(webhookUrlProblem("http://localhost:8080/x")).toBeNull();
    expect(webhookUrlProblem("http://127.0.0.1:9/")).toBeNull();
    expect(webhookUrlProblem("http://[::1]:9/")).toBeNull();
    expect(webhookUrlProblem("http://example.com/hook")).toMatch(/https/);
    expect(webhookUrlProblem("ftp://example.com")).toMatch(/https/);
    expect(webhookUrlProblem("https://user:pass@example.com")).toMatch(
      /логин и пароль/,
    );
    expect(webhookUrlProblem("не адрес")).toMatch(/неверно/);
    // хитрый хост, похожий на локальный
    expect(webhookUrlProblem("http://localhost.evil.com/")).toMatch(/https/);
    expect(webhookUrlProblem("http://127.0.0.1.evil.com/")).toMatch(/https/);
  });
  it("validates the chat id and the header name", () => {
    for (const ok of ["", "42", "-1001234567890", "@my_channel"])
      expect(telegramConfig.safeParse({ chatId: ok }).success, ok).toBe(true);
    for (const bad of ["abc", "12 34", "@a", "@1abcde", "1".repeat(30)])
      expect(telegramConfig.safeParse({ chatId: bad }).success, bad).toBe(false);
    expect(webhookConfig.safeParse({ url: "", headerName: "X-Token" }).success).toBe(true);
    expect(webhookConfig.safeParse({ url: "", headerName: "X Token" }).success).toBe(false);
    expect(webhookConfig.safeParse({ url: "", headerName: "X\r\nEvil" }).success).toBe(false);
    expect(
      integrationActions.integrationSave.safeParse({
        id: "webhook",
        enabled: true,
        config: { url: "http://example.com" },
      }).success,
    ).toBe(false);
    expect(
      integrationActions.integrationSave.safeParse({
        id: "telegram",
        enabled: false,
        config: { chatId: "7" },
      }).success,
    ).toBe(true);
  });
  it("recognises bot tokens and header values", () => {
    expect(telegramTokenOk(TOKEN)).toBe(true);
    expect(telegramTokenOk("просто текст")).toBe(false);
    expect(telegramTokenOk("123:short")).toBe(false);
    expect(headerValueOk("Bearer abc.def-123")).toBe(true);
    expect(headerValueOk("line\nbreak")).toBe(false);
    expect(headerValueOk("")).toBe(false);
    expect(headerValueOk("кириллица")).toBe(false);
  });
});

describe("Secret storage", () => {
  it("keeps the token encrypted on disk and never returns it", () => {
    const { file, integrations } = setup();
    integrations.setSecret("telegram", TOKEN);
    const raw = fs.readFileSync(file, "utf8");
    expect(raw).not.toContain(TOKEN);
    expect(raw).not.toContain("AAH-secret");
    const list = integrations.list();
    expect(JSON.stringify(list)).not.toContain("AAH-secret");
    expect(list.items.find((i) => i.id === "telegram")?.secret).toBe(true);
    expect(list.items.find((i) => i.id === "webhook")?.secret).toBe(false);
  });
  it("refuses to store a secret when encryption is unavailable and writes nothing", () => {
    const { file, integrations } = setup({ available: false });
    expect(() => integrations.setSecret("telegram", TOKEN)).toThrow(/Шифрование/);
    expect(fs.existsSync(file)).toBe(false);
    expect(integrations.list().encryption).toBe(false);
  });
  it("rejects values that do not look like the right kind of token", () => {
    const { integrations } = setup();
    expect(() => integrations.setSecret("telegram", "не токен")).toThrow(/BotFather/);
    expect(() => integrations.setSecret("webhook", "строка\nс переводом")).toThrow(
      /печатные/,
    );
  });
  it("clears the secret and reports a secret that can no longer be decrypted", () => {
    const { file, store, integrations } = setup();
    integrations.setSecret("webhook", "Bearer abc");
    expect(integrations.list().items[1].secret).toBe(true);
    integrations.clearSecret("webhook");
    expect(integrations.list().items[1].secret).toBe(false);
    // файл перенесли на другой компьютер: расшифровать нечем
    integrations.setSecret("webhook", "Bearer abc");
    const other = new IntegrationStore(file, {
      available: () => true,
      encrypt: () => Buffer.from(""),
      decrypt: () => {
        throw new Error("не расшифровать");
      },
    });
    expect(other.get("webhook").secret).toBe(false);
    expect(store.secret("webhook")).toBe("Bearer abc");
  });
  it("sets the file aside when it is damaged and starts from defaults", () => {
    const { file, store } = setup();
    fs.writeFileSync(file, "{ это не JSON");
    expect(store.get("telegram")).toMatchObject({ enabled: false, secret: false });
    expect(fs.readdirSync(path.dirname(file)).some((n) => n.includes(".corrupt-"))).toBe(
      true,
    );
  });
  it("does not wipe the other services when the settings file cannot be read for a moment", () => {
    const { store } = setup();
    store.save("telegram", true, telegram("42"));
    store.setSecret("telegram", TOKEN);
    store.save("webhook", true, webhook("https://example.com/h"));
    store.setSecret("webhook", "Bearer abc");
    // антивирус или синхронизация держат файл: чтение отказывает, хотя файл цел
    const busy = Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
    const spy = vi.spyOn(fs, "readFileSync").mockImplementationOnce(() => {
      throw busy;
    });
    try {
      expect(() =>
        store.save("llm", true, { baseUrl: "https://api.example.com/v1", model: "m" }),
      ).toThrow(/настройки интеграций/);
    } finally {
      spy.mockRestore();
    }
    expect(store.get("telegram")).toMatchObject({ enabled: true, secret: true });
    expect(store.secret("telegram")).toBe(TOKEN);
    expect(store.secret("webhook")).toBe("Bearer abc");
    expect(store.get("llm").enabled).toBe(false);
  });
  it("mirroring never rejects, even when the settings file cannot be read (main calls it without awaiting)", async () => {
    const { store, integrations } = setup();
    store.save("telegram", true, telegram("42", true, "info"));
    const spy = vi.spyOn(fs, "readFileSync").mockImplementation(() => {
      throw Object.assign(new Error("EPERM"), { code: "EPERM" });
    });
    try {
      await expect(
        integrations.mirror({ level: "error", title: "t", body: "b" }),
      ).resolves.toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });
  it("writes atomically without leaving temporary files", () => {
    const { file, integrations } = setup();
    integrations.save("telegram", true, telegram("5"));
    integrations.save("webhook", false, webhook("https://example.com/h"));
    expect(fs.readdirSync(path.dirname(file))).toEqual(["integrations.json"]);
    const saved = JSON.parse(fs.readFileSync(file, "utf8")) as {
      version: number;
      items: Record<string, { enabled: boolean }>;
    };
    expect(saved.version).toBe(1);
    expect(saved.items.telegram.enabled).toBe(true);
  });
  it("replaces unreadable settings of one service with defaults instead of failing", () => {
    const { file, store } = setup();
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        items: { telegram: { enabled: true, config: { chatId: 123 } } },
      }),
    );
    expect(store.get("telegram").config).toMatchObject({ chatId: "" });
  });
});

describe("Telegram", () => {
  const ready = async (
    handler: Parameters<typeof serve>[0],
    cfg = telegram(),
    enabled = true,
  ) => {
    const srv = await serve(handler);
    const ctx = setup({ telegramBase: srv.base });
    ctx.integrations.save("telegram", enabled, cfg);
    ctx.integrations.setSecret("telegram", TOKEN);
    return { ...ctx, srv };
  };
  const ok = (_req: http.IncomingMessage, res: http.ServerResponse) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, result: {} }));
  };

  it("sends a plain-text message with a level mark to the right chat", async () => {
    const { integrations, srv } = await ready(ok);
    const result = await integrations.send("telegram", {
      level: "warn",
      title: "Сценарий «Прайс» ждёт подтверждения",
      body: "Откройте «Автоматизация»",
    });
    expect(result).toEqual({ ok: true, message: "Сообщение отправлено в Telegram" });
    expect(srv.seen).toHaveLength(1);
    expect(srv.seen[0].method).toBe("POST");
    expect(srv.seen[0].url).toBe(`/bot${TOKEN}/sendMessage`);
    const body = JSON.parse(srv.seen[0].body) as Record<string, unknown>;
    expect(body.chat_id).toBe("42");
    expect(body.text).toBe(
      "⚠️ Сценарий «Прайс» ждёт подтверждения\nОткройте «Автоматизация»",
    );
    expect(body.parse_mode).toBeUndefined();
    expect(body.disable_web_page_preview).toBe(true);
  });
  it("cuts a long message to the Telegram limit", () => {
    expect(
      formatText({ level: "info", title: "т", body: "я".repeat(10_000) }).length,
    ).toBe(4000);
  });
  it("explains the usual failures without showing the token", async () => {
    const cases: [number, unknown, RegExp][] = [
      [401, { ok: false }, /не принял токен/],
      [404, { ok: false }, /не принял токен/],
      [400, { ok: false, description: "Bad Request: chat not found" }, /Чат не найден/],
      [403, { ok: false }, /не может писать/],
      [429, { ok: false }, /реже/],
      [500, { ok: false }, /ошибкой 500/],
    ];
    for (const [status, payload, expected] of cases) {
      const { integrations } = await ready((_req, res) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      });
      const result = await integrations.send("telegram", {
        level: "info",
        title: "т",
        body: "",
      });
      expect(result.ok).toBe(false);
      expect(result.message).toMatch(expected);
      expect(result.message).not.toContain(TOKEN);
    }
  });
  it("explains a refusal by Telegram's own description and names the bot to open", async () => {
    const cases: [string, RegExp][] = [
      ["Forbidden: bot can't initiate conversation with a user", /^Бот @store_bot ещё не может вам писать.*нажмите Start/],
      ["Forbidden: bot was blocked by the user", /^Вы заблокировали бота @store_bot в Telegram/],
      ["Forbidden: bot can't send messages to bots", /идентификатор бота, а не вашего чата/],
      ["Forbidden: bot was kicked from the supergroup chat", /^Бот @store_bot не состоит в этой группе/],
    ];
    for (const [description, expected] of cases) {
      const isName = (req: http.IncomingMessage) => req.url?.endsWith("/getMe");
      const { integrations, srv } = await ready((req, res) => {
        res.writeHead(isName(req) ? 200 : 403, { "content-type": "application/json" });
        res.end(
          JSON.stringify(
            isName(req)
              ? { ok: true, result: { username: "store_bot" } }
              : { ok: false, error_code: 403, description },
          ),
        );
      });
      const result = await integrations.test("telegram");
      expect(result.ok).toBe(false);
      expect(result.message, description).toMatch(expected);
      expect(result.message).not.toContain(TOKEN);
      expect(srv.seen.map((s) => s.url)).toEqual([`/bot${TOKEN}/sendMessage`, `/bot${TOKEN}/getMe`]);
    }
  });
  it("still explains the refusal when the bot's name cannot be found, and does not look it up for other failures", async () => {
    const noName = await ready((_req, res) => {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, description: "Forbidden: bot can't initiate conversation with a user" }));
    });
    const result = await noName.integrations.test("telegram");
    expect(result.message).toMatch(/^Бот ещё не может вам писать: откройте его в Telegram и нажмите Start/);
    const badToken = await ready((_req, res) => {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, description: "Unauthorized" }));
    });
    expect((await badToken.integrations.test("telegram")).message).toMatch(/не принял токен/);
    expect(badToken.srv.seen).toHaveLength(1);
  });
  it("never shows the token even if Telegram repeats it in the description", async () => {
    const { integrations } = await ready((_req, res) => {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, description: `Forbidden: unexpected ${TOKEN} here` }));
    });
    const result = await integrations.test("telegram");
    expect(result.message).toContain("Telegram запретил боту писать в этот чат");
    expect(result.message).not.toContain(TOKEN);
    expect(result.message).not.toContain("AAH-secret");
  });
  it("needs a chat, a token and an enabled service", async () => {
    const off = await ready(ok, telegram(), false);
    expect((await off.integrations.send("telegram", { level: "info", title: "т", body: "" })).message).toMatch(
      /выключен/,
    );
    expect(off.srv.seen).toHaveLength(0);
    const noChat = await ready(ok, telegram(""));
    expect((await noChat.integrations.test("telegram")).message).toMatch(/идентификатор чата/);
    const srv = await serve(ok);
    const { integrations } = setup({ telegramBase: srv.base });
    integrations.save("telegram", true, telegram());
    expect(await integrations.test("telegram")).toMatchObject({ phase: "setup", message: expect.stringMatching(/Токен бота не задан/) });
    expect(srv.seen).toHaveLength(0);
  });
  it("a test works before the service is switched on and is remembered", async () => {
    const { integrations, store } = await ready(ok, telegram(), false);
    const result = await integrations.test("telegram");
    expect(result).toMatchObject({ ok: true, phase: "success" });
    const last = store.get("telegram").lastTest;
    expect(last).toMatchObject({ ok: true, message: result.message });
    expect(Date.parse(last!.at)).not.toBeNaN();
  });
  it("reports an unreachable server instead of throwing, without leaking the address", async () => {
    const srv = await serve(ok);
    const base = srv.base;
    await new Promise<void>((r) => srv.server.close(() => r()));
    const ctx = setup({ telegramBase: base });
    ctx.integrations.save("telegram", true, telegram());
    ctx.integrations.setSecret("telegram", TOKEN);
    const result = await ctx.integrations.send("telegram", {
      level: "info",
      title: "т",
      body: "",
    });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Не удалось связаться/);
    expect(result.message).not.toContain(TOKEN);
    expect(result.message).not.toContain("127.0.0.1");
    expect(await ctx.integrations.test("telegram")).toMatchObject({ ok: false, phase: "network" });
  });
});

describe("Webhook", () => {
  const ready = async (
    handler: Parameters<typeof serve>[0],
    extra: Record<string, unknown> = {},
    enabled = true,
  ) => {
    const srv = await serve(handler);
    const ctx = setup();
    ctx.integrations.save("webhook", enabled, webhook(`${srv.base}/hook`, extra));
    return { ...ctx, srv };
  };
  const noContent = (_req: http.IncomingMessage, res: http.ServerResponse) => {
    res.writeHead(204);
    res.end();
  };

  it("posts the message as JSON with the token in the chosen header", async () => {
    const { integrations, srv } = await ready(noContent, { headerName: "X-Token" });
    integrations.setSecret("webhook", "abc-123");
    const result = await integrations.send("webhook", {
      level: "error",
      title: "Сбой",
      body: "Не удалось",
    });
    expect(result).toEqual({ ok: true, message: "Сервер принял сообщение (204)" });
    const [seen] = srv.seen;
    expect(seen.url).toBe("/hook");
    expect(seen.headers["x-token"]).toBe("abc-123");
    expect(seen.headers["content-type"]).toContain("application/json");
    expect(seen.headers["user-agent"]).toBe("StoreFlow");
    expect(JSON.parse(seen.body)).toMatchObject({
      source: "StoreFlow",
      level: "error",
      title: "Сбой",
      body: "Не удалось",
    });
    expect(Date.parse((JSON.parse(seen.body) as { time: string }).time)).not.toBeNaN();
  });
  it("works without a token", async () => {
    const { integrations, srv } = await ready(noContent);
    expect((await integrations.test("webhook")).ok).toBe(true);
    expect(srv.seen[0].headers.authorization).toBeUndefined();
  });
  it("does not follow redirects, so the token cannot be passed on to another address", async () => {
    const other = await serve(noContent);
    const { integrations } = await ready((_req, res) => {
      res.writeHead(302, { location: `${other.base}/stolen` });
      res.end();
    });
    integrations.setSecret("webhook", "secret-value");
    const result = await integrations.test("webhook");
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/перенаправляет/);
    expect(other.seen).toHaveLength(0);
  });
  it("explains refusals and server errors", async () => {
    for (const [status, expected] of [
      [401, /отклонил токен/],
      [403, /отклонил токен/],
      [500, /ошибкой 500/],
    ] as const) {
      const { integrations } = await ready((_req, res) => {
        res.writeHead(status);
        res.end("secret-value внутри ответа");
      });
      integrations.setSecret("webhook", "secret-value");
      const result = await integrations.test("webhook");
      expect(result.ok).toBe(false);
      expect(result.message).toMatch(expected);
      expect(result.message).not.toContain("secret-value");
    }
  });
  it("refuses a bad address even if it got into the settings file", async () => {
    const { file, integrations } = setup();
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        items: {
          webhook: { enabled: true, config: { url: "http://example.com/hook" } },
        },
      }),
    );
    // сохранённый адрес не проходит схему: настройки заменяются пустыми
    expect((await integrations.test("webhook")).message).toMatch(/Не указан адрес/);
  });
  it("reads at most 64 KB of a huge answer and does not wait for the rest", async () => {
    const srv = await serve((_req, res) => {
      res.writeHead(200);
      const chunk = "x".repeat(1024 * 1024);
      res.write(chunk);
      res.write(chunk);
      res.end();
    });
    const result = await httpPost(real, `${srv.base}/`, {}, "{}");
    expect(result.status).toBe(200);
    expect(result.text.length).toBe(64 * 1024);
  });
  it("gives up when the server does not answer in time", async () => {
    vi.useFakeTimers();
    const stuck: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) =>
        init.signal.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    const store = new IntegrationStore(tmpFile(), cipher());
    const integrations = new Integrations(store, stuck);
    integrations.save("webhook", true, webhook("https://example.com/h"));
    const pending = integrations.test("webhook");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toEqual({
      ok: false,
      message: "Сервер не ответил за 10 секунд",
      phase: "network",
    });
  });
});

describe("telegramFailure: the reason is taken from Telegram's description, not only from the status code", () => {
  const fail = (status: number, description?: string, bot = "", extra: object = {}) =>
    telegramFailure(status, { ok: false, description, ...extra }, bot);
  const reasons: [number, string | undefined, RegExp][] = [
    [403, "Forbidden: bot can't initiate conversation with a user", /^Бот @b ещё не может вам писать: .*нажмите Start/],
    [403, "Forbidden: bot was blocked by the user", /^Вы заблокировали бота @b в Telegram: разблокируйте/],
    [403, "Forbidden: bot can't send messages to bots", /идентификатор бота, а не вашего чата.*@userinfobot/],
    // дословный ответ живого Telegram, когда в «Идентификаторе чата» указан номер самого бота (проверено 29.10.2026)
    [403, "Forbidden: the bot can't send messages to the bot", /идентификатор бота, а не вашего чата.*@userinfobot/],
    [403, "Forbidden: user is deactivated", /Аккаунт получателя удалён или отключён/],
    [403, "Forbidden: the group chat was deleted", /^Группа удалена/],
    [403, "Forbidden: bot was kicked from the group chat", /^Бот @b не состоит в этой группе или канале/],
    [403, "Forbidden: bot is not a member of the channel chat", /^Бот @b не состоит в этой группе или канале/],
    [400, "Bad Request: not enough rights to send text messages to the chat", /^У бота @b нет права писать в этот чат/],
    [400, "Bad Request: have no rights to send a message", /^У бота @b нет права писать в этот чат/],
    [400, "Bad Request: chat not found", /^Чат не найден: напишите боту сообщение \/start/],
    [400, "Bad Request: PEER_ID_INVALID", /^Неверный идентификатор чата: возьмите число у @userinfobot/],
    [400, "Bad Request: chat_id is empty", /^Неверный идентификатор чата/],
    [403, "Forbidden: something new", /^Telegram запретил боту писать в этот чат: Forbidden: something new$/],
    [403, undefined, /^Бот не может писать в этот чат: он заблокирован или не добавлен$/],
    [400, "Bad Request: message is too long", /^Telegram ответил ошибкой 400: Bad Request: message is too long$/],
    [502, undefined, /^Telegram ответил ошибкой 502$/],
    [401, "Unauthorized", /^Telegram не принял токен бота$/],
    [429, "Too Many Requests: retry after 5", /^Telegram просит писать реже/],
  ];
  it.each(reasons)("%i %s", (status, description, expected) => {
    const result = fail(status, description, " @b");
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(expected);
  });
  it("gives the new number of a group that became a supergroup", () => {
    const result = fail(400, "Bad Request: group chat was upgraded to a supergroup chat", "", {
      parameters: { migrate_to_chat_id: -1001234567890 },
    });
    expect(result.message).toBe("Группа стала супергруппой: укажите её новый идентификатор -1001234567890");
  });
  it("omits the bot's name when it is unknown", () => {
    expect(fail(403, "Forbidden: bot was blocked by the user").message).toMatch(/^Вы заблокировали бота в Telegram/);
  });
  it("cleans Telegram's text before showing it: no token, one line, at most 160 characters", () => {
    expect(telegramReason(undefined)).toBe("");
    expect(telegramReason(`a ${TOKEN}\n\n  b`)).toBe("a … b");
    expect(telegramReason("я".repeat(500))).toHaveLength(160);
  });
  it("every message has a Ukrainian and an English translation", () => {
    const sample = [
      ...reasons.map(([status, description]) => fail(status, description, " @b").message),
      fail(400, "Bad Request: group chat was upgraded to a supergroup chat", "", { parameters: { migrate_to_chat_id: -100 } }).message,
    ];
    for (const message of sample) {
      expect(localizeError(message, "uk"), message).not.toBe(message);
      const en = localizeError(message, "en");
      expect(en, message).not.toBe(message);
      expect(/[А-Яа-яЁё]/.test(en), en).toBe(false);
    }
    expect(localizeError("Бот @b ещё не может вам писать: откройте его в Telegram и нажмите Start (или отправьте /start), затем повторите проверку", "en")).toBe(
      "The bot @b cannot message you yet: open it in Telegram and press Start (or send /start), then repeat the check",
    );
    expect(localizeError("Telegram ответил ошибкой 400: Bad Request: message is too long", "uk")).toBe(
      "Telegram відповів помилкою 400: Bad Request: message is too long",
    );
  });
});

describe("Mirroring of automation notifications", () => {
  const message = (level: "info" | "warn" | "error") => ({
    level,
    title: `Событие ${level}`,
    body: "",
  });
  it("sends only to services with mirroring on and only from the chosen level", async () => {
    const hook = await serve((_req, res) => {
      res.writeHead(204);
      res.end();
    });
    const tg = await serve((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    const { integrations } = setup({ telegramBase: tg.base });
    integrations.save("webhook", true, webhook(`${hook.base}/h`, { mirror: true, minLevel: "error" }));
    integrations.save("telegram", true, telegram("1", true, "warn"));
    integrations.setSecret("telegram", TOKEN);
    await integrations.mirror(message("info"));
    expect(hook.seen).toHaveLength(0);
    expect(tg.seen).toHaveLength(0);
    await integrations.mirror(message("warn"));
    expect(hook.seen).toHaveLength(0);
    expect(tg.seen).toHaveLength(1);
    await integrations.mirror(message("error"));
    expect(hook.seen).toHaveLength(1);
    expect(tg.seen).toHaveLength(2);
  });
  it("ignores services that are off or have mirroring off", async () => {
    const hook = await serve((_req, res) => {
      res.writeHead(204);
      res.end();
    });
    const { integrations } = setup();
    integrations.save("webhook", false, webhook(`${hook.base}/h`, { mirror: true }));
    await integrations.mirror(message("error"));
    integrations.save("webhook", true, webhook(`${hook.base}/h`, { mirror: false }));
    await integrations.mirror(message("error"));
    expect(hook.seen).toHaveLength(0);
  });
  it("never throws when a service is down", async () => {
    const { integrations } = setup();
    integrations.save("webhook", true, webhook("http://127.0.0.1:9/h", { mirror: true }));
    await expect(integrations.mirror(message("error"))).resolves.toBeUndefined();
  });
  it("limits a service to twenty messages a minute", async () => {
    const hook = await serve((_req, res) => {
      res.writeHead(204);
      res.end();
    });
    let now = Date.parse("2026-10-14T10:00:00Z");
    const { integrations } = setup({ now: () => new Date(now) });
    integrations.save("webhook", true, webhook(`${hook.base}/h`));
    const results = [];
    for (let i = 0; i < 22; i++)
      results.push(await integrations.send("webhook", message("info")));
    expect(results.filter((r) => r.ok)).toHaveLength(20);
    expect(results[20].message).toMatch(/Слишком много/);
    expect(hook.seen).toHaveLength(20);
    now += 61_000;
    expect((await integrations.send("webhook", message("info"))).ok).toBe(true);
  });
});
