import { z } from "zod";

// Служебные действия: версия схемы и проверка целостности базы.
export const systemActions = {
  /** Main открывает только включённое в пакет руководство. Путь из окна не принимается. */
  manualOpen: z.object({}).strict(),
  backgroundStatus: z.object({}),
  backgroundSet: z.object({ enabled: z.boolean() }),
  backgroundQuit: z.object({}),
  dbInfo: z.object({}),
  integrityCheck: z.object({}),
  /** Язык и тема: личные настройки, доступные любому вошедшему пользователю (остальное — «settings»). */
  preferences: z.object({
    language: z.enum(["ru", "uk", "en"]).optional(),
    theme: z.enum(["light", "dark"]).optional(),
  }),
  /**
   * Служебное действие, только для main (окно вызвать его не может): параметры записи текстовой таблицы по настройкам
   * программы для файла с таким расширением. Нужно main, когда он сам пишет таблицу на диск (загрузка из облака), а
   * настройки CSV лежат в базе рабочего потока. Возвращает только четыре параметра записи, а не настройки целиком.
   */
  textWriteOptions: z.object({
    extension: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^\.[a-z0-9]{1,10}$/),
  }),
};

/** Параметры записи текстовой таблицы, которые рабочий поток отдаёт main (все настройки CSV, нужные писателю). */
export type TextWriteOptions = {
  delimiter?: ";" | "," | "\t" | "|";
  encoding: "utf-8" | "windows-1251";
  bom: boolean;
  decimal: "." | ",";
};
const textWriteOptionsSchema = z
  .object({
    delimiter: z.enum([";", ",", "\t", "|"]).optional(),
    encoding: z.enum(["utf-8", "windows-1251"]),
    bom: z.boolean(),
    decimal: z.enum([".", ","]),
  })
  .strict();
/**
 * Проверяет ответ рабочего потока перед записью файла: неизвестное значение не превращается молча в произвольные
 * параметры записи, а останавливает операцию понятной ошибкой (файл при этом не создаётся).
 */
export function parseTextWriteOptions(value: unknown): TextWriteOptions {
  const parsed = textWriteOptionsSchema.safeParse(value);
  if (!parsed.success)
    throw new Error(
      "Настройки записи CSV недоступны или повреждены: файл не записан. Проверьте «Настройки» и повторите",
    );
  return parsed.data;
}

export type DbInfo = {
  version: number;
  latest: number;
  kind: "real" | "demo";
  /** Имя файла копии, сделанной перед последней миграцией (если была). */
  lastMigrationBackup: string | null;
  tables: { name: string; rows: number }[];
};
export type IntegrityReport = {
  ok: boolean;
  version: number;
  issues: string[];
  checkedAt: string;
};
