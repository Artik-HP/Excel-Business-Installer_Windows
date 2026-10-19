import { z } from "zod";

// Схема и типы правил отбора строк (чистые данные, общие для ядра и интерфейса).
export const condOps = [
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "between",
  "empty",
  "notEmpty",
  "contains",
  "notContains",
  "startsWith",
  "endsWith",
  "regex",
  "in",
  "dateBetween",
  "dateBefore",
  "dateAfter",
  "inOther",
  "notInOther",
  "changed",
  "notIn", "missing", "blank", "whitespace", "numberZero", "textZero", "notZero", "duplicate", "unique",
] as const;
export type CondOp = (typeof condOps)[number];

export type CondNode = {
  type: "cond";
  field: string;
  op: CondOp;
  /** Константа, как её ввёл пользователь («5», «10,5», «2026-01-01», слова через «|»). */
  value?: string;
  value2?: string;
  /** Сравнить со значением другого столбца той же строки вместо константы (например, остаток < минимум). */
  valueField?: string;
  matchCase?: boolean;
  not?: boolean;
  /** inOther/notInOther/changed: имя второй таблицы из контекста и её столбец. */
  other?: string;
  otherField?: string;
  /** changed: столбец-ключ в этой таблице и во второй. */
  keyField?: string;
  otherKey?: string;
};
export type GroupNode = {
  type: "group";
  op: "and" | "or";
  not?: boolean;
  rules: RuleNode[];
};
export type RuleNode = CondNode | GroupNode;

const MAX_DEPTH = 6;
const short = z.string().max(500);
const condSchema: z.ZodType<CondNode> = z.object({
  type: z.literal("cond"),
  field: short.min(1),
  op: z.enum(condOps),
  value: z.string().max(2000).optional(),
  value2: z.string().max(500).optional(),
  valueField: short.optional(),
  matchCase: z.boolean().optional(),
  not: z.boolean().optional(),
  other: short.optional(),
  otherField: short.optional(),
  keyField: short.optional(),
  otherKey: short.optional(),
});
const rawRuleSchema: z.ZodType<RuleNode> = z.lazy(() =>
  z.union([
    condSchema,
    z.object({
      type: z.literal("group"),
      op: z.enum(["and", "or"]),
      not: z.boolean().optional(),
      rules: z.array(rawRuleSchema).max(50),
    }),
  ]),
);
// Check complexity before recursive schema parsing, including imported templates.
export const ruleSchema: z.ZodType<RuleNode> = z.preprocess((value, ctx) => {
  const pending: {value:unknown;depth:number}[] = [{value,depth:1}];
  let count = 0;
  while (pending.length) {
    const current = pending.pop()!;
    if (++count > 100 || current.depth > MAX_DEPTH) {
      ctx.addIssue({code:"custom",message:"Лимит правила: 100 узлов, 6 уровней"});
      return z.NEVER;
    }
    if (current.value && typeof current.value === "object" && "rules" in current.value && Array.isArray(current.value.rules)) {
      if (current.value.rules.length > 50) { ctx.addIssue({code:"custom",message:"Лимит группы: 50 условий"}); return z.NEVER; }
      for (const child of current.value.rules) pending.push({value:child,depth:current.depth+1});
    }
  }
  return value;
},rawRuleSchema);
export function countRuleNodes(rule: RuleNode, depth = 1): number {
  if (depth > MAX_DEPTH) throw new Error("Правило слишком глубоко вложено");
  if (rule.type === "cond") return 1;
  return 1 + rule.rules.reduce((n, r) => n + countRuleNodes(r, depth + 1), 0);
}
