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
  type IntegrationTestResult,
  type TelegramConfig,
  type WebhookConfig,
  type LlmModel,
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
import { modelCatalog } from "./model-catalog.js";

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
  private catalog: LlmModel[] = [];
  private catalogBase = "";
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
    transport = this.fetchImpl,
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
        transport,
        this.options.telegramBase ?? TELEGRAM_API,
        secret,
        info.config as TelegramConfig,
        message,
      );
    }
    return sendWebhook(
      transport,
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
  async test(id: IntegrationId): Promise<IntegrationTestResult> {
    let attempted = false;
    let responded = false;
    const transport: FetchLike = async (url, init) => {
      attempted = true;
      const response = await this.fetchImpl(url, init);
      responded = true;
      return response;
    };
    const result =
      id === "llm"
        ? await this.testModel(transport)
        : await this.deliver(
            id,
            {
              level: "info",
              title: "StoreFlow",
              body: "Тестовое сообщение: связь настроена",
            },
            true,
            transport,
          );
    this.store.recordTest(id, this.now(), result.ok, result.message);
    return { ...result, phase: result.ok ? "success" : responded ? "provider" : attempted ? "network" : "setup" };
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
  async models() {
    const config = this.store.get("llm").config as LlmConfig;
    this.catalog = await modelCatalog(this.fetchImpl, this.store.secret("llm"), config);
    this.catalogBase = config.baseUrl;
    return this.catalog;
  }
  usage() { return this.store.usage(dayOf(this.now())); }
  private policy(config: LlmConfig, transport = this.fetchImpl) {
    let lastReserved = 0;
    let blocked: string | null = null;
    const fetchImpl: FetchLike = async (url, init) => {
      if (config.dailyBudgetUsd !== undefined && init.method === "POST") {
        const model = this.catalogBase === config.baseUrl ? this.catalog.find(item => item.id === config.model) : undefined;
        if (!model || model.promptUsdPerToken === null || model.completionUsdPerToken === null) { blocked = "Загрузите каталог моделей с известными тарифами для контроля бюджета"; throw new Error("budgetPricing"); }
        // UTF-8 bytes deliberately overestimate prompt tokens, including the full system prompt.
        const body = JSON.parse(init.body ?? "{}") as { max_tokens?: number };
        lastReserved = Buffer.byteLength(init.body ?? "", "utf8") * model.promptUsdPerToken + (body.max_tokens ?? 8192) * model.completionUsdPerToken;
        const usage = this.usage();
        if (usage.costUsd + usage.reservedUsd + lastReserved > config.dailyBudgetUsd) { blocked = "Запрос не отправлен: консервативная оценка превышает оставшийся дневной бюджет AI"; throw new Error("budgetLimit"); }
        this.store.reserve(usage.day, lastReserved);
      }
      return transport(url, init);
    };
    return { fetchImpl, reserved: () => lastReserved, problem: () => blocked };
  }
  private retryWithFallback(config: LlmConfig, message: string) {
    return Boolean(config.fallbackModel && config.fallbackModel !== config.model && /(?:ошибкой 50[234]|не ответил|связаться с сервером|запросов к модели|имя модели указаны неверно)/i.test(message));
  }
  private budgetProblem(config: LlmConfig) {
    if (config.dailyBudgetUsd === undefined) return null;
    if (config.dailyBudgetUsd <= this.usage().costUsd + this.usage().reservedUsd) return "Дневной бюджет AI исчерпан; проверьте статистику и лимит провайдера";
    const model = this.catalogBase === config.baseUrl ? this.catalog.find(item => item.id === config.model) : undefined;
    if (!model || model.promptUsdPerToken === null || model.completionUsdPerToken === null) return "Для контроля бюджета сначала загрузите каталог моделей с тарифами. Неизвестная стоимость не считается нулевой";
    return null;
  }
  async chat(messages: ChatMessage[], mode: "auto" | "chat", language: string): Promise<ChatModelResult> {
    const info = this.store.get("llm");
    if (!info.enabled) return { ok: false, message: "Внешняя модель выключена: включите её в разделе «Интеграции»" };
    const config = info.config as LlmConfig, problem = this.budgetProblem(config);
    if (problem) return { ok: false, message: problem };
    const policy = this.policy(config);
    let result = await askChatModel(policy.fetchImpl, this.store.secret("llm"), config, messages, mode, dayOf(this.now()), language);
    if (policy.problem()) return { ok: false, message: policy.problem()! };
    if (result.ok) this.store.recordUsage(dayOf(this.now()), { ...result.usage, costUsd: result.costUsd }, policy.reserved());
    else if (this.retryWithFallback(config, result.message)) {
      const fallback = { ...config, model: config.fallbackModel! }, fallbackPolicy = this.policy(fallback);
      const fallbackProblem = this.budgetProblem(fallback);
      if (fallbackProblem) return { ok: false, message: fallbackProblem };
      result = await askChatModel(fallbackPolicy.fetchImpl, this.store.secret("llm"), fallback, messages, mode, dayOf(this.now()), language);
      if (fallbackPolicy.problem()) return { ok: false, message: fallbackPolicy.problem()! };
      if (result.ok) this.store.recordUsage(dayOf(this.now()), { ...result.usage, costUsd: result.costUsd }, fallbackPolicy.reserved());
    }
    return result;
  }
  private async testModel(transport: FetchLike): Promise<SendResult> {
    const info = this.store.get("llm");
    const config = info.config as LlmConfig, problem = this.budgetProblem(config), policy = this.policy(config, transport);
    if (problem) return { ok: false, message: problem };
    const answer = await askModel(
      policy.fetchImpl,
      this.store.secret("llm"),
      config,
      "Show products with less than 5 left",
      dayOf(this.now()),
    );
    if (policy.problem()) return { ok: false, message: policy.problem()! };
    if (answer.ok) this.store.recordUsage(dayOf(this.now()), answer, policy.reserved());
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
    const config = info.config as LlmConfig, problem = this.budgetProblem(config);
    if (problem) return { ok: false, message: problem, text: "" };
    const policy = this.policy(config);
    let result = await askModel(
      policy.fetchImpl,
      this.store.secret("llm"),
      config,
      query,
      dayOf(this.now()),
    );
    if (policy.problem()) return { ok: false, message: policy.problem()!, text: "" };
    if (result.ok) this.store.recordUsage(dayOf(this.now()), result, policy.reserved());
    else if (this.retryWithFallback(config, result.message)) {
      const fallback = { ...config, model: config.fallbackModel! }, fallbackProblem = this.budgetProblem(fallback), fallbackPolicy = this.policy(fallback);
      if (fallbackProblem) return { ok: false, message: fallbackProblem, text: "" };
      result = await askModel(fallbackPolicy.fetchImpl, this.store.secret("llm"), fallback, query, dayOf(this.now()));
      if (fallbackPolicy.problem()) return { ok: false, message: fallbackPolicy.problem()!, text: "" };
      if (result.ok) this.store.recordUsage(dayOf(this.now()), result, fallbackPolicy.reserved());
    }
    return result;
  }
}
