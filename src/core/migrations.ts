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

/**
 * Версия 5: закупки. Заказы поставщикам с жизненным циклом, позиции с принятым количеством,
 * приёмки (каждая — проведённый документ поступления) и сквозная нумерация документов.
 * Защита на уровне БД: после утверждения заказа позиции нельзя менять и удалять, принятое
 * количество только растёт, приёмки неизменяемы, номер и (после утверждения) поставщик/точка
 * не меняются.
 */
const purchasingSql = `
CREATE TABLE numbering(series TEXT NOT NULL, year INTEGER NOT NULL, value INTEGER NOT NULL CHECK(value>=0), PRIMARY KEY(series,year));
CREATE TABLE purchase_orders(id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, supplier TEXT NOT NULL REFERENCES suppliers(id), store TEXT NOT NULL REFERENCES stores(id), status TEXT NOT NULL CHECK(status IN ('draft','approved','sent','partial','received','closed','cancelled')), note TEXT NOT NULL DEFAULT '', expected TEXT, created TEXT NOT NULL, updated TEXT NOT NULL, approved TEXT, sent TEXT, closed TEXT);
CREATE INDEX purchase_orders_status ON purchase_orders(status);
CREATE INDEX purchase_orders_supplier ON purchase_orders(supplier);
CREATE TABLE purchase_lines(id TEXT PRIMARY KEY, purchase TEXT NOT NULL REFERENCES purchase_orders(id), product TEXT NOT NULL REFERENCES products(id), qty INTEGER NOT NULL CHECK(qty>0), price INTEGER NOT NULL CHECK(price>=0), received INTEGER NOT NULL DEFAULT 0 CHECK(received>=0), CHECK(received<=qty), UNIQUE(purchase,product));
CREATE INDEX purchase_lines_product ON purchase_lines(product);
CREATE TABLE purchase_receipts(id TEXT PRIMARY KEY REFERENCES documents(id), purchase TEXT NOT NULL REFERENCES purchase_orders(id), invoice TEXT NOT NULL DEFAULT '', created TEXT NOT NULL);
CREATE INDEX purchase_receipts_purchase ON purchase_receipts(purchase);
CREATE TRIGGER purchase_receipts_no_update BEFORE UPDATE ON purchase_receipts BEGIN SELECT RAISE(ABORT,'Приёмки по заказу неизменяемы'); END;
CREATE TRIGGER purchase_receipts_no_delete BEFORE DELETE ON purchase_receipts BEGIN SELECT RAISE(ABORT,'Приёмки по заказу нельзя удалять'); END;
CREATE TRIGGER purchase_lines_frozen BEFORE UPDATE OF purchase,product,qty,price ON purchase_lines WHEN (SELECT status FROM purchase_orders WHERE id=OLD.purchase)<>'draft' BEGIN SELECT RAISE(ABORT,'Позиции утверждённого заказа неизменяемы'); END;
CREATE TRIGGER purchase_lines_no_delete BEFORE DELETE ON purchase_lines WHEN (SELECT status FROM purchase_orders WHERE id=OLD.purchase)<>'draft' BEGIN SELECT RAISE(ABORT,'Позиции утверждённого заказа нельзя удалять'); END;
CREATE TRIGGER purchase_lines_received_grows BEFORE UPDATE OF received ON purchase_lines WHEN NEW.received<OLD.received BEGIN SELECT RAISE(ABORT,'Принятое количество не может уменьшаться'); END;
CREATE TRIGGER purchase_orders_identity BEFORE UPDATE ON purchase_orders WHEN NEW.number<>OLD.number OR (OLD.status<>'draft' AND (NEW.supplier<>OLD.supplier OR NEW.store<>OLD.store)) BEGIN SELECT RAISE(ABORT,'Номер, поставщик и точка утверждённого заказа неизменяемы'); END;
CREATE TRIGGER purchase_orders_no_delete BEFORE DELETE ON purchase_orders WHEN OLD.status<>'draft' BEGIN SELECT RAISE(ABORT,'Утверждённые заказы нельзя удалять'); END;`;

/**
 * Версия 6: прайс-листы поставщиков. Курсы валют (единиц базовой валюты за единицу иностранной,
 * ×1 000 000), правила наценки, псевдонимы товаров у поставщика (код или название → товар),
 * профили сопоставления столбцов и журнал применённых импортов с изменениями для отката.
 * Запись журнала неизменяема, кроме отметки об откате.
 */
const pricelistSql = `
CREATE TABLE exchange_rates(currency TEXT NOT NULL CHECK(currency IN ('UAH','RUB','EUR','USD')), day TEXT NOT NULL, rate INTEGER NOT NULL CHECK(rate>0), note TEXT NOT NULL DEFAULT '', PRIMARY KEY(currency,day));
CREATE TABLE markup_rules(id TEXT PRIMARY KEY, scope TEXT NOT NULL CHECK(scope IN ('all','supplier','category','product')), target TEXT NOT NULL DEFAULT '', percent INTEGER NOT NULL CHECK(percent>=-9000 AND percent<=1000000), rounding TEXT NOT NULL CHECK(rounding IN ('none','0.10','1','5','10','end99','end90')), note TEXT NOT NULL DEFAULT '', created TEXT NOT NULL, UNIQUE(scope,target));
CREATE TABLE product_aliases(supplier TEXT NOT NULL REFERENCES suppliers(id), alias TEXT NOT NULL, product TEXT NOT NULL REFERENCES products(id), created TEXT NOT NULL, PRIMARY KEY(supplier,alias));
CREATE INDEX product_aliases_product ON product_aliases(product);
CREATE TABLE pricelist_profiles(supplier TEXT PRIMARY KEY REFERENCES suppliers(id), mapping TEXT NOT NULL, options TEXT NOT NULL, updated TEXT NOT NULL);
CREATE TABLE pricelist_runs(id TEXT PRIMARY KEY, supplier TEXT NOT NULL REFERENCES suppliers(id), created TEXT NOT NULL, file TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('applied','rolledBack')), currency TEXT NOT NULL, rate INTEGER NOT NULL, summary TEXT NOT NULL, changes TEXT NOT NULL, options TEXT NOT NULL, rolledBack TEXT);
CREATE INDEX pricelist_runs_created ON pricelist_runs(created);
CREATE TRIGGER pricelist_runs_frozen BEFORE UPDATE ON pricelist_runs WHEN NEW.id<>OLD.id OR NEW.supplier<>OLD.supplier OR NEW.created<>OLD.created OR NEW.file<>OLD.file OR NEW.currency<>OLD.currency OR NEW.rate<>OLD.rate OR NEW.summary<>OLD.summary OR NEW.changes<>OLD.changes OR NEW.options<>OLD.options BEGIN SELECT RAISE(ABORT,'Журнал импорта прайс-листов неизменяем'); END;
CREATE TRIGGER pricelist_runs_no_delete BEFORE DELETE ON pricelist_runs BEGIN SELECT RAISE(ABORT,'Журнал импорта прайс-листов нельзя удалять'); END;`;

/** Версия 7: сохранённые представления конструктора отчётов. */
const reportsSql = `
CREATE TABLE report_views(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, definition TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);`;

/**
 * Версия 8: печатные документы. Профиль компании (одна строка) и журнал нумерованных документов:
 * запись хранит снимок содержимого, поэтому позднее изменение товаров и реквизитов не меняет
 * выданный документ. Журнал неизменяем: документ можно только отменить.
 */
const documentsSql = `
CREATE TABLE company_profile(id INTEGER PRIMARY KEY CHECK(id=1), name TEXT NOT NULL DEFAULT '', legalName TEXT NOT NULL DEFAULT '', taxId TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', site TEXT NOT NULL DEFAULT '', bank TEXT NOT NULL DEFAULT '', account TEXT NOT NULL DEFAULT '', footer TEXT NOT NULL DEFAULT '', logo TEXT NOT NULL DEFAULT '', updated TEXT NOT NULL DEFAULT '');
INSERT INTO company_profile(id) VALUES(1);
CREATE TABLE doc_journal(id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('receipt','sale','return','writeoff','supplierReturn','adjustment','transfer','offer','invoice')), number TEXT NOT NULL UNIQUE, source TEXT, title TEXT NOT NULL, created TEXT NOT NULL, lang TEXT NOT NULL CHECK(lang IN ('ru','uk','en')), status TEXT NOT NULL DEFAULT 'issued' CHECK(status IN ('issued','cancelled')), model TEXT NOT NULL);
CREATE UNIQUE INDEX doc_journal_source ON doc_journal(kind,source) WHERE source IS NOT NULL;
CREATE INDEX doc_journal_created ON doc_journal(created);
CREATE TRIGGER doc_journal_frozen BEFORE UPDATE ON doc_journal WHEN NOT(OLD.status='issued' AND NEW.status='cancelled' AND NEW.id=OLD.id AND NEW.kind=OLD.kind AND NEW.number=OLD.number AND NEW.source IS OLD.source AND NEW.title=OLD.title AND NEW.created=OLD.created AND NEW.lang=OLD.lang AND NEW.model=OLD.model) BEGIN SELECT RAISE(ABORT,'Сформированный документ изменять нельзя: его можно только отменить'); END;
CREATE TRIGGER doc_journal_no_delete BEFORE DELETE ON doc_journal BEGIN SELECT RAISE(ABORT,'Документы журнала не удаляются: отмените документ'); END;`;

/**
 * Версия 9: автоматизация. Сценарии, выбранные папки (путь задаёт только системный диалог), запуски с
 * журналом шагов, отметки обработанных файлов и уведомления. Запуск хранит копию сценария, поэтому
 * правка или удаление сценария не меняет уже начатый запуск.
 */
const workflowSql = `
CREATE TABLE workflow_folders(id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, label TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE workflows(id TEXT PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)), def TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, last_fired TEXT, baseline TEXT);
CREATE TABLE workflow_runs(id TEXT PRIMARY KEY, workflow TEXT NOT NULL, name TEXT NOT NULL, trigger_kind TEXT NOT NULL CHECK(trigger_kind IN ('manual','interval','daily','folder')), created TEXT NOT NULL, run_after TEXT, started TEXT, finished TEXT, status TEXT NOT NULL CHECK(status IN ('queued','running','awaiting','done','failed','cancelled','skipped')), step INTEGER NOT NULL DEFAULT 0 CHECK(step>=0), attempt INTEGER NOT NULL DEFAULT 0 CHECK(attempt>=0), def TEXT NOT NULL, context TEXT NOT NULL DEFAULT '{}', approved TEXT NOT NULL DEFAULT '[]', log TEXT NOT NULL DEFAULT '[]', error TEXT NOT NULL DEFAULT '', approval TEXT);
CREATE INDEX workflow_runs_status ON workflow_runs(status,created);
CREATE INDEX workflow_runs_workflow ON workflow_runs(workflow,created);
CREATE TABLE workflow_files(workflow TEXT NOT NULL, key TEXT NOT NULL, seen TEXT NOT NULL, PRIMARY KEY(workflow,key));
CREATE TABLE notifications(id TEXT PRIMARY KEY, created TEXT NOT NULL, level TEXT NOT NULL CHECK(level IN ('info','warn','error')), title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', run TEXT, is_read INTEGER NOT NULL DEFAULT 0 CHECK(is_read IN (0,1)));
CREATE INDEX notifications_unread ON notifications(is_read,created);`;

/** Умные перемещения (5.0): сохранённые сценарии и журнал запусков с возможностью отмены. */
const smartMoveSql = `
CREATE TABLE smart_move_templates(name TEXT PRIMARY KEY, spec TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
CREATE TABLE smart_move_runs(id TEXT PRIMARY KEY, created TEXT NOT NULL, origin TEXT NOT NULL CHECK(origin IN ('manual','text','ai','scenario')), name TEXT NOT NULL DEFAULT '', hash TEXT NOT NULL, spec TEXT NOT NULL, summary TEXT NOT NULL, documents TEXT NOT NULL, receive INTEGER NOT NULL CHECK(receive IN (0,1)), status TEXT NOT NULL CHECK(status IN ('posted','reverted')), reverted TEXT, revert_documents TEXT NOT NULL DEFAULT '[]');
CREATE INDEX smart_move_runs_created ON smart_move_runs(created);
CREATE TABLE smart_move_schemas(name TEXT PRIMARY KEY, signature TEXT NOT NULL, mapping TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
CREATE INDEX smart_move_schemas_signature ON smart_move_schemas(signature);
-- Приёмка перемещения ищет движения партий документа; без индекса это полный просмотр журнала партий.
CREATE INDEX lot_movement_document ON lot_movements(document);`;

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
  {
    version: 5,
    name: "purchasing",
    sql: purchasingSql,
    numeric: {
      numbering: ["value"],
      purchase_lines: ["qty", "price", "received"],
    },
  },
  {
    version: 6,
    name: "pricelists",
    sql: pricelistSql,
    numeric: {
      exchange_rates: ["rate"],
      markup_rules: ["percent"],
      pricelist_runs: ["rate"],
    },
  },
  { version: 7, name: "report-views", sql: reportsSql },
  { version: 8, name: "documents", sql: documentsSql },
  {
    version: 9,
    name: "workflow",
    sql: workflowSql,
    numeric: { workflow_runs: ["step", "attempt"] },
  },
  {
    version: 10,
    name: "lots-serials-expiry",
    sql: lotSql,
    numeric: { lot_balances: ["qty"], lot_movements: ["qty"] },
  },
  {version:11,name:"trade-transfer-drafts",sql:`CREATE TABLE trade_transfer_drafts(id TEXT PRIMARY KEY,owner TEXT NOT NULL,hash TEXT NOT NULL,created TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('draft','posted','cancelled')),payload TEXT NOT NULL); CREATE INDEX trade_transfer_owner ON trade_transfer_drafts(owner,created);`},
  {version:12,name:"smart-move",sql:smartMoveSql},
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
import { lotSql } from "./lots.js";
