import { z } from "zod";
import { id, exportReports } from "./primitives.js";
import { notificationChannels } from "./integrations.js";
import { tradeRecipeSchema } from "./trading.js";

// Автоматизация: сценарии «когда → что делать». Шаги берутся только из фиксированного набора:
// произвольных команд, скриптов и путей нет. Папки выбираются системным диалогом и хранятся
// отдельно (сценарий ссылается на них по идентификатору).
export const runStatuses = [
  "queued",
  "running",
  "awaiting",
  "done",
  "failed",
  "cancelled",
  "skipped",
] as const;
export type RunStatus = (typeof runStatuses)[number];
export const triggerKinds = ["manual", "interval", "daily", "folder"] as const;
export type TriggerKind = (typeof triggerKinds)[number];

/** Показатели для условий: считаются на момент проверки или берутся из предыдущих шагов. */
export const workflowMetrics = [
  "lowStockCount",
  "draftCount",
  "changes",
  "review",
  "newItems",
  "errors",
  "suspicious",
] as const;
export type WorkflowMetric = (typeof workflowMetrics)[number];
export const compareOps = [">", ">=", "<", "<=", "==", "!="] as const;

/** Идентификатор выбранной папки; null — папку ещё не выбрали (сценарий нельзя включить). */
const folder = id.nullable();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** Маска имени файла: только * и ?, без разделителей пути. */
const pattern = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[^\\/:"<>|]+$/);
/** Шаблон имени файла: слова, цифры, пробел, . _ - и подстановки в фигурных скобках. */
const nameTemplate = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\\/:*?"<>|]+$/);

export const triggerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("manual") }),
  z.object({
    kind: z.literal("interval"),
    minutes: z.number().int().min(5).max(10080),
  }),
  z.object({
    kind: z.literal("daily"),
    time,
    /** Дни недели, 0 — воскресенье (как в JavaScript). */
    weekdays: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .max(7)
      .default([0, 1, 2, 3, 4, 5, 6]),
  }),
  z.object({
    kind: z.literal("folder"),
    folder,
    pattern: pattern.default("*"),
  }),
]);
export type Trigger = z.output<typeof triggerSchema>;

const base = {
  id,
  /** Сколько раз повторить шаг при ошибке. */
  retries: z.number().int().min(0).max(5).default(0),
  retryDelaySec: z.number().int().min(5).max(3600).default(60),
};
const exportWhat = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("report"), report: z.enum(exportReports) }),
  z.object({ kind: z.literal("management") }),
  z.object({
    kind: z.literal("priceList"),
    priceKind: z.enum(["retail", "wholesale"]).default("retail"),
  }),
]);
export const stepSchema = z.discriminatedUnion("kind", [
  z.object({
    ...base, kind: z.literal("tradePlan"), recipeName: z.string().max(200).default(""),
    recipe: tradeRecipeSchema.nullable(), sheet: z.string().trim().min(1).max(31),
    headerRow: z.number().int().min(1).max(10000).default(1), grouped: z.boolean().default(false),
    folder, name: nameTemplate.default("Trade-{date}"),
  }),
  z.object({ ...base, kind: z.literal("cloudSync"), profile: id }),
  z.object({
    ...base,
    kind: z.literal("export"),
    what: exportWhat,
    format: z.enum(["xlsx", "csv", "pdf"]),
    /** За сколько последних дней брать данные; 0 — за всё время. */
    days: z.number().int().min(0).max(3650).default(30),
    folder,
    name: nameTemplate.default("{what}-{date}"),
  }),
  z.object({ ...base, kind: z.literal("backup"), folder }),
  z.object({
    ...base,
    kind: z.literal("purchaseDrafts"),
    store: id,
    windowDays: z
      .union([z.literal(7), z.literal(30), z.literal(60), z.literal(90)])
      .default(30),
    coverDays: z.number().int().min(0).max(365).default(14),
    supplierChoice: z.enum(["primary", "cheapest"]).default("primary"),
  }),
  z.object({ ...base, kind: z.literal("priceListAnalyze"), supplier: id }),
  /** Применение прайса меняет цены, поэтому всегда ждёт подтверждения. */
  z.object({ ...base, kind: z.literal("priceListApply") }),
  z.object({
    ...base,
    kind: z.literal("condition"),
    metric: z.enum(workflowMetrics),
    op: z.enum(compareOps),
    value: z.number().int().min(0).max(1_000_000),
  }),
  z.object({
    ...base,
    kind: z.literal("notify"),
    message: z.string().trim().min(1).max(300),
    level: z.enum(["info", "warn"]).default("info"),
  }),
  /** Сообщение во внешний сервис (Telegram, веб-хук): нужна включённая интеграция. */
  z.object({
    ...base,
    kind: z.literal("send"),
    channel: z.enum(notificationChannels),
    message: z.string().trim().min(1).max(1000),
    level: z.enum(["info", "warn", "error"]).default("info"),
  }),
]);
export type Step = z.output<typeof stepSchema>;
export type StepKind = Step["kind"];
export const stepKinds = [
  "tradePlan",
  "cloudSync",
  "export",
  "backup",
  "purchaseDrafts",
  "priceListAnalyze",
  "priceListApply",
  "condition",
  "notify",
  "send",
] as const satisfies readonly StepKind[];
/** Шаги, которые выполняются только после подтверждения пользователя. */
export const needsApproval = (step: { kind: StepKind }) =>
  step.kind === "priceListApply";

export const workflowDef = z
  .object({
    name: z.string().trim().min(1).max(120),
    enabled: z.boolean().default(false),
    trigger: triggerSchema,
    steps: z.array(stepSchema).min(1).max(30),
  })
  .superRefine((def, ctx) => {
    // params.code позволяет окну показать сообщение на языке интерфейса.
    const issue = (
      code: string,
      message: string,
      path: (string | number)[] = [],
    ) => ctx.addIssue({ code: "custom", message, path, params: { code } });
    if (new Set(def.steps.map((s) => s.id)).size !== def.steps.length)
      issue("dupId", "Шаги должны иметь разные идентификаторы", ["steps"]);
    let analyzed = false;
    const tradeSteps = def.steps.filter(s => s.kind === "tradePlan");
    if (tradeSteps.length > 1) issue("tradeOnce", "Добавьте только один торговый расчёт", ["steps"]);
    def.steps.forEach((s, i) => {
      if (s.kind === "tradePlan") {
        if (def.trigger.kind !== "folder") issue("tradeFolder", "Для торгового расчёта выберите запуск по файлу XLSX из папки", ["steps",i]);
        if (!s.recipe) issue("tradeRecipe", "Выберите сохранённый торговый рецепт", ["steps",i,"recipe"]);
      }
      if (s.kind === "export" && s.format === "csv" && s.what.kind !== "report")
        issue("csv", "CSV доступен только для стандартных отчётов", [
          "steps",
          i,
          "format",
        ]);
      if (s.kind === "priceListAnalyze") {
        if (def.trigger.kind !== "folder")
          issue(
            "needFolderTrigger",
            "Анализ прайс-листа работает только по файлу из папки",
            ["steps", i],
          );
        if (analyzed)
          issue("analyzeOnce", "Анализ прайс-листа уже есть в сценарии", [
            "steps",
            i,
          ]);
        analyzed = true;
      }
      if (s.kind === "priceListApply" && !analyzed)
        issue("needAnalyze", "Перед применением прайс-листа нужен его анализ", [
          "steps",
          i,
        ]);
      if (def.enabled && "folder" in s && s.folder === null)
        issue("folder", "Выберите папку", ["steps", i, "folder"]);
    });
    if (
      def.enabled &&
      def.trigger.kind === "folder" &&
      def.trigger.folder === null
    )
      issue("folder", "Выберите папку", ["trigger", "folder"]);
  });
export type WorkflowDef = z.output<typeof workflowDef>;
export type WorkflowDefInput = z.input<typeof workflowDef>;

/** Формат файла для переноса сценария между компьютерами (папки не передаются). */
export const workflowFile = z.object({
  format: z.literal("storeflow-workflow"),
  version: z.literal(1),
  workflow: workflowDef,
  /** Подписи папок: по ним пользователь понимает, какую папку выбрать заново. */
  folderLabels: z.record(z.string(), z.string().max(200)).default({}),
});
export type WorkflowFile = z.output<typeof workflowFile>;

export const workflowActions = {
  workflowList: z.object({}),
  workflowSave: z.object({ id: id.optional(), workflow: workflowDef }),
  workflowToggle: z.object({ id, enabled: z.boolean() }),
  workflowDelete: z.object({ id }),
  /** Запуск вручную (годится для любого сценария, в том числе выключенного). */
  workflowRun: z.object({ id }),
  workflowRunFile: z.object({ id }).strict(),
  workflowRetryTrade: z.object({id, confirm:z.literal(true)}).strict(),
  workflowRuns: z.object({
    /** active — выполняются, ждут очереди или подтверждения. */
    status: z.enum([...runStatuses, "active"]).optional(),
    limit: z.number().int().min(1).max(500).default(100),
  }),
  workflowRunDetail: z.object({ id }),
  workflowApprove: z.object({ id, confirm: z.literal(true) }),
  workflowReject: z.object({ id }),
  workflowCancel: z.object({ id }),
  /** Выбор папки выполняет main (системный диалог); результат — идентификатор папки. */
  workflowFolderPick: z.object({}),
  workflowFolders: z.object({}),
  workflowExport: z.object({ id }),
  workflowImport: z.object({}),
  notifications: z.object({
    unreadOnly: z.boolean().default(false),
    limit: z.number().int().min(1).max(200).default(50),
  }),
  notificationsRead: z.object({ ids: z.array(id).max(200).optional() }),
  automationStatus: z.object({}),
};

// ---------- результаты ----------
export type FolderRow = { id: string; path: string; label: string };
export type WorkflowSchedule = {
  state: "disabled" | "demo" | "license" | "access" | "active" | "approval" | "references" | "manual" | "folder" | "due" | "scheduled";
  at?: string;
};
export type WorkflowRow = {
  id: string;
  name: string;
  enabled: boolean;
  def: WorkflowDef;
  created: string;
  updated: string;
  lastFired: string | null;
  schedule?: WorkflowSchedule;
  /** Последний запуск этого сценария. */
  lastRun: {
    id: string;
    status: RunStatus;
    finished: string | null;
  } | null;
};
export type StepLog = {
  step: number;
  kind: StepKind;
  status:
    | "ok"
    | "failed"
    | "retry"
    | "skipped"
    | "awaiting"
    | "approved"
    | "rejected"
    | "cancelled";
  at: string;
  attempt: number;
  message: string;
};
export type Approval = {
  step: number;
  title: string;
  lines: string[];
  since: string;
};
export type RunSummary = {
  trade?:boolean;
  id: string;
  workflow: string;
  name: string;
  trigger: TriggerKind;
  created: string;
  started: string | null;
  finished: string | null;
  status: RunStatus;
  step: number;
  steps: number;
  error: string;
  /** Имя файла из папки, запустившего сценарий. */
  file: string;
  approval: Approval | null;
};
export type RunDetail = RunSummary & {
  log: StepLog[];
  def: WorkflowDef;
  tradeResult?: TradeRunResult;
};
export const tradeRunResultSchema=z.object({input:z.string().max(300),output:z.string().max(300),inputHash:z.string().regex(/^[a-f0-9]{64}$/),outputHash:z.string().regex(/^[a-f0-9]{64}$/),recipeHash:z.string().regex(/^[a-f0-9]{64}$/),rows:z.number().int().nonnegative(),lines:z.number().int().nonnegative(),quantity:z.number().finite().nonnegative(),sheet:z.string().max(31),recipeName:z.string().max(200),created:z.string().datetime(),warnings:z.array(z.string().max(1000)).max(100)}).strict();
export type TradeRunResult=z.infer<typeof tradeRunResultSchema>;
export type NotificationRow = {
  id: string;
  created: string;
  level: "info" | "warn" | "error";
  title: string;
  body: string;
  run: string | null;
  read: boolean;
};
export type AutomationStatus = {
  /** Запусков, ждущих подтверждения. */
  pending: number;
  unread: number;
  /** Сейчас выполняется запуск. */
  active: boolean;
  /** В демонстрационной базе сценарии не выполняются. */
  demo: boolean;
};
/** Событие worker → окно: обновить списки и показать уведомление. */
export type AutomationEvent =
  | { type: "automation" }
  | {
      type: "notify";
      level: "info" | "warn" | "error";
      title: string;
      body: string;
    };
