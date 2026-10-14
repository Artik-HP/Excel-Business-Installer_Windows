import {
  integrationIds,
  type ExternalMessage,
  type IntegrationConfig,
  type IntegrationId,
  type IntegrationList,
  type NotifyLevel,
  type SendResult,
  type TelegramConfig,
  type WebhookConfig,
} from "../../shared/integrations.js";
import type { FetchLike } from "./http.js";
import {
  TELEGRAM_API,
  headerValueOk,
  sendTelegram,
  sendWebhook,
  telegramTokenOk,
} from "./providers.js";
import type { IntegrationStore } from "./store.js";

const NAMES: Record<IntegrationId, string> = {
  telegram: "Telegram",
  webhook: "Веб-хук",
};
const RANK: Record<NotifyLevel, number> = { info: 0, warn: 1, error: 2 };
/** Не больше стольких сообщений в минуту на сервис: зацикленный сценарий не завалит чат. */
const PER_MINUTE = 20;

export type IntegrationsOptions = {
  /** Адрес API Telegram; меняется только в автотестах окна. */
  telegramBase?: string;
  now?: () => Date;
};

/** Внешние сервисы: настройки, секреты, тест, отправка и дублирование уведомлений автоматизации. */
export class Integrations {
  private sent = new Map<IntegrationId, number[]>();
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
    if (id === "webhook" && !headerValueOk(value))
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
    id: IntegrationId,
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
      if (!secret)
        return { ok: false, message: "Токен бота не задан" };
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
  private limit(id: IntegrationId): boolean {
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
  send(id: IntegrationId, message: ExternalMessage): Promise<SendResult> {
    return this.deliver(id, message, false);
  }
  async test(id: IntegrationId): Promise<SendResult> {
    const result = await this.deliver(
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
      integrationIds.map(async (id) => {
        const info = this.store.get(id);
        const cfg = info.config as TelegramConfig | WebhookConfig;
        if (!info.enabled || !cfg.mirror) return;
        if (RANK[message.level] < RANK[cfg.minLevel]) return;
        try {
          await this.deliver(id, message, false);
        } catch {
          /* сбой внешнего сервиса не должен мешать работе программы */
        }
      }),
    );
  }
}
