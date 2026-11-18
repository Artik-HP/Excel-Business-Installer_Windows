import { z } from "zod";
import { cleanOpSchema } from "./clean.js";
import { ruleSchema } from "./rules.js";

// Конструктор переноса данных между таблицами любых форматов.
export const transferModes = [
  "copy",
  "move",
  "merge",
  "update",
  "appendNew",
  "replace",
] as const;
export type TransferMode = (typeof transferModes)[number];

const name = z.string().min(1).max(300);
export const columnMapSchema = z
  .object({
    /** Столбец в результате. */
    target: name,
    /** Откуда брать значение: столбец источника, выражение или константа (ровно одно). */
    source: z.string().max(300).optional(),
    expression: z.string().max(2000).optional(),
    constant: z.string().max(1000).optional(),
    type: z.enum(["text", "number", "date"]).default("text"),
    decimals: z.number().int().min(0).max(8).optional(),
    dateFormat: z.string().max(40).optional(),
  })
  .refine(
    (c) =>
      [c.source, c.expression, c.constant].filter((v) => v !== undefined)
        .length === 1,
    {
      message:
        "Для столбца нужно указать ровно одно: источник, выражение или константу",
    },
  );
export type ColumnMap = z.output<typeof columnMapSchema>;

export const transferDefSchema = z.object({
  mode: z.enum(transferModes),
  columns: z.array(columnMapSchema).min(1).max(200),
  /** Какие строки источника переносить. */
  filter: ruleSchema.optional(),
  /** Очистка источника перед сопоставлением. */
  preClean: z.array(cleanOpSchema).max(30).default([]),
  /** Ключи сопоставления строк (merge/update/appendNew): столбец источника ↔ столбец целевой таблицы. */
  key: z
    .array(z.object({ source: name, target: name }))
    .max(5)
    .default([]),
  /** Если у строки и в цели, и в источнике разные непустые значения. */
  conflict: z
    .enum(["keepTarget", "useSource", "skipRow", "fail"])
    .default("useSource"),
  /** Пустое значение источника не затирает значение цели. */
  skipEmptySource: z.boolean().default(true),
  /** Для update: какие столбцы цели разрешено менять (по умолчанию — все сопоставленные, кроме ключей). */
  updateFields: z.array(name).max(200).optional(),
  /** Добавить столбец с именем файла-источника каждой записи. */
  provenanceColumn: z.string().min(1).max(100).optional(),
  /** Один файл → несколько: разложить результат по значениям этого столбца результата. */
  splitBy: z.string().max(300).optional(),
  onRowError: z.enum(["skip", "fail"]).default("skip"),
  /** Исходные заголовки до очистки при сохранении шаблона. */
  expectedHeaders: z.object({
    sources: z.array(z.array(z.string().max(10000)).max(2000)).min(1).max(20),
    target: z.array(z.string().max(10000)).max(2000).optional(),
  }).optional(),
});
export function sameTransferHeaders(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((name, index) => name === right[index]);
}
export type TransferDef = z.output<typeof transferDefSchema>;
export type TransferDefInput = z.input<typeof transferDefSchema>;

export type PlanDiffKind = "insert" | "update" | "conflict" | "skip" | "error";
export type PlanDiff = {
  kind: PlanDiffKind;
  /** Имя файла-источника. */
  source: string;
  /** Номер строки источника. */
  row: number;
  targetRow?: number;
  key?: string;
  changes?: { column: string; before: string; after: string }[];
  values?: Record<string, string>;
  note?: string;
};
export type PlanIssue = { row: number; source: string; message: string };
export type TransferPlan = {
  mode: TransferMode;
  dryRun: boolean;
  sourceRows: number;
  selected: number;
  inserted: number;
  updated: number;
  unchanged: number;
  conflicts: number;
  skipped: number;
  errors: number;
  /** Столбцы результата. */
  columns: string[];
  diffs: PlanDiff[];
  errorRows: PlanIssue[];
  skippedRows: PlanIssue[];
  warnings: string[];
  /** Для move: сколько строк осталось в источнике. */
  remainder: number;
};
export type TransferOutput = {
  role: "output" | "remainder" | "split";
  file: string;
  rows: number;
  bytes: number;
  hash: string;
};
export type TransferResult = {
  plan: TransferPlan;
  outputs: TransferOutput[];
  /** Копия перезаписанного файла (резервная копия оригинала). */
  backup: { original: string; copy: string; others?: { original: string; copy: string }[] } | null;
  runId: string | null;
  seconds: number;
};

/** Сведения об открытом в сеансе файле (источнике или цели). */
export type TransferSheetInfo = {
  name: string;
  headers: string[];
  /** Первые строки для предпросмотра. */
  sample: string[][];
  /** Число строк данных (null — не подсчитано для очень большого файла). */
  count: number | null;
};
export type TransferFileInfo = {
  id: string;
  name: string;
  format: string;
  encoding?: string;
  delimiter?: string;
  bytes: number;
  sheets: TransferSheetInfo[];
  warnings: string[];
};
export type TransferSession = {
  session: string;
  files: TransferFileInfo[];
};
export type TransferRunRecord = {
  /** Есть локальный журнал незавершённой публикации, который допускает восстановление. */
  recoveryPending?: boolean;
  id: string;
  created: string;
  mode: TransferMode;
  template: string | null;
  status: "done" | "failed" | "cancelled" | "rolledBack";
  summary: {
    sourceRows: number;
    inserted: number;
    updated: number;
    skipped: number;
    errors: number;
  };
  sources: string[];
  outputs: TransferOutput[];
};

const sourceRef = z.object({
  id: z.string().uuid(),
  sheet: z.string().max(300).optional(),
  /** Индивидуальное сопоставление столбцов этого источника (иначе общее из def). */
  columns: z.array(columnMapSchema).max(200).optional(),
});
const targetRef = z.object({
  id: z.string().uuid(),
  sheet: z.string().max(300).optional(),
});
export const transferActions = {
  /** Выбор файлов в системном диалоге; role=source — можно несколько. */
  transferOpen: z.object({
    role: z.enum(["source", "target"]),
    session: z.string().uuid().optional(),
  }),
  transferReopen: z.object({
    session: z.string().uuid(),
    id: z.string().uuid(),
    encoding: z
      .enum([
        "auto",
        "utf-8",
        "windows-1251",
        "utf-16le",
        "utf-16be",
        "ibm866",
        "koi8-u",
      ])
      .default("auto"),
    delimiter: z.enum(["auto", ";", ",", "\t", "|"]).default("auto"),
  }),
  transferClose: z.object({ session: z.string().uuid() }),
  transferSuggest: z.object({
    session: z.string().uuid(),
    sourceId: z.string().uuid(),
    sheet: z.string().max(300).optional(),
    /** Подсказки к столбцам целевой таблицы (иначе — к полям каталога). */
    toTarget: z
      .object({ id: z.string().uuid(), sheet: z.string().max(300).optional() })
      .optional(),
    toCatalog: z.boolean().default(false),
  }),
  transferPlan: z.object({
    session: z.string().uuid(),
    sources: z.array(sourceRef).min(1).max(20),
    target: targetRef.optional(),
    def: transferDefSchema,
  }),
  /** Выполнение: файл результата выбирается в системном диалоге сохранения. */
  transferRun: z.object({
    session: z.string().uuid(),
    sources: z.array(sourceRef).min(1).max(20),
    target: targetRef.optional(),
    def: transferDefSchema,
    template: z.string().max(200).optional(),
    /** Для режима «replace» нужно ввести слово подтверждения. */
    confirm: z.string().max(50).optional(),
  }),
  transferRuns: z.object({
    limit: z.number().int().min(1).max(500).default(50),
  }),
  transferRunLog: z.object({ id: z.string().uuid() }),
  transferRollback: z.object({ id: z.string().uuid() }),
  transferReport: z.object({
    id: z.string().uuid(),
    kind: z.enum(["errors", "skipped", "diff"]),
  }),
  transferTemplates: z.object({}),
  transferTemplateSave: z.object({
    name: z.string().trim().min(1).max(200),
    def: transferDefSchema,
  }),
  transferTemplateDelete: z.object({ name: z.string().min(1).max(200) }),
};
/** Слово подтверждения режима «Заменить» (по языку интерфейса: ru / uk / en). */
export const REPLACE_CONFIRM_WORDS = ["ЗАМЕНИТЬ", "ЗАМІНИТИ", "REPLACE"];
export const REPLACE_CONFIRM_WORD = REPLACE_CONFIRM_WORDS[0];
