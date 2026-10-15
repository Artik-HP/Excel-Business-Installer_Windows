import { z } from "zod";

// Служебные действия: версия схемы и проверка целостности базы.
export const systemActions = {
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
};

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
