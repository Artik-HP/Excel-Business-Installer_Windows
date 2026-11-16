import { z } from "zod";
import { id } from "./primitives.js";
import { checkSchema, cleanOpSchema } from "./clean.js";

// Табличный модуль: чтение любых форматов, очистка, правила, сопоставление, перенос.
export const encodingChoice = z.enum([
  "auto",
  "utf-8",
  "windows-1251",
  "utf-16le",
  "utf-16be",
  "ibm866",
  "koi8-u",
]);
export const delimiterChoice = z.enum(["auto", ";", ",", "\t", "|"]);

export const tableActions = {
  excelEditRange: z.object({
    token: id, sheet: z.string().min(1).max(300),
    row: z.number().int().min(0).max(49999), column: z.number().int().min(0).max(199),
    values: z.array(z.array(z.string().max(10000)).min(1).max(200)).min(1).max(5000)
      .refine(rows => rows.every(r => r.length === rows[0].length) && rows.length * rows[0].length <= 10000, "Прямоугольный диапазон до 10 000 ячеек"),
  }),
  excelSheet: z.object({
    token: id, sheet: z.string().min(1).max(300), operation: z.enum(["rename", "duplicate", "move"]),
    name: z.string().trim().min(1).max(31).optional(), position: z.number().int().min(0).max(99).optional(),
  }),
  excelExportBook: z.object({ token: id }),
  /** Перечитать уже открытый файл с другой кодировкой/разделителем (путь хранится в движке, не в renderer). */
  excelReopen: z.object({
    token: id,
    encoding: encodingChoice.default("auto"),
    delimiter: delimiterChoice.default("auto"),
  }),
  /** Файл, перетащенный в окно: путь проверяет main (абсолютный локальный файл допустимого типа). */
  excelOpenPath: z.object({ path: z.string().min(3).max(2000) }),
  /** Очистка открытой таблицы: apply=false — только предпросмотр, apply=true — применить к рабочей копии (с undo). */
  excelClean: z.object({
    token: id,
    sheet: z.string().min(1).max(300),
    ops: z.array(cleanOpSchema).min(1).max(30),
    apply: z.boolean().default(false),
  }),
  excelCheck: z.object({
    token: id,
    sheet: z.string().min(1).max(300),
    checks: z.array(checkSchema).min(1).max(20),
  }),
  excelUndo: z.object({ token: id, sheet: z.string().min(1).max(300) }),
  excelRedo: z.object({ token: id, sheet: z.string().min(1).max(300) }),
  excelDeleteRows: z.object({
    token: id,
    sheet: z.string().min(1).max(300),
    /** Индексы строк в таблице данных (с нуля). */
    rows: z.array(z.number().int().min(0).max(1_000_000)).min(1).max(5000),
  }),
};
