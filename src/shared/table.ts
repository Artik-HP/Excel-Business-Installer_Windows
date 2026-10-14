import { z } from "zod";
import { id } from "./primitives.js";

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
  /** Перечитать уже открытый файл с другой кодировкой/разделителем (путь хранится в движке, не в renderer). */
  excelReopen: z.object({
    token: id,
    encoding: encodingChoice.default("auto"),
    delimiter: delimiterChoice.default("auto"),
  }),
  /** Файл, перетащенный в окно: путь проверяет main (абсолютный локальный файл допустимого типа). */
  excelOpenPath: z.object({ path: z.string().min(3).max(2000) }),
};
