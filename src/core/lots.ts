import { randomUUID } from "node:crypto";
import type { Database } from "./database.js";
import { likePattern, searchFold } from "./search-fold.js";
import type { BatchInput, LotMovement, LotRow } from "../shared/lots.js";
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const lotSql = `
CREATE TABLE lots(id TEXT PRIMARY KEY,product TEXT NOT NULL REFERENCES products(id),code TEXT NOT NULL,serial TEXT NOT NULL DEFAULT '',expiry TEXT,received TEXT NOT NULL,UNIQUE(product,code,serial));
CREATE UNIQUE INDEX lot_serial_unique ON lots(product,serial) WHERE serial<>'';
CREATE TABLE lot_balances(store TEXT NOT NULL REFERENCES stores(id),lot TEXT NOT NULL REFERENCES lots(id),qty INTEGER NOT NULL CHECK(typeof(qty)='integer' AND qty>=0),PRIMARY KEY(store,lot));
CREATE TABLE lot_movements(id INTEGER PRIMARY KEY,document TEXT REFERENCES documents(id),line TEXT REFERENCES lines(id),lot TEXT NOT NULL REFERENCES lots(id),store TEXT NOT NULL REFERENCES stores(id),qty INTEGER NOT NULL CHECK(typeof(qty)='integer' AND qty<>0),source INTEGER REFERENCES lot_movements(id),created TEXT NOT NULL);
CREATE INDEX lot_movement_line ON lot_movements(line);
CREATE INDEX lot_expiry ON lots(expiry,product);
CREATE TRIGGER lot_movements_no_update BEFORE UPDATE ON lot_movements BEGIN SELECT RAISE(ABORT,'Движения партий неизменяемы'); END;
CREATE TRIGGER lot_movements_no_delete BEFORE DELETE ON lot_movements BEGIN SELECT RAISE(ABORT,'Движения партий неизменяемы'); END;
CREATE TRIGGER lots_no_update BEFORE UPDATE ON lots BEGIN SELECT RAISE(ABORT,'Партии неизменяемы'); END;
CREATE TRIGGER lots_no_delete BEFORE DELETE ON lots BEGIN SELECT RAISE(ABORT,'Партии неизменяемы'); END;
INSERT INTO lots(id,product,code,received) SELECT 'opening:'||product,product,'Начальный остаток','0001-01-01T00:00:00Z' FROM balances WHERE qty>0 GROUP BY product;
INSERT INTO lot_balances SELECT store,'opening:'||product,qty FROM balances WHERE qty>0;
INSERT INTO lot_movements(document,line,lot,store,qty,created) SELECT NULL,NULL,'opening:'||product,store,qty,'0001-01-01T00:00:00Z' FROM balances WHERE qty>0;
`;

/** Physical FIFO/FEFO does not change the existing weighted-average monetary ledger. */
export class Lots {
  constructor(private db: Database) {}
  private move(
    document: string,
    line: string,
    lot: string,
    store: string,
    qty: number,
    source: number | null = null,
  ) {
    const current =
      this.db.one<{ qty: number }>(
        "SELECT qty FROM lot_balances WHERE store=? AND lot=?",
        store,
        lot,
      )?.qty ?? 0;
    const next = current + qty;
    if (!Number.isSafeInteger(next) || next < 0)
      throw new Error("Недостаточный остаток партии");
    const serial = this.db.one<{ serial: string }>(
      "SELECT serial FROM lots WHERE id=?",
      lot,
    )?.serial;
    if (serial && (Math.abs(qty) !== 1000 || next > 1000))
      throw new Error("Серийный номер соответствует одной штуке");
    if (
      serial &&
      qty > 0 &&
      this.db.one<{ qty: number }>(
        "SELECT SUM(qty) qty FROM lot_balances WHERE lot=?",
        lot,
      )!.qty > 0
    )
      throw new Error("Этот серийный номер уже есть в наличии");
    this.db.run(
      "INSERT INTO lot_balances VALUES(?,?,?) ON CONFLICT(store,lot) DO UPDATE SET qty=excluded.qty",
      store,
      lot,
      next,
    );
    this.db.run(
      "INSERT INTO lot_movements(document,line,lot,store,qty,source,created) VALUES(?,?,?,?,?,?,?)",
      document,
      line,
      lot,
      store,
      qty,
      source,
      new Date().toISOString(),
    );
  }
  receipt(
    doc: string,
    line: string,
    store: string,
    product: string,
    qty: number,
    batch?: BatchInput,
  ) {
    if (
      batch?.serials.length &&
      (batch.serials.length * 1000 !== qty ||
        new Set(batch.serials).size !== batch.serials.length)
    )
      throw new Error(
        "Число уникальных серийных номеров должно совпадать с количеством штук",
      );
    const code = batch?.code || "Поступление " + doc.slice(0, 8);
    for (const serial of batch?.serials.length ? batch.serials : [""]) {
      let lot = this.db.one<{ id: string; expiry: string | null }>(
        "SELECT id,expiry FROM lots WHERE product=? AND code=? AND serial=?",
        product,
        code,
        serial,
      );
      if (
        serial &&
        this.db.one(
          "SELECT id FROM lots WHERE product=? AND serial=?",
          product,
          serial,
        )
      )
        throw new Error(
          "Серийный номер уже зарегистрирован; используйте возврат исходной продажи",
        );
      if (lot && lot.expiry !== (batch?.expiry ?? null))
        throw new Error("У существующей партии другой срок годности");
      if (!lot) {
        lot = { id: randomUUID(), expiry: batch?.expiry ?? null };
        this.db.run(
          "INSERT INTO lots VALUES(?,?,?,?,?,?)",
          lot.id,
          product,
          code,
          serial,
          lot.expiry,
          new Date().toISOString(),
        );
      }
      this.move(doc, line, lot.id, store, serial ? 1000 : qty);
    }
  }
  outgoing(
    doc: string,
    line: string,
    store: string,
    product: string,
    qty: number,
    policy: "fifo" | "fefo",
    batch?: BatchInput,
    allowExpired = false,
  ) {
    if (batch?.expiry)
      throw new Error("Срок годности задаётся при поступлении");
    let candidates = this.db.all<{
      id: string;
      serial: string;
      code: string;
      qty: number;
      expiry: string | null;
    }>(
      // CROSS JOIN фиксирует порядок: партии товара по индексу, затем их остаток в магазине по первичному ключу.
      // Без него SQLite шёл по всем партиям магазина, и каждая строка списания читала весь склад.
      `SELECT l.*,b.qty FROM lots l CROSS JOIN lot_balances b ON b.lot=l.id WHERE l.product=? AND b.store=? AND b.qty>0 ORDER BY ${policy === "fefo" ? "(l.expiry IS NULL),l.expiry," : ""}l.received,l.rowid`,
      product,
      store,
    );
    if (batch?.code)
      candidates = candidates.filter((l) => l.code === batch.code);
    if (batch?.serials.length) {
      if (
        new Set(batch.serials).size !== batch.serials.length ||
        qty !== batch.serials.length * 1000
      )
        throw new Error("Проверьте количество и уникальность серийных номеров");
      candidates = candidates.filter((l) => batch.serials.includes(l.serial));
    }
    let remaining = qty;
    for (const lot of candidates) {
      if (!allowExpired && lot.expiry && lot.expiry < today()) continue;
      const amount = Math.min(remaining, lot.qty);
      if (amount) this.move(doc, line, lot.id, store, -amount);
      remaining -= amount;
      if (!remaining) break;
    }
    if (remaining)
      throw new Error(
        "Недостаточно подходящих партий: проверьте срок годности, партию и серийные номера",
      );
  }
  returnLine(
    doc: string,
    line: string,
    store: string,
    original: string,
    qty: number,
    product: string,
  ) {
    const allocations = this.db.all<{
      id: number;
      lot: string;
      qty: number;
      returned: number;
    }>(
      "SELECT m.id,m.lot,-m.qty qty,COALESCE((SELECT SUM(r.qty) FROM lot_movements r WHERE r.source=m.id),0) returned FROM lot_movements m WHERE m.line=? AND m.qty<0 ORDER BY m.id",
      original,
    );
    // Old sales have no allocations: preserve their return semantics using a new traceable lot.
    if (!allocations.length) {
      this.receipt(doc, line, store, product, qty, {
        code: "Возврат старой продажи",
        serials: [],
      });
      return;
    }
    let remaining = qty;
    for (const a of allocations) {
      const take = Math.min(remaining, a.qty - a.returned);
      if (take > 0) this.move(doc, line, a.lot, store, take, a.id);
      remaining -= take;
      if (!remaining) break;
    }
    if (remaining) throw new Error("Возврат превышает исходные партии продажи");
  }
  receiveTransfer(doc: string, store: string) {
    const rows = this.db.all<{
      id: number;
      line: string;
      lot: string;
      qty: number;
    }>(
      "SELECT id,line,lot,-qty qty FROM lot_movements WHERE document=? AND qty<0",
      doc,
    );
    for (const r of rows) this.move(doc, r.line, r.lot, store, r.qty, r.id);
    if (!rows.length) {
      for (const l of this.db.all<{ id: string; product: string; qty: number }>(
        "SELECT id,product,qty FROM lines WHERE document=?",
        doc,
      ))
        this.receipt(doc, l.id, store, l.product, l.qty);
    }
  }
  balances(f: {
    store?: string;
    product?: string;
    days: number;
    expiring: boolean;
    search?: string;
    limit: number;
    offset?: number;
    includeEmpty?: boolean;
  }): LotRow[] {
    const day = today();
    const until = new Date(day + "T12:00:00Z");
    until.setUTCDate(until.getUTCDate() + f.days);
    const end = until.toISOString().slice(0, 10);
    // Поиск без учёта регистра и без подстановочных знаков: % и _ ищутся как обычные символы.
    const search = searchFold(f.search ?? "").trim();
    const like = likePattern(f.search ?? "");
    return this.db
      .all<Omit<LotRow, "expired" | "soon">>(
        "SELECT l.*,p.sku,p.name,b.store,s.name storeName,b.qty FROM lot_balances b JOIN lots l ON l.id=b.lot JOIN products p ON p.id=l.product JOIN stores s ON s.id=b.store WHERE (?=1 OR b.qty>0) AND (? IS NULL OR b.store=?) AND (? IS NULL OR l.product=?) AND (?=0 OR l.expiry<=?) AND (?='' OR storeflow_fold(l.code) LIKE ? ESCAPE '\\' OR storeflow_fold(l.serial) LIKE ? ESCAPE '\\' OR storeflow_fold(p.sku) LIKE ? ESCAPE '\\' OR storeflow_fold(p.name) LIKE ? ESCAPE '\\') ORDER BY (l.expiry IS NULL),l.expiry,storeflow_sortkey(p.name),p.name,l.id,b.store LIMIT ? OFFSET ?",
        Number(f.includeEmpty ?? false),
        f.store ?? null,
        f.store ?? null,
        f.product ?? null,
        f.product ?? null,
        Number(f.expiring),
        end,
        search,
        like,
        like,
        like,
        like,
        f.limit,
        f.offset ?? 0,
      )
      .map((r) => ({
        ...r,
        expired: !!r.expiry && r.expiry < day,
        soon: !!r.expiry && r.expiry >= day && r.expiry <= end,
      }));
  }
  movements(lot: string, limit: number, offset = 0): LotMovement[] {
    return this.db.all(
      "SELECT m.id,m.document,m.lot,l.code,l.serial,m.qty,m.created,s.name storeName,d.kind FROM lot_movements m JOIN lots l ON l.id=m.lot JOIN stores s ON s.id=m.store LEFT JOIN documents d ON d.id=m.document WHERE m.lot=? ORDER BY m.id DESC LIMIT ? OFFSET ?",
      lot,
      limit,
      offset,
    );
  }
}
