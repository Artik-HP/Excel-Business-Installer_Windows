import { z } from "zod";

export const OPENROUTER_SOL = { baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-6.1-sol" } as const;

// Внешние сервисы: необязательны, по умолчанию выключены, программа работает без них. Секреты
// (токены) хранит только main в зашифрованном виде; окно может лишь задать или удалить секрет и
// узнать, что он сохранён.
/** Куда можно отправлять сообщения (шаг сценария, дублирование уведомлений). */
export const notificationChannels = ["telegram", "webhook"] as const;
export type NotificationChannel = (typeof notificationChannels)[number];
/** Все внешние сервисы: каналы сообщений и необязательная модель для помощника. */
export const integrationIds = [...notificationChannels, "llm"] as const;
export type IntegrationId = (typeof integrationIds)[number];
export const notifyLevels = ["info", "warn", "error"] as const;
export type NotifyLevel = (typeof notifyLevels)[number];

/**
 * Адрес веб-хука: только https://; http:// допустим лишь для этого компьютера (localhost), чтобы
 * токен не уходил по сети открытым текстом. Логин и пароль в адресе запрещены.
 */
export function webhookUrlProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "Адрес указан неверно";
  }
  if (url.username || url.password)
    return "Не указывайте логин и пароль в адресе: токен вводится отдельно";
  if (url.protocol === "https:") return null;
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol === "http:" && loopback) return null;
  return "Нужен адрес https:// (http:// допустим только для этого компьютера)";
}

const level = z.enum(notifyLevels);
export const telegramConfig = z.object({
  /** Входящие команды явно включаются владельцем для одного числового chat ID. */
  receiveCommands: z.boolean().optional(),
  /** Числовой идентификатор чата или @канал; пусто — ещё не указан. */
  chatId: z
    .string()
    .trim()
    .max(40)
    .regex(/^(|-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/),
  /** Дублировать уведомления автоматизации. */
  mirror: z.boolean().default(false),
  /** Какие уведомления дублировать: не ниже этой важности. */
  minLevel: level.default("warn"),
}).refine(c => !c.receiveCommands || /^-?\d{1,20}$/.test(c.chatId), "Для входящих команд нужен числовой ID разрешённого чата");
export const webhookConfig = z.object({
  /** Пусто — ещё не указан. */
  url: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === "" || webhookUrlProblem(v) === null, {
      message: "Нужен адрес https:// (http:// допустим только для localhost)",
    }),
  /** Имя заголовка, в котором передаётся токен (значение — секрет). */
  headerName: z
    .string()
    .trim()
    .regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/)
    .default("Authorization"),
  mirror: z.boolean().default(false),
  minLevel: level.default("warn"),
});
/**
 * Внешняя модель для помощника: любой OpenAI-совместимый сервер (облачный или свой, например
 * Ollama или LM Studio на этом компьютере). План: только запрос; диалог: ограниченная история
 * сообщений и краткие итоги планов. Явно прикреплённые пользователем файлы
 * включаются в запрос только при разрешённом allowFileContent.
 */
export const llmConfig = z.object({
  /** Адрес до «/chat/completions», например https://api.openai.com/v1; пусто — не указан. */
  baseUrl: z
    .string()
    .trim()
    .max(300)
    .refine((v) => v === "" || webhookUrlProblem(v) === null, {
      message: "Нужен адрес https:// (http:// допустим только для localhost)",
    }),
  /** Имя модели, как его ждёт сервер. */
  model: z.string().trim().max(100),
  fallbackModel: z.string().trim().max(100).optional(),
  maxTokens: z.number().int().min(128).max(32768).optional(),
  allowFileContent: z.boolean().optional(),
  dailyBudgetUsd: z.number().finite().min(0).max(10000).optional(),
});
export type TelegramConfig = z.output<typeof telegramConfig>;
export type WebhookConfig = z.output<typeof webhookConfig>;
export type LlmConfig = z.output<typeof llmConfig>;
export type IntegrationConfig = TelegramConfig | WebhookConfig | LlmConfig;
/** У каналов сообщений есть «дублирование» уведомлений, у модели — нет. */
export const isChannelConfig = (
  c: IntegrationConfig,
): c is TelegramConfig | WebhookConfig => "mirror" in c;

export const integrationActions = {
  integrationModels: z.object({}).strict(),
  integrationUsage: z.object({}).strict(),
  telegramRead: z.object({ command: z.enum(["help", "report", "stock", "orders", "critical"]), search: z.string().trim().max(100).default("") }),
  /** Список с состоянием; секреты не возвращаются. */
  integrations: z.object({}),
  integrationSave: z.discriminatedUnion("id", [
    z.object({
      id: z.literal("telegram"),
      enabled: z.boolean(),
      config: telegramConfig,
    }),
    z.object({
      id: z.literal("webhook"),
      enabled: z.boolean(),
      config: webhookConfig,
    }),
    z.object({
      id: z.literal("llm"),
      enabled: z.boolean(),
      config: llmConfig,
    }),
  ]),
  /** Секрет принимается один раз и сразу шифруется; обратно окно его не получает. */
  integrationSecretSet: z.object({
    id: z.enum(integrationIds),
    value: z.string().trim().min(1).max(500),
  }),
  integrationSecretClear: z.object({ id: z.enum(integrationIds) }),
  /** Тестовое сообщение по сохранённым настройкам (даже если интеграция ещё выключена). */
  integrationTest: z.object({ id: z.enum(integrationIds) }),
};

export type SendResult = { ok: boolean; message: string };
export type IntegrationTestResult = SendResult & { phase: "setup" | "network" | "provider" | "success" };
/** Сообщение для внешнего сервиса: то же, что внутреннее уведомление. */
export type ExternalMessage = {
  level: NotifyLevel;
  title: string;
  body: string;
};
export type IntegrationInfo = {
  id: IntegrationId;
  enabled: boolean;
  config: IntegrationConfig;
  /** Секрет сохранён и расшифровывается на этом компьютере. */
  secret: boolean;
  lastTest: { at: string; ok: boolean; message: string } | null;
};
export type IntegrationList = {
  /** Шифрование Windows доступно: без него секреты не сохраняются вовсе. */
  encryption: boolean;
  items: IntegrationInfo[];
};
export type LlmUsage = { day: string; requests: number; promptTokens: number; completionTokens: number; costUsd: number; unknownCostRequests: number; reservedUsd: number };
export type LlmModel = { id: string; name: string; contextLength: number | null; promptUsdPerToken: number | null; completionUsdPerToken: number | null };
