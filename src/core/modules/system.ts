import { Database } from "../database.js";
import { LATEST_VERSION } from "../migrations.js";
import path from "node:path";
import type { DbInfo, IntegrityReport } from "../../shared/system.js";
import type { Handlers } from "./types.js";

export const systemHandlers: Handlers = {
  dbInfo: (svc): DbInfo => {
    const tables = svc.db
      .all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .map((t) => ({
        name: t.name,
        // Имя таблицы берётся из sqlite_master, а не из ввода пользователя.
        rows: svc.db.one<{ n: number }>(`SELECT COUNT(*) n FROM "${t.name}"`)!
          .n,
      }));
    const last = svc.db.one<{ details: string }>(
      "SELECT details FROM audit WHERE action='db.migrate' ORDER BY id DESC LIMIT 1",
    );
    let backup: string | null = null;
    if (last) {
      try {
        backup =
          (JSON.parse(last.details) as { backup?: string | null }).backup ??
          null;
      } catch {
        backup = null;
      }
    }
    return {
      version: svc.db.one<{ user_version: number }>("PRAGMA user_version")!
        .user_version,
      latest: LATEST_VERSION,
      kind: svc.demo ? "demo" : "real",
      lastMigrationBackup: backup ? path.basename(backup) : null,
      tables,
    };
  },
  preferences: (svc, input) => {
    for (const [key, value] of Object.entries(input))
      if (value !== undefined)
        svc.db.run(
          "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          key,
          value,
        );
    return null;
  },
  // Проверка работает на отдельном read-only соединении: рабочие данные не изменяются.
  integrityCheck: (svc): IntegrityReport => {
    const { version, issues } = Database.diagnose(svc.db.file, true);
    return {
      ok: issues.length === 0,
      version,
      issues,
      checkedAt: new Date().toISOString(),
    };
  },
};
