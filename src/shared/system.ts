import { z } from "zod";

// Служебные действия: версия схемы и проверка целостности базы.
export const systemActions = {
  dbInfo: z.object({}),
  integrityCheck: z.object({}),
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
