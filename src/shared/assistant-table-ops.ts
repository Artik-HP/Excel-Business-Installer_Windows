import { z } from "zod";
import { cleanOpSchema } from "./clean.js";
import { ruleSchema } from "./rules.js";
import { WORKING_TABLE_COLUMNS } from "./table-limits.js";

const name = z
  .string()
  .min(1)
  .max(300)
  .refine(
    (value) => value.trim().length > 0,
    "Имя столбца не может состоять только из пробелов",
  );
const cell = z.string().max(10_000);

export const assistantTableOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("appendSheet"), sourceSheet: name }).strict(),
  z
    .object({
      op: z.literal("appendRows"),
      rows: z.array(z.array(cell).max(WORKING_TABLE_COLUMNS)).min(1).max(1000),
    })
    .strict(),
  z
    .object({
      op: z.literal("updateRows"),
      rule: ruleSchema,
      values: z
        .record(name, cell)
        .refine(
          (values) =>
            Object.keys(values).length > 0 &&
            Object.keys(values).length <= WORKING_TABLE_COLUMNS,
          "Укажите от 1 до 200 столбцов для обновления",
        ),
    })
    .strict(),
  z
    .object({
      op: z.literal("lookup"),
      sourceSheet: name,
      key: name,
      sourceKey: name,
      columns: z
        .array(z.object({ from: name, to: name }).strict())
        .min(1)
        .max(50),
      unmatched: z.enum(["keep", "blank", "fail"]).default("keep"),
    })
    .strict(),
  z
    .object({
      op: z.literal("aggregate"),
      groupBy: z.array(name).max(50).default([]),
      metrics: z
        .array(
          z
            .object({
              column: name.optional(),
              name,
              fn: z.enum(["count", "sum", "mean", "min", "max"]),
            })
            .strict(),
        )
        .min(1)
        .max(50),
    })
    .strict(),
  ...cleanOpSchema.options.map((o) => o.strict()),
]);

export type AssistantTableOp = z.output<typeof assistantTableOpSchema>;
export type AssistantTableOpInput = z.input<typeof assistantTableOpSchema>;
