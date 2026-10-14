// Миграции схемы SQLite. Версия 1 — исходная схема (database.ts, переменная schema).
// Правила:
//  * миграции только добавляются, уже выпущенные не редактируются;
//  * каждая выполняется в своей транзакции вместе с PRAGMA user_version;
//  * перед миграцией существующей базы Database делает копию (VACUUM INTO);
//  * верификация резервной копии версии N сравнивает её схему с базой, собранной
//    цепочкой миграций до N, поэтому копии старых версий тоже можно восстановить.

export type Migration = {
  version: number;
  name: string;
  sql: string;
  /** Для перестройки таблиц: внешние ключи отключаются вне транзакции и проверяются после. */
  foreignKeysOff?: boolean;
  /** Целочисленные столбцы, которые проверяет Database.verify (деньги, количества). */
  numeric?: Record<string, string[]>;
};

/** Столбцы версии 1, значения которых обязаны быть целыми безопасными числами. */
export const baseNumericColumns: Record<string, string[]> = {
  products: ["cost", "price", "minimum", "tax"],
  store_prices: ["price"],
  balances: ["qty", "value"],
  documents: ["total", "cost", "discount"],
  lines: ["qty", "amount", "cost", "discount"],
  movements: ["qty", "value"],
};

/**
 * Проведённые документы, их позиции, движения и журнал неизменяемы на уровне БД:
 * исправления делаются только корректирующими операциями. Единственное разрешённое
 * изменение — подтверждение получения перемещения (transit → received).
 */
export const immutableHistorySql = `
CREATE TRIGGER documents_no_delete BEFORE DELETE ON documents BEGIN SELECT RAISE(ABORT,'Проведённые документы нельзя удалять'); END;
CREATE TRIGGER documents_immutable BEFORE UPDATE ON documents
WHEN NOT (OLD.status='transit' AND NEW.status='received' AND OLD.id=NEW.id AND OLD.kind=NEW.kind AND OLD.store=NEW.store AND OLD.target IS NEW.target AND OLD.created=NEW.created AND OLD.total=NEW.total AND OLD.cost=NEW.cost AND OLD.discount=NEW.discount AND OLD.note=NEW.note AND OLD.reference IS NEW.reference AND OLD.fingerprint=NEW.fingerprint)
BEGIN SELECT RAISE(ABORT,'Проведённый документ неизменяем'); END;
CREATE TRIGGER lines_no_update BEFORE UPDATE ON lines BEGIN SELECT RAISE(ABORT,'Позиции проведённых документов неизменяемы'); END;
CREATE TRIGGER lines_no_delete BEFORE DELETE ON lines BEGIN SELECT RAISE(ABORT,'Позиции проведённых документов нельзя удалять'); END;
CREATE TRIGGER movements_no_update BEFORE UPDATE ON movements BEGIN SELECT RAISE(ABORT,'Движения товара неизменяемы'); END;
CREATE TRIGGER movements_no_delete BEFORE DELETE ON movements BEGIN SELECT RAISE(ABORT,'Движения товара нельзя удалять'); END;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'Журнал изменений неизменяем'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'Журнал изменений нельзя удалять'); END;`;

/** Шаблоны переноса и журнал запусков (конструктор переноса данных). */
const transferSql = `
CREATE TABLE transfer_templates(name TEXT PRIMARY KEY, def TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
CREATE TABLE transfer_runs(id TEXT PRIMARY KEY, created TEXT NOT NULL, finished TEXT, mode TEXT NOT NULL, template TEXT, status TEXT NOT NULL CHECK(status IN ('running','done','failed','cancelled','rolledBack')), summary TEXT NOT NULL, sources TEXT NOT NULL, outputs TEXT NOT NULL, backup TEXT, log TEXT NOT NULL, error TEXT);
CREATE INDEX transfer_runs_created ON transfer_runs(created);`;

export const migrations: Migration[] = [
  { version: 2, name: "immutable-history", sql: immutableHistorySql },
  { version: 3, name: "transfer-templates-and-runs", sql: transferSql },
];

export const LATEST_VERSION = Math.max(1, ...migrations.map((m) => m.version));

export function numericColumnsAt(version: number): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const [table, columns] of Object.entries(baseNumericColumns))
    result[table] = [...columns];
  for (const m of migrations)
    if (m.version <= version)
      for (const [table, columns] of Object.entries(m.numeric ?? {}))
        result[table] = [...new Set([...(result[table] ?? []), ...columns])];
  return result;
}
