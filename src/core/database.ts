import { DatabaseSync, backup, type StatementSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { migrations, LATEST_VERSION, numericColumnsAt } from "./migrations.js";
import { removeStaleSiblingTemps } from "./table/stale-temps.js";
import { sortKey } from "./text-order.js";
import { searchFold } from "./search-fold.js";
import { replaceFile } from "./atomic-file.js";

// Исходная схема (версия 1). Развитие схемы — только через migrations.ts.
export const schema = `
CREATE TABLE stores(id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL, contact TEXT NOT NULL, active INTEGER NOT NULL CHECK(active IN (0,1)));
CREATE TABLE suppliers(id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL);
CREATE TABLE categories(name TEXT PRIMARY KEY);
CREATE TABLE products(id TEXT PRIMARY KEY, sku TEXT NOT NULL UNIQUE, barcode TEXT, name TEXT NOT NULL, category TEXT REFERENCES categories(name), brand TEXT NOT NULL, description TEXT NOT NULL, unit TEXT NOT NULL CHECK(unit IN ('pcs','kg','l')), cost INTEGER NOT NULL CHECK(cost>=0), price INTEGER NOT NULL CHECK(price>=0), minimum INTEGER NOT NULL CHECK(minimum>=0), supplier TEXT REFERENCES suppliers(id), active INTEGER NOT NULL CHECK(active IN(0,1)), tax INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
CREATE UNIQUE INDEX product_barcode ON products(barcode) WHERE barcode IS NOT NULL;
CREATE INDEX product_name ON products(name);
CREATE INDEX product_category ON products(category);
CREATE TABLE balances(store TEXT NOT NULL REFERENCES stores(id), product TEXT NOT NULL REFERENCES products(id), qty INTEGER NOT NULL CHECK(qty>=0), value INTEGER NOT NULL CHECK(value>=0), PRIMARY KEY(store,product));
CREATE TABLE store_prices(store TEXT REFERENCES stores(id), product TEXT REFERENCES products(id), price INTEGER NOT NULL CHECK(price>=0), PRIMARY KEY(store,product));
CREATE TABLE documents(id TEXT PRIMARY KEY, kind TEXT NOT NULL, store TEXT NOT NULL REFERENCES stores(id), target TEXT REFERENCES stores(id), status TEXT NOT NULL, created TEXT NOT NULL, total INTEGER NOT NULL, cost INTEGER NOT NULL, discount INTEGER NOT NULL, note TEXT NOT NULL, reference TEXT REFERENCES documents(id), fingerprint TEXT NOT NULL);
CREATE INDEX documents_period ON documents(created,store,kind);
CREATE TABLE lines(id TEXT PRIMARY KEY, document TEXT NOT NULL REFERENCES documents(id), product TEXT NOT NULL REFERENCES products(id), qty INTEGER NOT NULL CHECK(qty>0), amount INTEGER NOT NULL CHECK(amount>=0), cost INTEGER NOT NULL CHECK(cost>=0), discount INTEGER NOT NULL CHECK(discount>=0), source TEXT REFERENCES lines(id));
CREATE INDEX lines_doc ON lines(document);
CREATE INDEX lines_product ON lines(product);
CREATE INDEX lines_source ON lines(source);
CREATE TABLE movements(id INTEGER PRIMARY KEY, document TEXT NOT NULL REFERENCES documents(id), store TEXT NOT NULL REFERENCES stores(id), product TEXT NOT NULL REFERENCES products(id), qty INTEGER NOT NULL, value INTEGER NOT NULL);
CREATE INDEX movements_stock ON movements(store,product);
CREATE TABLE imports(id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL UNIQUE, created TEXT NOT NULL, count INTEGER NOT NULL);
CREATE TABLE templates(name TEXT PRIMARY KEY, mapping TEXT NOT NULL);
CREATE TABLE audit(id INTEGER PRIMARY KEY, created TEXT NOT NULL, action TEXT NOT NULL, entity TEXT NOT NULL, details TEXT NOT NULL);
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
PRAGMA user_version=1;`;

/** Сколько подготовленных запросов держит одно соединение (в программе их заметно меньше). */
const STATEMENT_CACHE = 256;

export type DatabaseOptions = {
  /** Собрать схему только до этой версии (для сравнения резервных копий). */
  targetVersion?: number;
  /** Делать копию перед миграцией существующей базы (по умолчанию да). */
  migrationBackup?: boolean;
};
export type Diagnosis = { version: number; issues: string[] };
type Wording = { copy: string; copyGen: string; inCopy: string };
const backupWording: Wording = {
  copy: "Резервная копия",
  copyGen: "резервной копии",
  inCopy: "В копии",
};
const liveWording: Wording = {
  copy: "База данных",
  copyGen: "базы данных",
  inCopy: "В базе",
};

function backupPathKey(file: string) {
  return process.platform === "win32"
    ? file.replace(/[. ]+$/, "").toLowerCase()
    : file;
}

function canonicalParent(file: string) {
  const absolute = path.resolve(file);
  return path.join(fs.realpathSync.native(path.dirname(absolute)), path.basename(absolute));
}

function existingEntry(file: string) {
  try {
    const real = fs.realpathSync.native(file);
    return { path: backupPathKey(real), stat: fs.statSync(real, { bigint: true }) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

/** Reject a database, its sidecars, and filesystem aliases before publishing an output. */
export function assertDatabaseOutput(file: string, databases: readonly string[]) {
  const refuse = () => new Error("Нельзя перезаписать базу приложения или её служебный файл");
  const key = backupPathKey(file);
  const target = existingEntry(file);
  for (const database of databases) {
    if (database === ":memory:") continue;
    const base = canonicalParent(database);
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      const protectedFile = base + suffix;
      const protectedKey = backupPathKey(protectedFile);
      if (key === protectedKey || target?.path === protectedKey)
        throw refuse();
      if (!target) continue;
      const protectedEntry = existingEntry(protectedFile);
      if (
        protectedEntry &&
        (target.path === protectedEntry.path ||
          (target.stat.ino !== 0n && target.stat.ino === protectedEntry.stat.ino &&
            target.stat.dev === protectedEntry.stat.dev))
      )
        throw refuse();
    }
  }
}

export function assertDocumentOutput(file: string, directory: string, extension: ".xlsx" | ".pdf") {
  if (path.extname(file).toLowerCase() !== extension)
    throw new Error(`Выберите файл ${extension.slice(1).toUpperCase()} для сохранения документа`);
  assertDatabaseOutput(file, ["storeflow.sqlite", "demo.sqlite"].map(name => path.join(directory, name)));
}

export class Database {
  private readonly connectionId = randomUUID();
  db: DatabaseSync;
  /** Меняется при записи, внешнем commit или замене соединения; чтение не меняет версию. */
  get revision(): string {
    const changes = this.one<{ n: number }>("SELECT total_changes() AS n")!.n;
    const external = this.one<{ data_version: number }>("PRAGMA data_version")!.data_version;
    return `${this.connectionId}:${changes}:${external}`;
  }
  /** Версия базы до миграции, если при открытии выполнялась миграция существующей базы. */
  migratedFrom?: number;
  /** Копия, сделанная перед миграцией. */
  migrationBackupFile?: string;
  constructor(
    public file: string,
    options: DatabaseOptions = {},
  ) {
    if (file !== ":memory:")
      fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    try {
      this.db.function("storeflow_fold", { deterministic: true }, (value) =>
        typeof value === "string" ? searchFold(value) : "",
      );
      this.db.function("storeflow_sortkey", { deterministic: true }, (value) =>
        sortKey(value),
      );
      this.db.exec(
        "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;",
      );
      const target = options.targetVersion ?? LATEST_VERSION;
      const version = this.one<{ user_version: number }>(
        "PRAGMA user_version",
      )!.user_version;
      if (version > LATEST_VERSION)
        throw new Error(
          "Версия базы несовместима с приложением: она создана более новой версией",
        );
      if (version === 0) {
        this.transaction(() => this.db.exec(schema));
        this.migrate(1, target);
      } else if (version < target) {
        if (file !== ":memory:" && options.migrationBackup !== false)
          this.migrationBackupFile = this.backupBeforeMigration(
            version,
            target,
          );
        this.migrate(version, target);
        this.migratedFrom = version;
      } else if (version > target) {
        throw new Error("Версия базы несовместима с приложением");
      }
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  private backupBeforeMigration(from: number, to: number): string {
    const dir = path.join(path.dirname(this.file), "backups");
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const out = path.join(
      dir,
      `pre-migration-v${from}-to-v${to}-${stamp}-${path.basename(this.file)}`,
    );
    // VACUUM INTO даёт согласованную копию синхронно (backup() асинхронный).
    this.db.prepare("VACUUM INTO ?").run(out);
    Database.verify(out);
    return out;
  }
  private migrate(from: number, to: number) {
    for (const m of migrations) {
      if (m.version <= from || m.version > to) continue;
      if (m.foreignKeysOff) this.db.exec("PRAGMA foreign_keys=OFF");
      try {
        this.transaction(() => {
          this.db.exec(m.sql);
          if (m.foreignKeysOff && this.all("PRAGMA foreign_key_check").length)
            throw new Error(`Миграция ${m.version} нарушила внешние ключи`);
          this.db.exec(`PRAGMA user_version=${m.version}`);
        });
      } finally {
        if (m.foreignKeysOff) this.db.exec("PRAGMA foreign_keys=ON");
      }
    }
  }
  /**
   * Подготовленные запросы переиспользуются: разбор длинного SQL заново на каждой строке импорта
   * стоил заметной доли времени (карточка товара — 24 столбца). Выполнение запроса синхронное и
   * не прерывается другим вызовом, поэтому один объект безопасно используют все. Кеш ограничен:
   * запросы с меняющимся текстом вытесняют самые старые, а не копятся.
   */
  private statements = new Map<string, StatementSync>();
  private statement(sql: string): StatementSync {
    let statement = this.statements.get(sql);
    if (!statement) {
      statement = this.db.prepare(sql);
      this.statements.set(sql, statement);
      if (this.statements.size > STATEMENT_CACHE)
        this.statements.delete(this.statements.keys().next().value!);
    }
    return statement;
  }
  all<T>(sql: string, ...params: (string | number | null)[]): T[] {
    return this.statement(sql).all(...params) as unknown as T[];
  }
  /** Потоковое чтение: большой результат не материализуется целиком в JavaScript. */
  iterate<T>(sql: string, ...params: (string | number | null)[]): IterableIterator<T> {
    return this.statement(sql).iterate(...params) as unknown as IterableIterator<T>;
  }
  one<T>(sql: string, ...params: (string | number | null)[]): T | undefined {
    return this.all<T>(sql, ...params)[0];
  }
  run(sql: string, ...params: (string | number | null)[]) {
    return this.statement(sql).run(...params);
  }
  /**
   * Откат после ошибки. При нехватке места или сбое диска SQLite отменяет транзакцию сам: второй ROLLBACK
   * сообщил бы «нет активной транзакции» и скрыл от пользователя настоящую причину.
   */
  private rollback() {
    if (this.db.isTransaction) this.db.exec("ROLLBACK");
  }
  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = fn();
      this.db.exec("COMMIT");
      return value;
    } catch (e) {
      this.rollback();
      throw e;
    }
  }
  /** Связывает несколько синхронных чтений одним снимком без захвата блокировки на запись. */
  readSnapshot<T>(fn: () => T): T {
    if (this.db.isTransaction) return fn();
    this.db.exec("BEGIN");
    try {
      const value = fn();
      this.db.exec("COMMIT");
      return value;
    } catch (e) {
      this.rollback();
      throw e;
    }
  }
  /**
   * Открытая `transactionAsync`, которая сейчас ждёт (`await`). Соединение одно: всё, что в это время запишет
   * другой код worker (автоматизация по таймеру), попадёт в эту транзакцию и откатится вместе с ней.
   */
  private waiting: Promise<unknown> | null = null;
  get pending(): boolean {
    return this.waiting !== null;
  }
  /** Выполняется, когда открытая `transactionAsync` завершится (успехом или откатом); сразу, если её нет. */
  idle(): Promise<void> {
    return this.waiting
      ? this.waiting.then(
          () => undefined,
          () => undefined,
        )
      : Promise.resolve();
  }
  async transactionAsync<T>(fn: () => Promise<T>): Promise<T> {
    this.db.exec("BEGIN IMMEDIATE");
    const run = (async () => {
      try {
        const value = await fn();
        this.db.exec("COMMIT");
        return value;
      } catch (e) {
        this.rollback();
        throw e;
      }
    })();
    this.waiting = run;
    try {
      return await run;
    } finally {
      if (this.waiting === run) this.waiting = null;
    }
  }
  /**
   * Копия пишется во временный файл рядом, переводится в один файл, проверяется и только потом заменяет `file`.
   * Если запись сорвётся (диск заполнен, носитель извлечён), прежняя копия с тем же именем остаётся целой, а битого
   * файла с именем копии не появляется. Короткое имя `.<uuid>.staged` оставляет место для служебных
   * суффиксов SQLite в Windows. Его остатки после аварии убирает следующая запись в эту папку.
   */
  async backupTo(file: string, otherDatabases: readonly string[] = []) {
    // Resolve a directory junction once and publish to the same directory as the stage.
    const destination = canonicalParent(file);
    const databases = [this.file, ...otherDatabases];
    assertDatabaseOutput(destination, databases);
    await removeStaleSiblingTemps(destination);
    const temp = path.join(path.dirname(destination), `.${randomUUID()}.staged`);
    try {
      await backup(this.db, temp);
      Database.standalone(temp);
      Database.verify(temp);
      assertDatabaseOutput(destination, databases);
      await replaceFile(temp, destination);
    } finally {
      for (const suffix of ["", "-wal", "-shm", "-journal"])
        fs.rmSync(temp + suffix, { force: true });
    }
  }
  static async snapshotFile(source: string, target: string) {
    const db = new DatabaseSync(source, { readOnly: true });
    try {
      await backup(db, target);
    } finally {
      db.close();
    }
    Database.standalone(target);
    Database.verify(target);
  }
  /**
   * Копия — один самодостаточный файл. Без перевода из режима WAL рядом с ней остаются файлы
   * «-wal» и «-shm»; при восстановлении база снова открывается в режиме WAL.
   */
  private static standalone(file: string) {
    const copy = new DatabaseSync(file);
    try {
      copy.exec("PRAGMA journal_mode=DELETE");
    } finally {
      copy.close();
    }
  }
  /** Проверка файла: бросает первую найденную проблему. */
  static verify(file: string) {
    const { issues } = Database.diagnose(file);
    if (issues.length) throw new Error(issues[0]);
  }
  /**
   * Диагностика файла базы или копии без изменений: целостность SQLite, версия, внешние ключи,
   * точное совпадение структуры с цепочкой миграций, целые деньги/количества,
   * итоги документов, согласованность остатков и журнала движений.
   */
  static diagnose(file: string, live = false): Diagnosis {
    const w = live ? liveWording : backupWording;
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const check = db.prepare("PRAGMA integrity_check").get() as {
        integrity_check: string;
      };
      const version = (
        db.prepare("PRAGMA user_version").get() as { user_version: number }
      ).user_version;
      const broken = `${w.copy} повреждена или имеет другую версию`;
      if (check.integrity_check !== "ok") return { version, issues: [broken] };
      if (version > LATEST_VERSION)
        return {
          version,
          issues: [`${w.copy} создана более новой версией приложения`],
        };
      if (version < 1 || db.prepare("PRAGMA foreign_key_check").all().length)
        return { version, issues: [broken] };
      // Отвергаем иные ограничения и неожиданные триггеры: схема должна совпасть с цепочкой миграций.
      const expected = new Database(":memory:", { targetVersion: version });
      try {
        const query =
          "SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name";
        if (
          JSON.stringify(db.prepare(query).all()) !==
          JSON.stringify(expected.db.prepare(query).all())
        )
          return { version, issues: [`Структура ${w.copyGen} несовместима`] };
      } finally {
        expected.close();
      }
      const issues: string[] = [];
      for (const [table, columns] of Object.entries(
        numericColumnsAt(version),
      )) {
        const invalid = columns
          .map(
            (column) =>
              `typeof(${column})<>'integer' OR ${column}>9007199254740991 OR ${column} < -9007199254740991`,
          )
          .join(" OR ");
        if (db.prepare(`SELECT 1 FROM ${table} WHERE ${invalid} LIMIT 1`).get())
          issues.push(`${w.inCopy} некорректные денежные суммы или количества`);
      }
      if (
        db
          .prepare(
            `SELECT d.id FROM documents d LEFT JOIN lines l ON l.document=d.id GROUP BY d.id HAVING d.total<>COALESCE(SUM(l.amount),0) OR d.cost<>COALESCE(SUM(l.cost),0) OR d.discount<>COALESCE(SUM(l.discount),0) LIMIT 1`,
          )
          .get()
      )
        issues.push(`Итоги документов ${w.copyGen} не соответствуют позициям`);
      if (
        db
          .prepare(
            `SELECT b.store FROM balances b LEFT JOIN (SELECT store,product,SUM(qty) q,SUM(value) v FROM movements GROUP BY store,product) m ON m.store=b.store AND m.product=b.product WHERE b.qty<>COALESCE(m.q,0) OR b.value<>COALESCE(m.v,0) LIMIT 1`,
          )
          .get()
      )
        issues.push(`Остатки ${w.copyGen} не соответствуют журналу`);
      if (
        db
          .prepare(
            "SELECT m.store FROM movements m LEFT JOIN balances b ON b.store=m.store AND b.product=m.product WHERE b.store IS NULL LIMIT 1",
          )
          .get()
      )
        issues.push(`${w.inCopy} отсутствуют остатки журнала`);
      if (version >= 10) {
        // Партии: остаток партии равен сумме её движений, а сумма партий товара — остатку товара.
        // Достаточно одного расхождения в любую сторону (в том числе строки без пары).
        if (
          db
            .prepare(
              `SELECT 1 FROM (SELECT store,lot,SUM(qty) q FROM lot_movements GROUP BY store,lot) m LEFT JOIN lot_balances b ON b.store=m.store AND b.lot=m.lot WHERE COALESCE(b.qty,0)<>m.q UNION ALL SELECT 1 FROM lot_balances b LEFT JOIN (SELECT store,lot,SUM(qty) q FROM lot_movements GROUP BY store,lot) m ON m.store=b.store AND m.lot=b.lot WHERE b.qty<>COALESCE(m.q,0) LIMIT 1`,
            )
            .get()
        )
          issues.push(`Остатки партий ${w.copyGen} не соответствуют движениям`);
        if (
          db
            .prepare(
              `SELECT 1 FROM (SELECT lb.store store,l.product product,SUM(lb.qty) q FROM lot_balances lb JOIN lots l ON l.id=lb.lot GROUP BY lb.store,l.product) x LEFT JOIN balances b ON b.store=x.store AND b.product=x.product WHERE COALESCE(b.qty,0)<>x.q UNION ALL SELECT 1 FROM balances b LEFT JOIN (SELECT lb.store store,l.product product,SUM(lb.qty) q FROM lot_balances lb JOIN lots l ON l.id=lb.lot GROUP BY lb.store,l.product) x ON x.store=b.store AND x.product=b.product WHERE b.qty<>COALESCE(x.q,0) LIMIT 1`,
            )
            .get()
        )
          issues.push(`Сумма партий ${w.copyGen} не равна остатку товара`);
      }
      return { version, issues: [...new Set(issues)] };
    } finally {
      db.close();
    }
  }
  close() {
    this.statements.clear();
    this.db.close();
  }
}
