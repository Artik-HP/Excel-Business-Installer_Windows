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

/**
 * Версия 4: расширенные карточки товара / точки / поставщика, дополнительные поставщики товара,
 * резервы, история цен. Старые столбцы не меняются; новые получают значения по умолчанию,
 * поэтому существующие данные и прежний код продолжают работать.
 * Резервы изменяемы (статус), но не меняют остаток: доступно = остаток − активные резервы.
 * История цен, как и журнал изменений, неизменяема на уровне БД.
 */
const catalogSql = `
ALTER TABLE products ADD COLUMN wholesale INTEGER NOT NULL DEFAULT 0 CHECK(wholesale>=0);
ALTER TABLE products ADD COLUMN manufacturer TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN maximum INTEGER NOT NULL DEFAULT 0 CHECK(maximum>=0);
ALTER TABLE products ADD COLUMN safety INTEGER NOT NULL DEFAULT 0 CHECK(safety>=0);
ALTER TABLE products ADD COLUMN pack INTEGER NOT NULL DEFAULT 0 CHECK(pack>=0);
ALTER TABLE products ADD COLUMN shelfDays INTEGER NOT NULL DEFAULT 0 CHECK(shelfDays>=0);
ALTER TABLE products ADD COLUMN location TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN image TEXT NOT NULL DEFAULT '';
ALTER TABLE stores ADD COLUMN kind TEXT NOT NULL DEFAULT 'store' CHECK(kind IN ('store','warehouse'));
ALTER TABLE suppliers ADD COLUMN phone TEXT NOT NULL DEFAULT '';
ALTER TABLE suppliers ADD COLUMN email TEXT NOT NULL DEFAULT '';
ALTER TABLE suppliers ADD COLUMN address TEXT NOT NULL DEFAULT '';
ALTER TABLE suppliers ADD COLUMN currency TEXT NOT NULL DEFAULT '' CHECK(currency IN ('','UAH','RUB','EUR','USD'));
ALTER TABLE suppliers ADD COLUMN paymentTerms TEXT NOT NULL DEFAULT '';
ALTER TABLE suppliers ADD COLUMN leadDays INTEGER NOT NULL DEFAULT 0 CHECK(leadDays>=0);
ALTER TABLE suppliers ADD COLUMN minOrder INTEGER NOT NULL DEFAULT 0 CHECK(minOrder>=0);
ALTER TABLE suppliers ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE suppliers ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1));
CREATE TABLE product_suppliers(product TEXT NOT NULL REFERENCES products(id), supplier TEXT NOT NULL REFERENCES suppliers(id), code TEXT NOT NULL DEFAULT '', price INTEGER NOT NULL DEFAULT 0 CHECK(price>=0), moq INTEGER NOT NULL DEFAULT 0 CHECK(moq>=0), pack INTEGER NOT NULL DEFAULT 0 CHECK(pack>=0), leadDays INTEGER NOT NULL DEFAULT 0 CHECK(leadDays>=0), note TEXT NOT NULL DEFAULT '', updated TEXT NOT NULL, PRIMARY KEY(product,supplier));
CREATE INDEX product_suppliers_supplier ON product_suppliers(supplier);
CREATE TABLE reservations(id TEXT PRIMARY KEY, store TEXT NOT NULL REFERENCES stores(id), product TEXT NOT NULL REFERENCES products(id), qty INTEGER NOT NULL CHECK(qty>0), status TEXT NOT NULL CHECK(status IN ('active','released','fulfilled')), customer TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', until TEXT, created TEXT NOT NULL, closed TEXT, document TEXT REFERENCES documents(id), fingerprint TEXT NOT NULL);
CREATE INDEX reservations_active ON reservations(store,product) WHERE status='active';
CREATE INDEX documents_transit ON documents(status) WHERE status='transit';
CREATE TABLE price_history(id INTEGER PRIMARY KEY, product TEXT NOT NULL REFERENCES products(id), kind TEXT NOT NULL CHECK(kind IN ('price','cost','wholesale','supplier')), ref TEXT, oldValue INTEGER NOT NULL, newValue INTEGER NOT NULL, created TEXT NOT NULL, source TEXT NOT NULL DEFAULT '');
CREATE INDEX price_history_product ON price_history(product,id);
CREATE TRIGGER price_history_no_update BEFORE UPDATE ON price_history BEGIN SELECT RAISE(ABORT,'История цен неизменяема'); END;
CREATE TRIGGER price_history_no_delete BEFORE DELETE ON price_history BEGIN SELECT RAISE(ABORT,'История цен нельзя удалять'); END;`;

export const migrations: Migration[] = [
  { version: 2, name: "immutable-history", sql: immutableHistorySql },
  { version: 3, name: "transfer-templates-and-runs", sql: transferSql },
  {
    version: 4,
    name: "catalog-extension-reservations-price-history",
    sql: catalogSql,
    numeric: {
      products: ["wholesale", "maximum", "safety", "pack", "shelfDays"],
      suppliers: ["leadDays", "minOrder"],
      product_suppliers: ["price", "moq", "pack", "leadDays"],
      reservations: ["qty"],
      price_history: ["oldValue", "newValue"],
    },
  },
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
