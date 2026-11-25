import { randomUUID, createHash } from "node:crypto";
import {
  actions,
  productSchema,
  type Product,
  type ProductInput,
  type Store,
  type Supplier,
  type Balance,
  type Document,
  type Line,
} from "../shared/contracts.js";
import type {
  PriceHistoryRow,
  ProductSupplierRow,
  ReservationRow,
  StockCountPreview,
} from "../shared/stock.js";
import { BALANCE_ROWS_LIMIT } from "../shared/limits.js";
import { Database } from "./database.js";
import { Lots } from "./lots.js";
import { add, mulDiv } from "./numbers.js";
import { INCOMING_SQL, RESERVED_SQL } from "./availability.js";
import type { z } from "zod";

/** Ссылка на изображение хранится как текст и не загружается: допускаются имена файлов и http(s). */
function checkImageRef(value: string) {
  if (/[\u0000-\u001f]/.test(value))
    throw new Error("Ссылка на изображение содержит управляющие символы");
  // Схема из двух и более символов — URL; одна буква — диск Windows (C:\...).
  const scheme = /^([a-z][a-z0-9+.-]+):/i.exec(value)?.[1]?.toLowerCase();
  if (scheme && scheme !== "http" && scheme !== "https")
    throw new Error("Изображение: укажите имя файла или ссылку http(s)");
}
const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
type Posting = z.output<typeof actions.post>;

export class Ledger {
  constructor(public db: Database) {}
  get lots() {
    return new Lots(this.db);
  }
  audit(action: string, entity: string, details: unknown) {
    this.db.run(
      "INSERT INTO audit(created,action,entity,details) VALUES(?,?,?,?)",
      new Date().toISOString(),
      action,
      entity,
      JSON.stringify(details),
    );
  }
  product(id: string): Product {
    const p = this.db.one<Product>("SELECT * FROM products WHERE id=?", id);
    if (!p) throw new Error("Товар не найден");
    return {
      ...p,
      barcode: p.barcode ?? "",
      category: p.category ?? "",
      active: Boolean(p.active),
    };
  }
  saveProduct(input: ProductInput, source = "manual"): Product {
    return this.db.transaction(() => this.saveProductInside(input, source));
  }
  saveProductInside(input: ProductInput, source = "manual"): Product {
    const p = productSchema.parse(input);
    const id = p.id ?? randomUUID();
    const now = new Date().toISOString();
    const old = p.id ? this.product(p.id) : undefined;
    if (
      old &&
      old.unit !== p.unit &&
      this.db.one("SELECT id FROM lines WHERE product=? LIMIT 1", id)
    )
      throw new Error("Нельзя менять единицу измерения товара с историей");
    // Не переданные поля расширенной карточки сохраняют прежние значения.
    const next = {
      wholesale: p.wholesale ?? old?.wholesale ?? 0,
      manufacturer: p.manufacturer ?? old?.manufacturer ?? "",
      maximum: p.maximum ?? old?.maximum ?? 0,
      safety: p.safety ?? old?.safety ?? 0,
      pack: p.pack ?? old?.pack ?? 0,
      shelfDays: p.shelfDays ?? old?.shelfDays ?? 0,
      location: p.location ?? old?.location ?? "",
      image: p.image ?? old?.image ?? "",
    };
    if (next.maximum > 0 && next.maximum < p.minimum)
      throw new Error("Максимальный запас не может быть меньше минимального");
    if (next.image) checkImageRef(next.image);
    if (
      p.supplier &&
      !this.db.one("SELECT id FROM suppliers WHERE id=?", p.supplier)
    )
      throw new Error("Поставщик не найден");
    if (p.category)
      this.db.run(
        "INSERT OR IGNORE INTO categories(name) VALUES(?)",
        p.category,
      );
    this.db.run(
      `INSERT INTO products(id,sku,barcode,name,category,brand,description,unit,cost,price,minimum,supplier,active,tax,created,updated,wholesale,manufacturer,maximum,safety,pack,shelfDays,location,image) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET sku=excluded.sku,barcode=excluded.barcode,name=excluded.name,category=excluded.category,brand=excluded.brand,description=excluded.description,unit=excluded.unit,cost=excluded.cost,price=excluded.price,minimum=excluded.minimum,supplier=excluded.supplier,active=excluded.active,tax=excluded.tax,updated=excluded.updated,wholesale=excluded.wholesale,manufacturer=excluded.manufacturer,maximum=excluded.maximum,safety=excluded.safety,pack=excluded.pack,shelfDays=excluded.shelfDays,location=excluded.location,image=excluded.image`,
      id,
      p.sku,
      p.barcode || null,
      p.name,
      p.category || null,
      p.brand,
      p.description,
      p.unit,
      p.cost,
      p.price,
      p.minimum,
      p.supplier,
      Number(p.active),
      p.tax,
      now,
      now,
      next.wholesale,
      next.manufacturer,
      next.maximum,
      next.safety,
      next.pack,
      next.shelfDays,
      next.location,
      next.image,
    );
    if (old)
      for (const [kind, before, after] of [
        ["price", old.price, p.price],
        ["cost", old.cost, p.cost],
        ["wholesale", old.wholesale, next.wholesale],
      ] as const)
        if (before !== after)
          this.recordPrice(id, kind, null, before, after, source);
    this.audit(p.id ? "product.update" : "product.create", id, p);
    return this.product(id);
  }
  /** Запись в неизменяемую историю цен (розничная, закупочная, оптовая, цена поставщика). */
  recordPrice(
    product: string,
    kind: "price" | "cost" | "wholesale" | "supplier",
    ref: string | null,
    before: number,
    after: number,
    source: string,
  ) {
    this.db.run(
      "INSERT INTO price_history(product,kind,ref,oldValue,newValue,created,source) VALUES(?,?,?,?,?,?,?)",
      product,
      kind,
      ref,
      before,
      after,
      new Date().toISOString(),
      source,
    );
  }
  bulkPrice(ids: string[], price: number) {
    this.db.transaction(() => {
      for (const id of ids) {
        const p = this.product(id);
        this.saveProductInside({ ...p, price }, "bulk");
      }
    });
  }
  saveStore(input: z.infer<typeof actions.storeSave>): Store {
    const id = input.id ?? randomUUID();
    this.db.transaction(() => {
      const old = input.id
        ? this.db.one<Store>("SELECT * FROM stores WHERE id=?", id)
        : undefined;
      // Отключённую точку нельзя выбрать получателем, поэтому груз, идущий в её адрес, застрял бы
      // «в пути»: сначала нужно принять перемещения или оставить точку включённой.
      if (old && old.active && !input.active) {
        const incoming = this.db.one<{ n: number }>(
          "SELECT COUNT(*) n FROM documents WHERE kind='transfer' AND status='transit' AND target=?",
          id,
        )!.n;
        if (incoming)
          throw new Error(
            `Нельзя отключить «${old.name}»: в её адрес идут перемещения (${incoming}). Сначала подтвердите получение`,
          );
      }
      this.db.run(
        "INSERT INTO stores(id,name,address,contact,active,kind) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,address=excluded.address,contact=excluded.contact,active=excluded.active,kind=excluded.kind",
        id,
        input.name,
        input.address,
        input.contact,
        Number(input.active),
        input.kind ?? old?.kind ?? "store",
      );
      this.audit("store.save", id, input);
    });
    return this.db.one<Store>("SELECT * FROM stores WHERE id=?", id)!;
  }
  saveSupplier(input: z.infer<typeof actions.supplierSave>): Supplier {
    const id = input.id ?? randomUUID();
    this.db.transaction(() => {
      const old = input.id
        ? this.db.one<Supplier>("SELECT * FROM suppliers WHERE id=?", id)
        : undefined;
      this.db.run(
        "INSERT INTO suppliers(id,name,contact,phone,email,address,currency,paymentTerms,leadDays,minOrder,note,active) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,contact=excluded.contact,phone=excluded.phone,email=excluded.email,address=excluded.address,currency=excluded.currency,paymentTerms=excluded.paymentTerms,leadDays=excluded.leadDays,minOrder=excluded.minOrder,note=excluded.note,active=excluded.active",
        id,
        input.name,
        input.contact,
        input.phone ?? old?.phone ?? "",
        input.email ?? old?.email ?? "",
        input.address ?? old?.address ?? "",
        input.currency ?? old?.currency ?? "",
        input.paymentTerms ?? old?.paymentTerms ?? "",
        input.leadDays ?? old?.leadDays ?? 0,
        input.minOrder ?? old?.minOrder ?? 0,
        input.note ?? old?.note ?? "",
        input.active === undefined ? (old?.active ?? 1) : Number(input.active),
      );
      this.audit("supplier.save", id, input);
    });
    return this.db.one<Supplier>("SELECT * FROM suppliers WHERE id=?", id)!;
  }
  /**
   * Сквозная нумерация документов: PREFIX-ГГГГ-0001. Счётчик растёт в той же транзакции, что и
   * документ, поэтому при откате номер не теряется (номера идут без пропусков).
   */
  nextNumber(series: string, prefix: string, at = new Date()): string {
    const year = at.getFullYear();
    this.db.run(
      "INSERT INTO numbering(series,year,value) VALUES(?,?,1) ON CONFLICT(series,year) DO UPDATE SET value=value+1",
      series,
      year,
    );
    const value = this.db.one<{ value: number }>(
      "SELECT value FROM numbering WHERE series=? AND year=?",
      series,
      year,
    )!.value;
    return `${prefix}-${year}-${String(value).padStart(4, "0")}`;
  }
  checkStore(id: string) {
    if (!this.db.one("SELECT id FROM stores WHERE id=? AND active=1", id))
      throw new Error("Выберите активный магазин");
  }
  balance(store: string, product: string) {
    return (
      this.db.one<{ qty: number; value: number }>(
        "SELECT qty,value FROM balances WHERE store=? AND product=?",
        store,
        product,
      ) ?? { qty: 0, value: 0 }
    );
  }
  move(
    doc: string,
    store: string,
    product: string,
    qty: number,
    value: number,
  ) {
    const current = this.balance(store, product);
    const nextQty = add(current.qty, qty);
    const nextValue = add(current.value, value);
    if (nextQty < 0 || nextValue < 0 || (nextQty === 0 && nextValue !== 0))
      throw new Error("Недостаточно товара или некорректная стоимость остатка");
    this.db.run(
      "INSERT INTO movements(document,store,product,qty,value) VALUES(?,?,?,?,?)",
      doc,
      store,
      product,
      qty,
      value,
    );
    this.db.run(
      "INSERT INTO balances VALUES(?,?,?,?) ON CONFLICT(store,product) DO UPDATE SET qty=excluded.qty,value=excluded.value",
      store,
      product,
      nextQty,
      nextValue,
    );
  }
  document(id: string): Document {
    const doc = this.db.one<Document>("SELECT * FROM documents WHERE id=?", id);
    if (!doc) throw new Error("Документ не найден");
    return doc;
  }
  lines(id: string): Line[] {
    return this.db.all<Line>(
      `SELECT l.*,p.name,p.sku,p.unit,COALESCE((SELECT SUM(r.qty) FROM lines r WHERE r.source=l.id),0) returned FROM lines l JOIN products p ON p.id=l.product WHERE l.document=?`,
      id,
    );
  }
  post(input: z.input<typeof actions.post>, stockCountHash?: string): Document {
    const p = actions.post.parse(input);
    return this.db.transaction(() => this.postInside(p, stockCountHash));
  }
  previewStockCount(input: z.input<typeof actions.stockCountPreview>): StockCountPreview {
    const p = actions.post.parse(actions.stockCountPreview.parse(input));
    return this.db.readSnapshot(() => this.stockCountSnapshot(p, this.preparePosting(p)));
  }
  private stockCountSnapshot(p: Posting, lines: ReturnType<Ledger["preparePosting"]>): StockCountPreview {
    const snapshot = this.describeStockCount(p.store, lines);
    return { storeName: snapshot.storeName, rows: snapshot.rows, hash: fingerprint({ p, ...snapshot }) };
  }
  previewImportedStock(store: string, lines: Posting["lines"]) {
    const prepared = this.preparePosting({ store, lines, kind: "adjustment", note: "Импорт", discount: 0 });
    return this.describeStockCount(store, prepared);
  }
  private describeStockCount(store: string, lines: ReturnType<Ledger["preparePosting"]>) {
    const rows = lines.map(({ item, current, qty, diff, cost }) => ({
      product: item.id, sku: item.sku, name: item.name, unit: item.unit,
      onHand: current.qty, counted: qty, difference: diff,
      reserved: this.reserved(store, item.id),
      valueChange: diff < 0 ? -cost : cost,
    }));
    // Даже приход и расход одинакового количества делают предыдущий подсчёт неактуальным.
    const revisions = lines.map(({ item, current }) => ({
      value: current.value,
      lastMovement: this.db.one<{ id: number }>(
        "SELECT id FROM movements WHERE store=? AND product=? ORDER BY id DESC LIMIT 1",
        store, item.id,
      )?.id ?? null,
    }));
    const storeName = this.db.one<{ name: string }>("SELECT name FROM stores WHERE id=?", store)!.name;
    return { storeName, rows, revisions };
  }
  postInside(p: Posting, stockCountHash?: string): Document {
    const hash = fingerprint(p);
    const existing = this.db.one<{ fingerprint: string }>(
      "SELECT fingerprint FROM documents WHERE id=?",
      p.id,
    );
    if (existing) {
      if (existing.fingerprint !== hash)
        throw new Error(
          "Идентификатор операции уже использован с другими данными",
        );
      return this.document(p.id);
    }
    const lines = this.preparePosting(p);
    if (stockCountHash !== undefined) {
      if (this.stockCountSnapshot(p, lines).hash !== stockCountHash)
        throw new Error("Остатки или резервы изменились. Сверьте фактическое количество и повторите проверку.");
      if (!lines.some((line) => line.quantity))
        throw new Error("Расхождений нет. Корректировка не требуется.");
    }
    const subtotal = lines.reduce((s, l) => add(s, l.amount), 0);
    if (p.discount > subtotal)
      throw new Error("Скидка превышает сумму документа");
    let prefix = 0;
    let assigned = 0;
    for (const line of lines) {
      prefix = add(prefix, line.amount);
      const cumulative = subtotal ? mulDiv(p.discount, prefix, subtotal) : 0;
      const share = cumulative - assigned;
      assigned = cumulative;
      line.amount -= share;
      line.discount += share;
    }
    const total = subtotal - p.discount;
    const cost = lines.reduce((s, l) => add(s, l.cost), 0);
    const discount = lines.reduce((s, l) => add(s, l.discount), 0);
    this.db.run(
      "INSERT INTO documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      p.id,
      p.kind,
      p.store,
      p.target ?? null,
      p.kind === "transfer" ? "transit" : "posted",
      p.created ?? new Date().toISOString(),
      total,
      cost,
      discount,
      p.note,
      null,
      hash,
    );
    for (const l of lines) {
      if (!l.quantity) continue;
      const lineId = randomUUID();
      this.db.run(
        "INSERT INTO lines VALUES(?,?,?,?,?,?,?,?)",
        lineId,
        p.id,
        l.product,
        l.quantity,
        l.amount,
        l.cost,
        l.discount,
        null,
      );
      this.move(
        p.id,
        p.store,
        l.product,
        l.outgoing ? -l.quantity : l.quantity,
        l.outgoing ? -l.cost : l.cost,
      );
      if (l.batch?.serials.length && l.item.unit !== "pcs")
        throw new Error("Серийные номера доступны только для штучного товара");
      if (l.outgoing)
        this.lots.outgoing(
          p.id,
          lineId,
          p.store,
          l.product,
          l.quantity,
          p.lotPolicy ?? "fefo",
          l.batch,
          p.kind !== "sale",
        );
      else
        this.lots.receipt(
          p.id,
          lineId,
          p.store,
          l.product,
          l.quantity,
          l.batch,
        );
    }
    this.audit("document." + p.kind, p.id, p);
    return this.document(p.id);
  }
  private preparePosting(p: Pick<Posting, "store" | "kind" | "target" | "lines" | "discount" | "note">) {
    this.checkStore(p.store);
    if (p.kind === "transfer") {
      if (!p.target || p.target === p.store)
        throw new Error("Магазины перемещения должны отличаться");
      this.checkStore(p.target);
    }
    if (new Set(p.lines.map((l) => l.product)).size !== p.lines.length)
      throw new Error("Объедините повторяющиеся товары в одну позицию");
    if (p.kind !== "sale" && (p.discount || p.lines.some((l) => l.discount)))
      throw new Error("Скидки доступны только для продажи");
    if (p.kind === "adjustment" && !p.note.trim())
      throw new Error("Для инвентаризации нужна причина корректировки");
    return p.lines.map((l) => {
      const product = this.product(l.product);
      if (!product.active)
        throw new Error("Товар архивирован: " + product.name);
      if (product.unit === "pcs" && l.qty % 1000 !== 0)
        throw new Error("Штучный товар требует целого количества");
      const current = this.balance(p.store, l.product);
      const diff = p.kind === "adjustment" ? l.qty - current.qty : l.qty;
      if (p.kind !== "adjustment" && l.qty === 0)
        throw new Error("Количество должно быть положительным");
      const outgoing =
        ["sale", "writeoff", "supplierReturn", "transfer"].includes(p.kind) ||
        diff < 0;
      const quantity = p.kind === "adjustment" ? Math.abs(diff) : l.qty;
      if (outgoing && quantity > current.qty)
        throw new Error("Недостаточно товара: " + product.name);
      // Резервы уменьшают свободный остаток. Инвентаризация отражает фактическое наличие,
      // поэтому её резервы не ограничивают.
      if (outgoing && p.kind !== "adjustment") {
        const free = current.qty - this.reserved(p.store, l.product);
        if (quantity > free)
          throw new Error(
            `Товар в резерве: ${product.name}. Свободно ${free / 1000}, нужно ${quantity / 1000}`,
          );
      }
      const cost = outgoing
        ? quantity === current.qty
          ? current.value
          : mulDiv(current.value, quantity, current.qty)
        : mulDiv(l.price ?? product.cost, quantity, 1000);
      const storePrice = p.kind === "sale" && l.price === undefined
        ? this.db.one<{ price: number }>(
            "SELECT price FROM store_prices WHERE store=? AND product=?", p.store, l.product,
          )?.price
        : undefined;
      const gross =
        p.kind === "sale"
          ? mulDiv(l.price ?? storePrice ?? product.price, l.qty, 1000)
          : 0;
      if (l.discount > gross) throw new Error("Скидка превышает сумму позиции");
      return {
        ...l,
        item: product,
        current,
        quantity,
        diff,
        outgoing,
        cost,
        amount: gross - l.discount,
      };
    });
  }
  returnSale(input: z.input<typeof actions.returnSale>): Document {
    const p = actions.returnSale.parse(input);
    return this.db.transaction(() => {
      const hash = fingerprint(p);
      const existing = this.db.one<{ fingerprint: string }>(
        "SELECT fingerprint FROM documents WHERE id=?",
        p.id,
      );
      if (existing) {
        if (existing.fingerprint !== hash)
          throw new Error("Идентификатор возврата занят");
        return this.document(p.id);
      }
      const sale = this.document(p.sale);
      if (sale.kind !== "sale")
        throw new Error("Возврат должен ссылаться на продажу");
      if (new Set(p.lines.map((l) => l.line)).size !== p.lines.length)
        throw new Error("Повторная позиция возврата");
      const items = this.lines(p.sale);
      const lines = p.lines.map((l) => {
        const original = items.find((i) => i.id === l.line);
        if (!original || original.returned + l.qty > original.qty)
          throw new Error("Количество возврата превышает проданное");
        if (original.unit === "pcs" && l.qty % 1000)
          throw new Error("Штучный товар требует целого количества");
        // Difference of cumulative allocations preserves every original kopeck across partial returns.
        const allocation = (value: number) =>
          mulDiv(value, original.returned + l.qty, original.qty) -
          mulDiv(value, original.returned, original.qty);
        return {
          ...l,
          product: original.product,
          amount: allocation(original.amount),
          cost: allocation(original.cost),
          discount: allocation(original.discount),
        };
      });
      const sum = (key: "amount" | "cost" | "discount") =>
        lines.reduce((s, l) => add(s, l[key]), 0);
      this.db.run(
        "INSERT INTO documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        p.id,
        "return",
        sale.store,
        null,
        "posted",
        new Date().toISOString(),
        sum("amount"),
        sum("cost"),
        sum("discount"),
        "Возврат продажи",
        p.sale,
        hash,
      );
      for (const l of lines) {
        const lineId = randomUUID();
        this.db.run(
          "INSERT INTO lines VALUES(?,?,?,?,?,?,?,?)",
          lineId,
          p.id,
          l.product,
          l.qty,
          l.amount,
          l.cost,
          l.discount,
          l.line,
        );
        this.move(p.id, sale.store, l.product, l.qty, l.cost);
        this.lots.returnLine(
          p.id,
          lineId,
          sale.store,
          l.line,
          l.qty,
          l.product,
        );
      }
      this.audit("document.return", p.id, p);
      return this.document(p.id);
    });
  }
  receiveTransfer(id: string) {
    return this.db.transaction(() => this.receiveTransferInside(id));
  }
  /** Приёмка внутри уже открытой транзакции (атомарные пакеты: умные перемещения и их отмена). */
  receiveTransferInside(id: string) {
    const doc = this.document(id);
    if (doc.kind !== "transfer" || !doc.target)
      throw new Error("Это не перемещение");
    if (doc.status === "received") return doc;
    const target = this.db.one<{ name: string; active: number }>(
      "SELECT name,active FROM stores WHERE id=?",
      doc.target,
    );
    if (!target?.active)
      throw new Error(
        `Точка-получатель «${target?.name ?? "—"}» отключена. Включите её в разделе «Магазины», чтобы принять перемещение: товар остаётся «в пути» и не потерян`,
      );
    for (const l of this.lines(id))
      this.move(id, doc.target, l.product, l.qty, l.cost);
    this.lots.receiveTransfer(id, doc.target);
    this.db.run("UPDATE documents SET status='received' WHERE id=?", id);
    this.audit("transfer.receive", id, {});
    return this.document(id);
  }
  /**
   * Остатки по точкам. `pattern` — готовый LIKE-шаблон (`%текст%`) для названия, артикула и штрихкода;
   * по умолчанию подходит всё. Строк не больше BALANCE_ROWS_LIMIT.
   */
  balances(store?: string, pattern = "%", lowStock = false): Balance[] {
    if (lowStock) return this.db.all<Balance>(
      `SELECT s.id store,p.id product,COALESCE(b.qty,0) qty,COALESCE(b.value,0) value,
         p.name,p.sku,p.unit,p.minimum,s.name storeName,COALESCE(r.qty,0) reserved,
         COALESCE(b.qty,0)-COALESCE(r.qty,0) available,COALESCE(i.qty,0) incoming
       FROM products p CROSS JOIN stores s LEFT JOIN balances b ON b.product=p.id AND b.store=s.id
       LEFT JOIN ${RESERVED_SQL} r ON r.store=s.id AND r.product=p.id
       LEFT JOIN ${INCOMING_SQL} i ON i.store=s.id AND i.product=p.id
       WHERE p.active=1 AND s.active=1 AND COALESCE(b.qty,0)<=p.minimum AND (? IS NULL OR s.id=?)
         AND (storeflow_fold(p.name) LIKE ? ESCAPE '\\' OR storeflow_fold(p.sku) LIKE ? ESCAPE '\\' OR storeflow_fold(p.barcode) LIKE ? ESCAPE '\\')
       ORDER BY storeflow_sortkey(p.name),p.name,s.id,p.id LIMIT ${BALANCE_ROWS_LIMIT}`,
      store ?? null, store ?? null, pattern, pattern, pattern,
    );
    return this.db.all<Balance>(
      `SELECT b.*,p.name,p.sku,p.unit,p.minimum,s.name storeName,COALESCE(r.qty,0) reserved,b.qty-COALESCE(r.qty,0) available,COALESCE(i.qty,0) incoming FROM balances b JOIN products p ON p.id=b.product JOIN stores s ON s.id=b.store LEFT JOIN ${RESERVED_SQL} r ON r.store=b.store AND r.product=b.product LEFT JOIN ${INCOMING_SQL} i ON i.store=b.store AND i.product=b.product WHERE (? IS NULL OR b.store=?) AND (storeflow_fold(p.name) LIKE ? ESCAPE '\\' OR storeflow_fold(p.sku) LIKE ? ESCAPE '\\' OR storeflow_fold(p.barcode) LIKE ? ESCAPE '\\') ORDER BY storeflow_sortkey(p.name),p.name,b.store LIMIT ${BALANCE_ROWS_LIMIT}`,
      store ?? null,
      store ?? null,
      pattern,
      pattern,
      pattern,
    );
  }
  /** Сумма действующих резервов товара в точке. */
  reserved(store: string, product: string): number {
    return this.db.one<{ n: number }>(
      "SELECT COALESCE(SUM(qty),0) n FROM reservations WHERE store=? AND product=? AND status='active'",
      store,
      product,
    )!.n;
  }
  /** Свободный остаток: физический минус резервы. */
  available(store: string, product: string): number {
    return this.balance(store, product).qty - this.reserved(store, product);
  }
  reservation(id: string): ReservationRow {
    const row = this.db.one<Omit<ReservationRow, "overdue">>(
      "SELECT r.id,r.store,s.name storeName,r.product,p.sku,p.name,p.unit,r.qty,r.status,r.customer,r.note,r.until,r.created,r.closed FROM reservations r JOIN stores s ON s.id=r.store JOIN products p ON p.id=r.product WHERE r.id=?",
      id,
    );
    if (!row) throw new Error("Резерв не найден");
    return {
      ...row,
      overdue: row.status === "active" && !!row.until && row.until < localDay(),
    };
  }
  reserve(input: z.output<typeof actions.reservationCreate>): ReservationRow {
    return this.db.transaction(() => {
      const id = input.id ?? randomUUID();
      const hash = fingerprint({ ...input, id });
      const existing = this.db.one<{ fingerprint: string }>(
        "SELECT fingerprint FROM reservations WHERE id=?",
        id,
      );
      if (existing) {
        if (existing.fingerprint !== hash)
          throw new Error(
            "Идентификатор резерва уже использован с другими данными",
          );
        return this.reservation(id);
      }
      this.checkStore(input.store);
      const product = this.product(input.product);
      if (!product.active)
        throw new Error("Товар архивирован: " + product.name);
      if (product.unit === "pcs" && input.qty % 1000 !== 0)
        throw new Error("Штучный товар требует целого количества");
      if (input.until && input.until < localDay())
        throw new Error("Срок резерва уже прошёл");
      const free = this.available(input.store, input.product);
      if (input.qty > free)
        throw new Error(
          `Недостаточно свободного товара: ${product.name} (доступно ${Math.max(free, 0) / 1000})`,
        );
      this.db.run(
        "INSERT INTO reservations(id,store,product,qty,status,customer,note,until,created,closed,document,fingerprint) VALUES(?,?,?,?,'active',?,?,?,?,NULL,NULL,?)",
        id,
        input.store,
        input.product,
        input.qty,
        input.customer,
        input.note,
        input.until ?? null,
        new Date().toISOString(),
        hash,
      );
      this.audit("reservation.create", id, input);
      return this.reservation(id);
    });
  }
  releaseReservation(id: string): ReservationRow {
    return this.db.transaction(() => {
      const row = this.reservation(id);
      if (row.status === "released") return row;
      if (row.status !== "active")
        throw new Error("Исполненный резерв нельзя снять");
      this.db.run(
        "UPDATE reservations SET status='released',closed=? WHERE id=?",
        new Date().toISOString(),
        id,
      );
      this.audit("reservation.release", id, {});
      return this.reservation(id);
    });
  }
  productSuppliers(product: string): ProductSupplierRow[] {
    this.product(product);
    const rows = this.db.all<Omit<ProductSupplierRow, "primary">>(
      `SELECT ps.product,ps.supplier,s.name supplierName,ps.code,ps.price,ps.moq,ps.pack,ps.leadDays,ps.note FROM product_suppliers ps JOIN suppliers s ON s.id=ps.supplier WHERE ps.product=? ORDER BY storeflow_sortkey(s.name),s.name,s.id`,
      product,
    );
    const main = this.db.one<{ supplier: string | null; name: string | null }>(
      "SELECT p.supplier,s.name FROM products p LEFT JOIN suppliers s ON s.id=p.supplier WHERE p.id=?",
      product,
    );
    const result: ProductSupplierRow[] = rows.map((r) => ({
      ...r,
      primary: r.supplier === main?.supplier,
    }));
    // Основной поставщик из карточки товара показываем всегда, даже без цены и кода.
    if (main?.supplier && !rows.some((r) => r.supplier === main.supplier))
      result.unshift({
        product,
        supplier: main.supplier,
        supplierName: main.name ?? "",
        code: "",
        price: 0,
        moq: 0,
        pack: 0,
        leadDays: 0,
        note: "",
        primary: true,
      });
    return result;
  }
  saveProductSupplier(
    input: z.output<typeof actions.productSupplierSave>,
    source = "manual",
  ): ProductSupplierRow[] {
    return this.db.transaction(() => {
      this.product(input.product);
      const supplier = this.db.one<{ id: string }>(
        "SELECT id FROM suppliers WHERE id=?",
        input.supplier,
      );
      if (!supplier) throw new Error("Поставщик не найден");
      const old = this.db.one<{ price: number }>(
        "SELECT price FROM product_suppliers WHERE product=? AND supplier=?",
        input.product,
        input.supplier,
      );
      this.db.run(
        "INSERT INTO product_suppliers(product,supplier,code,price,moq,pack,leadDays,note,updated) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(product,supplier) DO UPDATE SET code=excluded.code,price=excluded.price,moq=excluded.moq,pack=excluded.pack,leadDays=excluded.leadDays,note=excluded.note,updated=excluded.updated",
        input.product,
        input.supplier,
        input.code,
        input.price,
        input.moq,
        input.pack,
        input.leadDays,
        input.note,
        new Date().toISOString(),
      );
      if (old && old.price !== input.price)
        this.recordPrice(
          input.product,
          "supplier",
          input.supplier,
          old.price,
          input.price,
          source,
        );
      if (input.primary)
        this.db.run(
          "UPDATE products SET supplier=?,updated=? WHERE id=?",
          input.supplier,
          new Date().toISOString(),
          input.product,
        );
      this.audit("productSupplier.save", input.product, input);
      return this.productSuppliers(input.product);
    });
  }
  deleteProductSupplier(product: string, supplier: string) {
    return this.db.transaction(() => {
      this.db.run(
        "DELETE FROM product_suppliers WHERE product=? AND supplier=?",
        product,
        supplier,
      );
      this.audit("productSupplier.delete", product, { supplier });
      return this.productSuppliers(product);
    });
  }
  priceHistory(product: string | undefined, limit: number): PriceHistoryRow[] {
    return this.db.all<PriceHistoryRow>(
      `SELECT h.id,h.product,p.sku,p.name,h.kind,h.ref,s.name refName,h.oldValue,h.newValue,h.created,h.source FROM price_history h JOIN products p ON p.id=h.product LEFT JOIN suppliers s ON s.id=h.ref WHERE (? IS NULL OR h.product=?) ORDER BY h.id DESC LIMIT ?`,
      product ?? null,
      product ?? null,
      limit,
    );
  }
}
