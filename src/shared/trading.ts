import { z } from "zod";
import { ruleSchema, type RuleNode } from "./rules.js";
import { excelVersions } from "./excel-compatibility.js";

export type TradeCell = string | number | boolean | null;
export type TradeColumn = {
  name: string;
  type: "text" | "number" | "boolean" | "mixed" | "empty";
  hidden: boolean;
};
export type TradeTable = {
  id: string;
  file: string;
  sheet: string;
  headers: string[];
  rows: TradeCell[][];
  rowNumbers: number[];
  formulaCells: string[];
  warnings: string[];
  /** Native Excel date provenance; restored only while the working value matches. */
  dateCells?: Record<string, { text: string; format: string }>;
  excludedRows?: number;
};
export type TradePreview = Omit<TradeTable, "rows"> & {
  headerRow: number;
  grouped: boolean;
  count: number;
  sample: TradeCell[][];
  columns: TradeColumn[];
};
export type TradeView = {
  session: string;
  revision: number;
  tables: TradePreview[];
  canUndo: boolean;
};
export const tradeOps = [
  "notIn",
  "missing",
  "blank",
  "whitespace",
  "numberZero",
  "textZero",
  "notZero",
  "duplicate",
  "unique",
] as const;
export type TradeRule = Omit<RuleNode, "rules">;
const column = z.string().min(1).max(300);
export const tradeMappingSchema = z.object({
  sku: column,
  store: column,
  stock: column,
  name: column.optional(),
  sales: column.optional(),
  reserve: column.optional(),
  incoming: column.optional(),
  incomingReceived: column.optional(),
  incomingDate: column.optional(),
  minimum: column.optional(),
  maximum: column.optional(),
  pack: column.optional(),
  priority: column.optional(),
  weight: column.optional(),
  category: column.optional(),
  brand: column.optional(),
  revenue: column.optional(),
  cost: column.optional(),
});
export type TradeMapping = z.infer<typeof tradeMappingSchema>;
const quantity = z
  .number()
  .finite()
  .min(0)
  .max(1_000_000_000)
  .refine(
    (v) =>
      Number.isSafeInteger(Math.round(v * 1000)) &&
      Math.abs(v * 1000 - Math.round(v * 1000)) < 0.00001,
    "Не более трёх десятичных знаков",
  );
export const allocationModes = [
  "deficit",
  "sales",
  "priority",
  "percent",
  "fixed",
  "equal",
] as const;
export const allocationRuleSchema = z.object({
  name: z.string().trim().min(1).max(200),
  priority: z.number().int().min(0).max(1000).default(0),
  sources: z.array(column).max(500).default([]),
  targets: z.array(column).max(500).default([]),
  sourceFilter: ruleSchema.optional(),
  targetFilter: ruleSchema.optional(),
  mode: z.enum(allocationModes).default("deficit"),
  minimum: quantity.default(0),
  targetStock: quantity.default(5),
  maximum: quantity.optional(),
  pack: quantity.refine((v) => v > 0).default(1),
  fixed: quantity.default(1),
  periodDays: z.number().int().min(1).max(3660).default(365),
  coverDays: z.number().int().min(1).max(3660).default(30),
  useDemand: z.boolean().default(false),
});
export const tradeRecipeSchema = z.object({
  version: z.literal(1),
  mapping: tradeMappingSchema,
  rules: z.array(allocationRuleSchema).min(1).max(30),
  blankNumbers: z.enum(["reject", "zero"]).default("reject"),
  sourceColumns: z.array(z.object({ name: column, type: z.enum(["text", "number", "boolean", "mixed", "empty"]) })).max(16384).optional(),
});
export type TradeRecipe = z.infer<typeof tradeRecipeSchema>;
export type AllocationRule = z.infer<typeof allocationRuleSchema>;
export type TradeLine = {
  sku: string;
  name: string;
  from: string;
  to: string;
  quantity: number;
  sourceBefore: number;
  sourceAfter: number;
  targetBefore: number;
  targetAfter: number;
  rule: string;
  reason: string;
};
export type TradePlan = {
  id: string;
  revision: number;
  lines: TradeLine[];
  before: number;
  after: number;
  quantity: number;
  matched: number;
  warnings: string[];
};
export type TradeAnalysis = {
  scope: "network" | "store";
  records: number;
  stores: { store: string; stock: number; sales: number | null }[];
  products: {
    sku: string;
    name: string;
    store?: string;
    stock: number;
    sales: number | null;
    abc: string | null;
    days: number | null;
    demand: number | null;
    purchase: number | null;
    reserve?: number;
    available?: number;
    incoming?: number;
    incomingReceived?: number;
    incomingOverdue?: number;
    incomingLater?: number;
    projectedAvailable?: number;
    uncovered?: number | null;
    explanation?: string;
  }[];
  warnings: string[];
  model: string;
};
export type TradeRowRef = { table: string; row: number };
export type TradeIssue = TradeRowRef & {
  kind: "duplicate" | "negative" | "invalid" | "missing";
  file: string;
  sheet: string;
  sku: string;
  store: string;
  field: string;
  value: TradeCell;
  detail: string;
};
export type TradeQuality = {
  records: number;
  issueCount: number;
  counts: Record<TradeIssue["kind"], number>;
  issues: TradeIssue[];
  truncated: boolean;
};
const session = z.string().uuid();
// A saved workspace may be an unfinished draft; executable recipes stay strict v1.
const draftNumber = z.number().finite().min(-1_000_000_000).max(1_000_000_000);
const draftRuleSchema = allocationRuleSchema.extend({
  name: z.string().max(200),
  sources: z.array(z.string().max(300)).max(500),
  targets: z.array(z.string().max(300)).max(500),
  priority: draftNumber,
  minimum: draftNumber,
  targetStock: draftNumber,
  maximum: draftNumber.optional(),
  pack: draftNumber,
  fixed: draftNumber,
  periodDays: draftNumber,
  coverDays: draftNumber,
});
export const tradeDraftSchema = z.object({
  selected: z.array(session).max(30),
  table: session,
  mapping: tradeMappingSchema.partial(),
  rules: z.array(draftRuleSchema).min(1).max(30),
  blankNumbers: z.enum(["reject", "zero"]),
  scope: z.enum(["network", "store"]),
  excelVersion: z.enum(excelVersions),
  search: z.string().max(10000).default(""),
  onlyPurchase: z.boolean().default(false),
  analysisDate: z.string().max(10).optional(),
  history: z.array(z.object({month:z.string().max(7),column:z.string().max(300)})).max(60).optional(),
});
export type TradeDraft = z.infer<typeof tradeDraftSchema>;
export type TradeSessionDocument = { name: string; savedAt: string };
export type TradeSessionOpened = { view: TradeView; draft: TradeDraft; document: TradeSessionDocument };
export type TradeSessionComparison = {
  document: TradeSessionDocument;
  settingsChanged: boolean;
  tables: {
    file: string;
    sheet: string;
    status: "added" | "removed" | "changed" | "same" | "ambiguous";
    savedRows?: number;
    currentRows?: number;
    changedRows?: number;
    headersChanged?: boolean;
    sourceChanged?: boolean;
  }[];
};
export type TradeRecoveryItem = { id: string; savedAt: string; generations: number };
export type TradeRecoveryOpened = { view: TradeView; draft: TradeDraft; id: string; savedAt: string; fallback: boolean };
export const monthHistorySchema = z.array(z.object({month:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),column})).min(1).max(60);
export type MonthHistory = z.infer<typeof monthHistorySchema>;
export type TradeDemandResult = { periods:string[]; model:string; products:{sku:string;store?:string;xyz:"X"|"Y"|"Z"|null;cv:number|null;seasonality:number[]|null;reason:string}[] };
const storeBindings = z.array(z.object({label:column,store:session})).min(1).max(500);
const transferInput = z.object({session,plan:session,stores:storeBindings});
export type TradeTransferGroup = {id:string;store:string;target:string;from:string;to:string;lines:{product:string;sku:string;name:string;qty:number;unit:string;available:number}[]};
export type TradeTransferPreview = {plan:string;hash:string;groups:TradeTransferGroup[];warnings:string[]};
export type TradeTransferBatch = TradeTransferPreview & {id:string;created:string;status:"draft"|"posted"|"cancelled"};
export const tradingActions = {
  tradeTransferPreview: transferInput,
  tradeTransferCreate: transferInput.extend({hash:z.string().regex(/^[a-f0-9]{64}$/),confirm:z.literal(true)}),
  tradeTransferList: z.object({}).strict(),
  tradeTransferPost: z.object({id:session,confirm:z.literal(true)}).strict(),
  tradeTransferCancel: z.object({id:session,confirm:z.literal(true)}).strict(),
  tradeDemand: z.object({session,tables:z.array(session).min(1).max(30),mapping:tradeMappingSchema,scope:z.enum(["network","store"]),history:monthHistorySchema,blankNumbers:z.enum(["zero","reject"])}),
  tradeRecoveryList: z.object({}).strict(),
  tradeRecoveryWrite: z.object({ session, revision:z.number().int().min(0), draft:tradeDraftSchema }).strict(),
  tradeRecoveryRestore: z.object({ id:session, replace:session.optional(), revision:z.number().int().min(0).optional() }).strict(),
  tradeRecoveryDelete: z.object({ id:session }).strict(),
  tradeRecoveryDiscard: z.object({ session }).strict(),
  tradeSessionOpen: z.object({ replace: session.optional(), revision: z.number().int().min(0).optional() }),
  tradeSessionCompare: z.object({ session, revision: z.number().int().min(0), draft: tradeDraftSchema }),
  tradeSessionSave: z.object({ session, revision: z.number().int().min(0), draft: tradeDraftSchema, saveAs: z.boolean().default(false) }),
  tradeSessionSource: z.object({ session, table: session }),
  tradeCompatibility: z.object({ session, version: z.enum(excelVersions), table: session.optional() }),
  tradeOpen: z.object({}),
  tradeClose: z.object({ session }),
  tradeConfigure: z.object({
    session,
    table: session,
    headerRow: z.number().int().min(1).max(100),
    grouped: z.boolean().default(false),
  }),
  tradeColumn: z.object({
    session,
    table: session,
    operation: z.enum([
      "add",
      "rename",
      "delete",
      "move",
      "hide",
      "copy",
      "fill",
      "calculate",
    ]),
    column: column.optional(),
    name: column.optional(),
    position: z.number().int().min(0).max(16383).optional(),
    value: z
      .union([
        z.string().max(10000),
        z.number().finite(),
        z.boolean(),
        z.null(),
      ])
      .optional(),
    expression: z.string().max(2000).optional(),
    filter: ruleSchema.optional(),
  }),
  tradePlan: z.object({
    session,
    tables: z.array(session).min(1).max(30),
    recipe: tradeRecipeSchema,
  }),
  tradeApply: z.object({ session, plan: session, confirm: z.literal(true) }),
  tradeUndo: z.object({ session }),
  tradeExport: z.object({
    session,
    version: z.enum(excelVersions).default("2007"),
    kind: z.enum(["tables", "plan", "analysis", "original", "quality", "demand"]),
    table: session.optional(),
  }),
  tradeAnalyze: z.object({
    session,
    tables: z.array(session).min(1).max(30),
    mapping: tradeMappingSchema,
    periodDays: z.number().int().min(1).max(3660),
    coverDays: z.number().int().min(1).max(3660),
    scope: z.enum(["network", "store"]).default("network"),
    blankNumbers: z.enum(["reject", "zero"]).default("reject"),
    asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }),
  tradeQuality: z.object({
    session,
    tables: z.array(session).min(1).max(30),
    mapping: tradeMappingSchema,
    blankNumbers: z.enum(["reject", "zero"]).default("reject"),
  }),
  tradeExcludeRows: z.object({
    session,
    rows: z
      .array(
        z.object({ table: session, row: z.number().int().min(1).max(100000) }),
      )
      .min(1)
      .max(100000),
    confirm: z.literal(true),
  }),
  tradeTemplates: z.object({}),
  tradeTemplateSave: z.object({
    name: z.string().trim().min(1).max(200),
    recipe: tradeRecipeSchema,
  }),
  tradeTemplateDelete: z.object({ name: z.string().min(1).max(200) }),
  tradeTemplateExport: z.object({ recipe: tradeRecipeSchema }),
  tradeTemplateImport: z.object({}),
};
