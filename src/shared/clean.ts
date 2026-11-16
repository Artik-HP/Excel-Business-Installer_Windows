import { z } from "zod";
import { ruleSchema } from "./rules.js";

// Операции очистки и преобразования таблицы. Каждая — данные (JSON): их можно сохранить как
// шаблон, показать в предпросмотре и применить к другому файлу с теми же столбцами.
const name = z.string().min(1).max(300);
const columns = z.array(z.string().max(300)).max(200).optional();
const required = z.array(z.string().max(300)).min(1).max(200);
const onError = z.enum(["keep", "blank"]).default("keep");

export const cleanOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("trim"), columns }),
  z.object({
    op: z.literal("case"),
    columns,
    mode: z.enum(["upper", "lower", "title", "sentence"]),
  }),
  z.object({
    op: z.literal("stripChars"),
    columns,
    keep: z.enum(["alnum", "letters", "digits", "custom"]),
    custom: z.string().max(200).optional(),
    replacement: z.string().max(5).default(""),
  }),
  z.object({ op: z.literal("removeEmptyRows") }),
  z.object({
    op: z.literal("removeEmptyColumns"),
    unnamedOnly: z.boolean().default(false),
  }),
  z.object({
    op: z.literal("dedupe"),
    columns,
    keep: z.enum(["first", "last"]).default("first"),
    normalize: z.boolean().default(true),
  }),
  z.object({
    op: z.literal("toNumber"),
    columns: required,
    decimals: z.number().int().min(0).max(8).optional(),
    stripSymbols: z.boolean().default(true),
    onError,
  }),
  z.object({
    op: z.literal("toDate"),
    columns: required,
    format: z.string().min(1).max(40).default("YYYY-MM-DD"),
    excelSerial: z.boolean().default(false),
    onError,
  }),
  z.object({ op: z.literal("toText"), columns }),
  z.object({
    op: z.literal("padLeft"),
    columns: required,
    width: z.number().int().min(1).max(64),
    char: z.string().length(1).default("0"),
  }),
  z.object({
    op: z.literal("split"),
    column: name,
    mode: z.enum(["delimiter", "regex", "width"]),
    delimiter: z.string().max(20).optional(),
    pattern: z.string().max(200).optional(),
    widths: z.array(z.number().int().min(1).max(200)).max(20).optional(),
    names: z.array(name).min(1).max(20),
    keepOriginal: z.boolean().default(false),
  }),
  z.object({
    op: z.literal("merge"),
    columns: z.array(z.string().max(300)).min(2).max(20),
    separator: z.string().max(20).default(" "),
    name,
    keepOriginal: z.boolean().default(false),
    skipEmpty: z.boolean().default(true),
  }),
  z.object({
    op: z.literal("compute"),
    name,
    expression: z.string().min(1).max(2000),
    replace: z.boolean().default(false),
    onError: z.enum(["blank", "fail"]).default("blank"),
  }),
  z.object({
    op: z.literal("fill"),
    columns: required,
    mode: z.enum(["value", "down", "mean", "median", "mode"]),
    value: z.string().max(1000).optional(),
  }),
  z.object({ op: z.literal("renameColumn"), from: name, to: name }),
  z.object({ op: z.literal("deleteColumns"), columns: required }),
  z.object({
    op: z.literal("moveColumn"),
    column: name,
    to: z.number().int().min(0).max(199),
  }),
  z.object({
    op: z.literal("replace"),
    columns,
    find: z.string().min(1).max(500),
    replaceWith: z.string().max(500).default(""),
    regex: z.boolean().default(false),
    matchCase: z.boolean().default(false),
  }),
  z.object({
    op: z.literal("filter"),
    rule: ruleSchema,
    mode: z.enum(["keep", "remove"]).default("keep"),
  }),
  z.object({
    op: z.literal("sort"),
    column: name,
    direction: z.enum(["asc", "desc"]).default("asc"),
    kind: z.enum(["auto", "number", "date", "text"]).default("auto"),
  }),
]);
export type CleanOp = z.output<typeof cleanOpSchema>;
export type CleanOpInput = z.input<typeof cleanOpSchema>;
export type CleanOpName = CleanOp["op"];
export const cleanOpNames = cleanOpSchema.options.map(
  (o) => o.shape.op.value,
) as CleanOpName[];

export type CleanExample = {
  row: number;
  column: string;
  before: string;
  after: string;
};
export type CleanReport = {
  op: CleanOpName;
  /** Короткое описание для журнала. */
  label: string;
  changed: number;
  removed: number;
  added: number;
  errors: number;
  examples: CleanExample[];
  warnings: string[];
};

// ---------- проверки качества данных (только чтение) ----------
export const checkSchema = z.discriminatedUnion("check", [
  z.object({ check: z.literal("unique"), columns: required }),
  z.object({ check: z.literal("required"), columns: required }),
  z.object({
    check: z.literal("identifier"),
    column: name,
    kind: z.enum(["ean13", "ean8", "upca", "gtin14", "barcode", "sku"]),
  }),
  z.object({ check: z.literal("anomalies"), columns }),
]);
export type CheckSpec = z.output<typeof checkSchema>;
export type Issue = {
  /** Номер строки исходного файла. */
  row: number;
  column: string;
  value: string;
  code: string;
  message: string;
};
export type CheckResult = {
  check: string;
  title: string;
  /** Всего найдено проблем (в списке — не более 200). */
  total: number;
  issues: Issue[];
};
