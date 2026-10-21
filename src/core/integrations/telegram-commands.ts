import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  integrationActions,
  type TelegramConfig,
} from "../../shared/integrations.js";
import type { IntegrationStore } from "./store.js";
import { httpPost, type FetchLike } from "./http.js";
import { TELEGRAM_API, fitTelegramText, telegramTokenOk } from "./providers.js";

type Command = z.output<typeof integrationActions.telegramRead>;
const chat = z.object({ id: z.number().int().safe() });
const updateSchema = z.object({
  update_id: z.number().int().nonnegative().safe(),
  message: z.object({ chat, text: z.string().max(4096).optional() }).optional(),
  callback_query: z
    .object({
      id: z.string().max(200),
      data: z.string().max(64).optional(),
      message: z.object({ chat }).optional(),
    })
    .optional(),
});
const keyboard = {
  inline_keyboard: [
    [
      { text: "Отчёт", callback_data: "sf:report" },
      { text: "Остатки", callback_data: "sf:stock" },
    ],
    [
      { text: "Заказы", callback_data: "sf:orders" },
      { text: "Критические события", callback_data: "sf:critical" },
    ],
  ],
};
/** Telegram answered and refused the request (4xx other than 409/429): repeating the same request will not help. */
class TelegramRefused extends Error {
  constructor(readonly status: number) {
    super("Telegram не принял запрос команды");
  }
}

/** One opt-in reader per app instance; offsets and secrets are local, never restored from SQLite. */
export class TelegramCommands {
  private busy = false;
  private timer?: ReturnType<typeof setInterval>;
  private stopped = false;
  private nextPoll = 0;
  private recent: number[] = [];
  constructor(
    private directory: string,
    private store: IntegrationStore,
    private fetcher: FetchLike,
    private read: (command: Command) => Promise<string>,
    private log: (message: string) => void,
    private base = TELEGRAM_API,
  ) {}
  start() {
    if (this.timer) return;
    this.stopped = false;
    this.timer = setInterval(() => {
      void this.poll().catch(() => this.log("Ошибка входящих команд Telegram"));
    }, 3000).unref();
  }
  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
  async poll() {
    if (this.busy || this.stopped || Date.now() < this.nextPoll) return;
    const info = this.store.get("telegram"),
      config = info.config as TelegramConfig;
    if (
      !info.enabled ||
      !config.receiveCommands ||
      !/^-?\d+$/.test(config.chatId)
    )
      return;
    const token = this.store.secret("telegram");
    if (!token || !telegramTokenOk(token)) return;
    this.busy = true;
    const current = () => {
      const now = this.store.get("telegram"),
        cfg = now.config as TelegramConfig;
      return (
        !this.stopped &&
        now.enabled &&
        cfg.receiveCommands &&
        cfg.chatId === config.chatId &&
        this.store.secret("telegram") === token
      );
    };
    const state = path.join(
      this.directory,
      "telegram-offset-" +
        createHash("sha256")
          .update(token + ":" + config.chatId)
          .digest("hex")
          .slice(0, 24) +
        ".json",
    );
    const api = async (method: string, body: object, large = false) => {
      const result = await httpPost(
        this.fetcher,
        `${this.base}/bot${token}/${method}`,
        { "content-type": "application/json" },
        JSON.stringify(body),
        10000,
        large ? 256 * 1024 : 64 * 1024,
      );
      if (result.status === 409) {
        this.nextPoll = Date.now() + 60000;
        throw new Error(
          "Другой процесс или webhook уже получает обновления этого бота",
        );
      }
      if (result.status === 429) {
        this.nextPoll = Date.now() + 60000;
        throw new Error("Лимит Telegram; опрос приостановлен на минуту");
      }
      if (result.status >= 400 && result.status < 500)
        throw new TelegramRefused(result.status);
      const parsed = JSON.parse(result.text) as {
        ok?: boolean;
        result?: unknown;
      };
      if (result.status !== 200 || !parsed.ok)
        throw new Error("Telegram не принял запрос команды");
      return parsed.result;
    };
    try {
      let offset = 0;
      try {
        offset = z
          .number()
          .int()
          .nonnegative()
          .safe()
          .parse(JSON.parse(fs.readFileSync(state, "utf8")).offset);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT")
          throw new Error("Повреждён локальный журнал команд Telegram");
      }
      const raw = await api(
        "getUpdates",
        {
          offset,
          timeout: 0,
          limit: 10,
          allowed_updates: ["message", "callback_query"],
        },
        true,
      );
      const updates = z.array(updateSchema).max(10).parse(raw);
      for (const update of updates.sort((a, b) => a.update_id - b.update_id)) {
        if (update.update_id < offset) continue;
        if (!current()) return;
        const callback = update.callback_query;
        const chatId = update.message?.chat.id ?? callback?.message?.chat.id;
        if (String(chatId) === config.chatId) {
          const text =
            update.message?.text ??
            (callback?.data?.startsWith("sf:")
              ? "/" + callback.data.slice(3)
              : "");
          if (text.startsWith("/")) {
            const match = /^\/(\w+)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/.exec(
              text,
            );
            const command = integrationActions.telegramRead.safeParse({
              command: match?.[1] === "start" ? "help" : match?.[1],
              search: match?.[2]?.slice(0, 100) ?? "",
            });
            this.recent = this.recent.filter(
              (time) => Date.now() - time < 60000,
            );
            if (this.recent.length < 20) {
              this.recent.push(Date.now());
              let reply: string;
              try {
                reply = await this.read(
                  command.success
                    ? command.data
                    : { command: "help", search: "" },
                );
              } catch {
                reply =
                  "Не удалось прочитать данные StoreFlow. Повторите команду позже.";
                this.log("Сбой чтения данных для команды Telegram");
              }
              if (!current()) return;
              try {
                await api("sendMessage", {
                  chat_id: config.chatId,
                  text: fitTelegramText(reply),
                  reply_markup: keyboard,
                  disable_web_page_preview: true,
                });
              } catch (error) {
                // A refused reply (bot blocked, chat gone) stays refused: the command is confirmed and skipped, otherwise
                // it would be read and refused again on every poll and hold back every later command. Network and
                // server errors still propagate, so the update stays unconfirmed and the reply is retried.
                if (!(error instanceof TelegramRefused)) throw error;
                this.log(
                  `Telegram отклонил ответ на команду (код ${error.status}); команда пропущена`,
                );
              }
            }
          }
          // Only stops the spinner on the pressed button, so a failure is ignored: Telegram refuses it for a press older
          // than about 15 minutes (pressed while StoreFlow was closed), and an exception here would leave the update
          // unconfirmed - the reply above would then be sent again on every poll for as long as Telegram keeps the update.
          if (callback && current())
            await api("answerCallbackQuery", {
              callback_query_id: callback.id,
            }).catch(() => undefined);
        }
        offset = update.update_id + 1;
        fs.mkdirSync(this.directory, { recursive: true });
        const temp = `${state}.${randomUUID()}.tmp`,
          fd = fs.openSync(temp, "wx");
        try {
          fs.writeFileSync(fd, JSON.stringify({ offset }));
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        try {
          fs.renameSync(temp, state);
        } finally {
          fs.rmSync(temp, { force: true });
        }
      }
    } catch (error) {
      // Never include a transport exception or URL containing the token in a log.
      this.log(
        error instanceof Error &&
          /^(Другой процесс|Лимит Telegram|Повреждён локальный)/.test(
            error.message,
          )
          ? error.message
          : "Не удалось получить или обработать команды Telegram",
      );
      this.nextPoll = Math.max(this.nextPoll, Date.now() + 15000);
    } finally {
      this.busy = false;
    }
  }
}
