import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { IntegrationStore } from "../src/core/integrations/store";
import { TelegramCommands } from "../src/core/integrations/telegram-commands";
import { telegramConfig } from "../src/shared/integrations";
import { Service } from "../src/core/service";
import type { FetchLike } from "../src/core/integrations/http";
const dirs: string[] = [],
  services: Service[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-telegram-commands-"));
  dirs.push(dir);
  const store = new IntegrationStore(path.join(dir, "integrations.json"), {
    available: () => true,
    encrypt: (s) => Buffer.from(s),
    decrypt: (b) => b.toString(),
  });
  store.save(
    "telegram",
    true,
    telegramConfig.parse({ chatId: "1234", receiveCommands: true }),
  );
  store.setSecret("telegram", "123456:" + "A".repeat(35));
  const calls: { method: string; body: Record<string, unknown> }[] = [],
    logs: string[] = [];
  let updates: unknown[] = [],
    status = 200;
  const fetcher: FetchLike = async (url, init) => {
    expect(init.redirect).toBe("manual");
    const method = url.split("/").at(-1)!;
    const body = JSON.parse(init.body ?? "{}");
    calls.push({ method, body });
    return new Response(
      JSON.stringify({
        ok: status === 200,
        result: method === "getUpdates" ? updates : true,
      }),
      { status },
    );
  };
  const read = vi.fn(
    async (p: { command: string; search: string }) =>
      `REAL ${p.command} ${p.search}`,
  );
  const bot = new TelegramCommands(dir, store, fetcher, read, (m) =>
    logs.push(m),
  );
  return {
    dir,
    store,
    calls,
    logs,
    read,
    bot,
    setUpdates: (next: unknown[]) => (updates = next),
    setStatus: (next: number) => (status = next),
    fetcher,
  };
}
describe("Telegram command receiver", () => {
  it("is opt-in and restricts reads and buttons to the configured chat", async () => {
    const c = setup();
    c.store.save(
      "telegram",
      false,
      telegramConfig.parse({ chatId: "1234", receiveCommands: true }),
    );
    await c.bot.poll();
    expect(c.calls).toEqual([]);
    c.store.save(
      "telegram",
      true,
      telegramConfig.parse({ chatId: "1234", receiveCommands: true }),
    );
    c.setUpdates([
      { update_id: 1, message: { chat: { id: 999 }, text: "/stock" } },
      { update_id: 2, message: { chat: { id: 1234 }, text: "/stock SKU-1" } },
    ]);
    await c.bot.poll();
    expect(c.read).toHaveBeenCalledTimes(1);
    expect(c.read).toHaveBeenCalledWith({ command: "stock", search: "SKU-1" });
    const send = c.calls.find((x) => x.method === "sendMessage")!;
    expect(send.body.chat_id).toBe("1234");
    expect(send.body.reply_markup).toHaveProperty("inline_keyboard");
    await c.bot.poll();
    expect(c.read).toHaveBeenCalledTimes(1);
    expect(
      c.calls.filter((c) => c.method === "getUpdates").at(-1)!.body.offset,
    ).toBe(3);
  });
  it.each(["start", "help", "report", "orders", "critical", "unknown"])(
    "handles /%s and restarts without replaying acknowledged updates",
    async (command) => {
      const c = setup();
      c.setUpdates([
        { update_id: 8, message: { chat: { id: 1234 }, text: "/" + command } },
      ]);
      await c.bot.poll();
      expect(c.read.mock.calls[0][0].command).toBe(
        command === "start" || command === "unknown" ? "help" : command,
      );
      const restarted = new TelegramCommands(
        c.dir,
        c.store,
        c.fetcher,
        c.read,
        () => {},
      );
      await restarted.poll();
      expect(c.read).toHaveBeenCalledTimes(1);
    },
  );
  it("acknowledges authorized callback buttons and ignores foreign callbacks", async () => {
    const c = setup();
    c.setUpdates([
      {
        update_id: 1,
        callback_query: {
          id: "a",
          message: { chat: { id: 1234 } },
          data: "sf:report",
        },
      },
      {
        update_id: 2,
        callback_query: {
          id: "b",
          message: { chat: { id: 999 } },
          data: "sf:orders",
        },
      },
    ]);
    await c.bot.poll();
    expect(c.read).toHaveBeenCalledTimes(1);
    expect(c.calls.filter((c) => c.method === "answerCallbackQuery")).toEqual([
      { method: "answerCallbackQuery", body: { callback_query_id: "a" } },
    ]);
  });
  it("backs off on competing polling without resetting or deleting a webhook", async () => {
    const c = setup();
    c.setStatus(409);
    await c.bot.poll();
    await c.bot.poll();
    expect(c.calls).toHaveLength(1);
    expect(c.logs[0]).toContain("Другой процесс");
    expect(c.logs.join(" ")).not.toContain("AAAA");
  });
  it("does not send a pending response after the owner disables commands", async () => {
    const c = setup();
    let release: (s: string) => void = () => {};
    const bot = new TelegramCommands(
      c.dir,
      c.store,
      c.fetcher,
      () => new Promise<string>((resolve) => (release = resolve)),
      () => {},
    );
    c.setUpdates([
      { update_id: 1, message: { chat: { id: 1234 }, text: "/report" } },
    ]);
    const pending = bot.poll();
    await vi.waitFor(() => expect(c.calls).toHaveLength(1));
    c.store.save(
      "telegram",
      false,
      telegramConfig.parse({ chatId: "1234", receiveCommands: true }),
    );
    release("SENSITIVE");
    await pending;
    expect(c.calls.filter((c) => c.method === "sendMessage")).toHaveLength(0);
  });
  it("formats a real core report, inventory, orders and critical journal without modifying the ledger", async () => {
    const c = setup(),
      s = new Service(path.join(c.dir, "data"));
    services.push(s);
    const store = s.ledger.saveStore({
      name: "Test store",
      active: true,
      address: "",
      contact: "",
    });
    const product = s.ledger.saveProduct({
      sku: "007",
      name: "Tea",
      price: 2500,
      cost: 1000,
      minimum: 2000,
    });
    s.ledger.post({
      id: randomUUID(),
      kind: "receipt",
      store: store.id,
      lines: [{ product: product.id, qty: 3000, price: 1000 }],
    });
    s.ledger.post({
      id: randomUUID(),
      kind: "sale",
      store: store.id,
      lines: [{ product: product.id, qty: 1000 }],
    });
    const count = s.db.one<{ n: number }>(
      "SELECT COUNT(*) n FROM documents",
    )!.n;
    expect(
      await s.execute("telegramRead", { command: "stock", search: "007" }),
    ).toContain("Test store: 2");
    expect(await s.execute("telegramRead", { command: "report" })).toContain(
      "25.00",
    );
    expect(await s.execute("telegramRead", { command: "orders" })).toContain(
      "Открытых заказов нет",
    );
    expect(await s.execute("telegramRead", { command: "critical" })).toContain(
      "Низких остатков",
    );
    expect(s.db.one<{ n: number }>("SELECT COUNT(*) n FROM documents")!.n).toBe(
      count,
    );
  });
});
