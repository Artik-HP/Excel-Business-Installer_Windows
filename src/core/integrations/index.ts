import {
  isChannelConfig,
  notificationChannels,
  type ExternalMessage,
  type IntegrationConfig,
  type IntegrationId,
  type IntegrationList,
  type LlmConfig,
  type NotificationChannel,
  type NotifyLevel,
  type SendResult,
  type TelegramConfig,
  type WebhookConfig,
} from "../../shared/integrations.js";
import type { FetchLike } from "./http.js";
import { askChatModel, type ChatModelResult } from "./chat-model.js";
import type { ChatMessage } from "../../shared/assistant-chat.js";
import {
  TELEGRAM_API,
  askModel,
  headerValueOk,
  sendTelegram,
  sendWebhook,
  telegramTokenOk,
} from "./providers.js";
import type { IntegrationStore } from "./store.js";

const NAMES: Record<NotificationChannel, string> = {
  telegram: "Telegram",
  webhook: "Веб-хук",
};
const RANK: Record<NotifyLevel, number> = { info: 0, warn: 1, error: 2 };
/** Не больше стольких сообщений в минуту на сервис: зацикленный сценарий не завалит чат. */
const PER_MINUTE = 20;
const dayOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export type IntegrationsOptions = {
  /** Адрес API Telegram; меняется только в автотестах окна. */
  telegramBase?: string;
  now?: () => Date;
};

/**
 * Внешние сервисы: настройки, секреты, тест, отправка сообщений, дублирование уведомлений
 * автоматизации и (необязательно) внешняя модель для помощника.
 */
export class Integrations {
  private sent = new Map<NotificationChannel, number[]>();
  constructor(
    private store: IntegrationStore,
    private fetchImpl: FetchLike,
    private options: IntegrationsOptions = {},
  ) {}
  private now = () => (this.options.now ?? (() => new Date()))();

  list(): IntegrationList {
    return { encryption: this.store.encryption, items: this.store.list() };
  }
  save(id: IntegrationId, enabled: boolean, config: IntegrationConfig) {
    this.store.save(id, enabled, config);
    return this.list();
  }
  setSecret(id: IntegrationId, value: string) {
    if (id === "telegram" && !telegramTokenOk(value))
      throw new Error(
        "Токен бота выглядит так: 123456789:AAH… — его выдаёт @BotFather",
      );
    if (id !== "telegram" && !headerValueOk(value))
      throw new Error(
        "Токен может содержать только печатные латинские символы без переводов строки",
      );
    this.store.setSecret(id, value);
    return this.list();
  }
  clearSecret(id: IntegrationId) {
    this.store.clearSecret(id);
    return this.list();
  }

  /** Отправка по сохранённым настройкам; `force` — тест выключенной интеграции. */
  private async deliver(
    id: NotificationChannel,
    message: ExternalMessage,
    force: boolean,
  ): Promise<SendResult> {
    const info = this.store.get(id);
    if (!force && !info.enabled)
      return {
        ok: false,
        message: `«${NAMES[id]}» выключен: включите его в разделе «Интеграции»`,
      };
    if (!this.limit(id))
      return { ok: false, message: "Слишком много сообщений за минуту" };
    const secret = this.store.secret(id);
    if (id === "telegram") {
      if (!secret) return { ok: false, message: "Токен бота не задан" };
      return sendTelegram(
        this.fetchImpl,
        this.options.telegramBase ?? TELEGRAM_API,
        secret,
        info.config as TelegramConfig,
        message,
      );
    }
    return sendWebhook(
      this.fetchImpl,
      secret,
      info.config as WebhookConfig,
      message,
      this.now(),
    );
  }
  /** Скользящее окно в минуту. */
  private limit(id: NotificationChannel): boolean {
    const now = this.now().getTime();
    const recent = (this.sent.get(id) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= PER_MINUTE) {
      this.sent.set(id, recent);
      return false;
    }
    recent.push(now);
    this.sent.set(id, recent);
    return true;
  }

  /** Шаг сценария и другие явные отправки. */
  send(
    id: NotificationChannel,
    message: ExternalMessage,
  ): Promise<SendResult> {
    return this.deliver(id, message, false);
  }
  async test(id: IntegrationId): Promise<SendResult> {
    const result =
      id === "llm"
        ? await this.testModel()
        : await this.deliver(
            id,
            {
              level: "info",
              title: "StoreFlow",
              body: "Тестовое сообщение: связь настроена",
            },
            true,
          );
    this.store.recordTest(id, this.now(), result.ok, result.message);
    return result;
  }
  /** Копия уведомления автоматизации в сервисы с включённым «дублированием»; ошибок не бросает. */
  async mirror(message: ExternalMessage): Promise<void> {
    await Promise.all(
      notificationChannels.map(async (id) => {
        // Чтение настроек тоже внутри: main вызывает mirror без ожидания (`void`), и отказ здесь стал бы
        // необработанным отклонением обещания в основном процессе.
        try {
          const info = this.store.get(id);
          if (!info.enabled || !isChannelConfig(info.config)) return;
          if (!info.config.mirror) return;
          if (RANK[message.level] < RANK[info.config.minLevel]) return;
          await this.deliver(id, message, false);
        } catch {
          /* сбой внешнего сервиса или файла настроек не должен мешать работе программы */
        }
      }),
    );
  }

  // ---------- внешняя модель ----------
  async chat(messages: ChatMessage[], mode: "auto" | "chat", language: string): Promise<ChatModelResult> {
    const info = this.store.get("llm");
    if (!info.enabled) return { ok: false, message: "Внешняя модель выключена: включите её в разделе «Интеграции»" };
    return askChatModel(this.fetchImpl, this.store.secret("llm"), info.config as LlmConfig,
      messages, mode, dayOf(this.now()), language);
  }
  private async testModel(): Promise<SendResult> {
    const info = this.store.get("llm");
    const answer = await askModel(
      this.fetchImpl,
      this.store.secret("llm"),
      info.config as LlmConfig,
      "Show products with less than 5 left",
      dayOf(this.now()),
    );
    return { ok: answer.ok, message: answer.message };
  }
  /** Запрос к включённой модели; текст ответа проверяет помощник. Ничего, кроме запроса, не передаётся. */
  async askModel(query: string): Promise<SendResult & { text: string }> {
    const info = this.store.get("llm");
    if (!info.enabled)
      return {
        ok: false,
        message: "Внешняя модель выключена: включите её в разделе «Интеграции»",
        text: "",
      };
    return askModel(
      this.fetchImpl,
      this.store.secret("llm"),
      info.config as LlmConfig,
      query,
      dayOf(this.now()),
    );
  }
}
