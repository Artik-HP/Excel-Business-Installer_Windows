import { z } from "zod";

export const connectorIds = ["onec", "github", "vercel", "slack", "linear", "northflank", "neon", "docker"] as const;
export type ConnectorId = typeof connectorIds[number];
export const connectorNames: Record<ConnectorId, string> = { onec: "1С:Предприятие · OData", github: "GitHub", vercel: "Vercel", slack: "Slack", linear: "Linear", northflank: "Northflank", neon: "Neon · защищённый backend", docker: "Docker · локальные контейнеры" };
export const notificationEvents = ["import", "transfer", "backup", "sync", "error", "lowStock", "task"] as const;
export type NotificationEvent = typeof notificationEvents[number];
export const connectorOperations = {
  onec: ["test", "catalog", "preview"],
  github: ["test", "branches", "commits", "ci", "releases", "issues", "pulls"],
  vercel: ["test", "projects", "deployments", "logs", "environment"],
  slack: ["test", "channels", "notify"],
  linear: ["test", "teams", "issues", "createIssue"],
  northflank: ["test", "projects", "services", "deployment", "logs"],
  neon: ["test", "snapshots", "export", "import"],
  docker: ["test", "containers", "logs", "inspect", "start", "stop", "restart"],
} as const satisfies Record<ConnectorId, readonly string[]>;
export const connectorOperationNames: Record<string, string> = {
  test: "Проверить соединение", catalog: "Прочитать номенклатуру", preview: "Предпросмотр сопоставления", branches: "Ветки", commits: "Последние коммиты", ci: "Проверки CI/CD", releases: "Релизы", issues: "Задачи", pulls: "Pull Requests", projects: "Проекты", deployments: "Развёртывания", logs: "Последние записи журнала", environment: "Метаданные окружения", channels: "Каналы", notify: "Отправить уведомление", teams: "Команды", createIssue: "Создать задачу", services: "Сервисы", deployment: "Состояние сервиса", snapshots: "Список снимков", export: "Получить снимок", import: "Сохранить снимок в Neon", containers: "Контейнеры", inspect: "Состояние контейнера", start: "Запустить контейнер", stop: "Остановить контейнер", restart: "Перезапустить контейнер",
};
export const connectorMutationOperations = new Set(["notify", "createIssue", "import", "start", "stop", "restart"]);

export function connectorBaseProblem(value: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return "Адрес не должен содержать пароль, параметры или фрагмент";
    if (url.protocol === "https:") return null;
    if (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
  } catch { /* user-facing error below */ }
  return "Нужен HTTPS; HTTP разрешён только для localhost";
}
const identifier = z.string().trim().max(200).regex(/^[\p{L}\p{N}_.-]*$/u);
export const connectorConfigSchema = z.object({
  baseUrl: z.string().trim().max(500).default("").refine(v => connectorBaseProblem(v) === null),
  owner: identifier.default(""), repo: identifier.default(""), projectId: identifier.default(""), resourceId: identifier.default(""), teamId: identifier.default(""),
  entity: identifier.default(""), keyField: identifier.default("Ref_Key"), nameField: identifier.default("Description"), quantityField: identifier.default(""),
  auth: z.enum(["bearer", "basic", "raw"]).default("bearer"),
  channel: z.string().trim().max(100).regex(/^[A-Za-z0-9_-]*$/).default(""),
  events: z.array(z.enum(notificationEvents)).max(7).default(["error", "backup"]),
  minSeconds: z.number().int().min(1).max(86400).default(60),
}).strict();
export type ConnectorConfig = z.output<typeof connectorConfigSchema>;
const payloadSchema = z.object({
  message: z.string().trim().max(4000).optional(), event: z.enum(notificationEvents).optional(),
  title: z.string().trim().max(200).optional(), description: z.string().max(10000).optional(),
  snapshotId: z.string().trim().max(100).regex(/^[A-Za-z0-9_.-]+$/).optional(),
  snapshot: z.record(z.string().max(100), z.unknown()).optional(),
  existing: z.array(z.object({ key: z.string().max(200), name: z.string().max(500) }).strict()).max(5000).optional(),
}).strict();
export const connectorActions = {
  connectorList: z.object({}).strict(),
  connectorSave: z.object({ id: z.enum(connectorIds), enabled: z.boolean(), config: connectorConfigSchema }).strict(),
  connectorSecretSet: z.object({ id: z.enum(connectorIds), value: z.string().trim().min(1).max(4000).regex(/^[\x20-\x7e]+$/) }).strict(),
  connectorDisconnect: z.object({ id: z.enum(connectorIds) }).strict(),
  connectorRun: z.object({ id: z.enum(connectorIds), operation: z.string().min(1).max(40), confirmed: z.boolean().default(false), payload: payloadSchema.default({}) }).strict(),
};
export type ConnectorRun = z.output<typeof connectorActions.connectorRun>;
export type ConnectorResult = { ok: boolean; message: string; data?: unknown; truncated?: boolean };
export type ConnectorLog = { at: string; operation: string; ok: boolean; message: string };
export type ConnectorInfo = { id: ConnectorId; enabled: boolean; config: ConnectorConfig; secret: boolean; status: "disabled" | "unconfigured" | "pending" | "connected" | "error"; lastCheck: ConnectorLog | null; log: ConnectorLog[] };
export type ConnectorList = { encryption: boolean; items: ConnectorInfo[] };
