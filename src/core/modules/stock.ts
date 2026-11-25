import type { Handlers } from "./types.js";
import type { Service } from "../service.js";
import path from "node:path";
import { assertDocumentOutput } from "../database.js";
import { availabilityRows } from "../availability.js";
import { likePattern } from "../search-fold.js";
import { MOVEMENT_TIME, RECEIPT_TIME_JOIN } from "../movement-time.js";
import { bulkTransferItems, previewBulkTransfer, postBulkTransfer, selectBulkTransfer } from "../bulk-transfer.js";
import { stocktakeProductHeader, stocktakeStoreHeader } from "../../shared/stock.js";
import type {
  MovementPage,
  MovementRow,
  ReservationRow,
} from "../../shared/stock.js";

type Movements = Parameters<NonNullable<Handlers["stockMovements"]>>[1];

function countLanguage(svc: Service) {
  const language = svc.db.one<{ value: string }>("SELECT value FROM settings WHERE key='language'")?.value;
  return language === "uk" || language === "en" ? language : "ru";
}

const countExportLabels = {
  ru: {
    headers: ["Магазин", "Причина пересчёта", "Время проверки UTC", "Статус", "Артикул", "Товар", "Единица", "По учёту", "Фактически насчитано", "Разница", "Изменение стоимости", "В резерве"],
    status: "Предварительная сверка; не складской документ",
  },
  uk: {
    headers: ["Магазин", "Причина перерахунку", "Час перевірки UTC", "Статус", "Артикул", "Товар", "Одиниця", "За обліком", "Фактично нараховано", "Різниця", "Зміна вартості", "У резерві"],
    status: "Попередня звірка; не складський документ",
  },
  en: {
    headers: ["Store", "Stocktake reason", "Checked at UTC", "Status", "SKU", "Product", "Unit", "Recorded stock", "Counted quantity", "Difference", "Value change", "Reserved"],
    status: "Preliminary review; not a posted stock document",
  },
};

const MOVEMENT_COLUMNS =
  `m.id,${MOVEMENT_TIME} created,m.document,d.kind,d.status,m.store,s.name storeName,m.product,p.sku,p.name,p.unit,m.qty,m.value`;
const MOVEMENT_JOINS =
  `FROM movements m JOIN documents d ON d.id=m.document JOIN stores s ON s.id=m.store JOIN products p ON p.id=m.product ${RECEIPT_TIME_JOIN}`;

function movements(svc: Service, f: Movements): MovementPage {
  const filter = [
    f.store ?? null,
    f.store ?? null,
    f.product ?? null,
    f.product ?? null,
    f.kind ?? null,
    f.kind ?? null,
    f.from ?? "0000",
    f.to ?? "9999",
  ];
  const where =
    `(? IS NULL OR m.store=?) AND (? IS NULL OR m.product=?) AND (? IS NULL OR d.kind=?) AND ${MOVEMENT_TIME}>=? AND ${MOVEMENT_TIME}<=?`;
  const total = svc.db.one<{ n: number }>(
    `SELECT COUNT(*) n ${MOVEMENT_JOINS} WHERE ${where}`,
    ...filter,
  )!.n;
  // Остаток после движения считается по всей истории пары «точка + товар», а затем фильтруется.
  const rows =
    f.store && f.product
      ? svc.db.all<MovementRow>(
          `SELECT * FROM (SELECT ${MOVEMENT_COLUMNS},SUM(m.qty) OVER (ORDER BY ${MOVEMENT_TIME},m.id) balance ${MOVEMENT_JOINS} WHERE m.store=? AND m.product=?) x WHERE (? IS NULL OR x.kind=?) AND x.created>=? AND x.created<=? ORDER BY x.created DESC,x.id DESC LIMIT ? OFFSET ?`,
          f.store,
          f.product,
          f.kind ?? null,
          f.kind ?? null,
          f.from ?? "0000",
          f.to ?? "9999",
          f.limit,
          f.offset,
        )
      : svc.db
          .all<Omit<MovementRow, "balance">>(
            `SELECT ${MOVEMENT_COLUMNS} ${MOVEMENT_JOINS} WHERE ${where} ORDER BY ${MOVEMENT_TIME} DESC,m.id DESC LIMIT ? OFFSET ?`,
            ...filter,
            f.limit,
            f.offset,
          )
          .map((r) => ({ ...r, balance: null }));
  return { total, rows };
}

export const stockHandlers: Handlers = {
  stockCountPreview: (svc, input, ctx) => {
    if (ctx.callerCapabilities && !ctx.callerCapabilities.includes("stock"))
      throw new Error("Недостаточно прав для этого действия");
    return svc.ledger.previewStockCount(input);
  },
  stockCountPost: (svc, input, ctx) => {
    if (ctx.callerCapabilities && !ctx.callerCapabilities.includes("stock"))
      throw new Error("Недостаточно прав для этого действия");
    return svc.ledger.post(input.count, input.hash);
  },
  stockCountExport: async (svc, input, ctx) => {
    if (ctx.callerCapabilities && !ctx.callerCapabilities.includes("stock"))
      throw new Error("Недостаточно прав для этого действия");
    if (!ctx.file) return null;
    if (path.extname(ctx.file).toLowerCase() !== ".xlsx")
      throw new Error("Для сверки инвентаризации выберите файл XLSX");
    assertDocumentOutput(ctx.file, svc.directory, ".xlsx");
    const review = svc.ledger.previewStockCount(input.count);
    if (review.hash !== input.hash)
      throw new Error("Остатки или резервы изменились. Сверьте фактическое количество и повторите проверку.");
    const labels = countExportLabels[countLanguage(svc)];
    const currency = svc.db.one<{ value: string }>("SELECT value FROM settings WHERE key='currency'")?.value ?? "UAH";
    const headers = labels.headers.map((header, i) => i === 10 ? header + " (" + currency + ")" : header);
    const checkedAt = new Date().toISOString();
    await svc.excel.write(ctx.file, headers, review.rows.map(row => [
      review.storeName, input.count.note, checkedAt, labels.status,
      row.sku, row.name, row.unit, row.onHand / 1000, row.counted / 1000,
      row.difference / 1000, row.valueChange / 100, row.reserved / 1000,
    ]));
    return ctx.file;
  },
  stockCountSheet: async (svc, input, ctx) => {
    if (ctx.callerCapabilities && !ctx.callerCapabilities.includes("stock"))
      throw new Error("Недостаточно прав для этого действия");
    if (!ctx.file) return null;
    assertDocumentOutput(ctx.file, svc.directory, ".xlsx");
    const sheet = svc.db.readSnapshot(() => {
      const store = svc.db.one<{ name: string }>("SELECT name FROM stores WHERE id=? AND active=1", input.store);
      if (!store) throw new Error("Выберите активный магазин");
      if (new Set(input.products).size !== input.products.length)
        throw new Error("Выберите каждый товар только один раз.");
      const { headers } = countExportLabels[countLanguage(svc)];
      const columns = [headers[0], headers[4], headers[5], headers[6], headers[8]];
      const rows = input.products.map(id => {
        const product = svc.ledger.product(id);
        if (!product.active) throw new Error("Товар архивирован: " + product.name);
        const cells = [store.name, product.sku, product.name, product.unit];
        // Leave the counted quantity cell empty and write the binding in columns F and G.
        cells[5] = input.store;
        cells[6] = product.id;
        return cells;
      });
      return { columns, rows };
    });
    await svc.excel.write(ctx.file, [...sheet.columns, stocktakeStoreHeader, stocktakeProductHeader], sheet.rows, [6, 7]);
    return ctx.file;
  },
  bulkTransferItems: (svc,input) => bulkTransferItems(svc,input),
  bulkTransferPreview: (svc,input) => previewBulkTransfer(svc,input),
  bulkTransferSelect: (svc,input) => selectBulkTransfer(svc,input.store,input.target,input.selection),
  bulkTransferPost: (svc,input,ctx) => {
    if(ctx.callerCapabilities && !ctx.callerCapabilities.includes("stock")) throw new Error("Недостаточно прав для этого действия");
    return postBulkTransfer(svc,input);
  },
  lotBalances: (svc, input) => svc.ledger.lots.balances(input),
  lotMovements: (svc, input) =>
    svc.ledger.lots.movements(input.lot, input.limit, input.offset),
  availability: (svc, input) => availabilityRows(svc.db, input),
  reservations: (svc, input): ReservationRow[] => {
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    return svc.db
      .all<Omit<ReservationRow, "overdue">>(
        `SELECT r.id,r.store,s.name storeName,r.product,p.sku,p.name,p.unit,r.qty,r.status,r.customer,r.note,r.until,r.created,r.closed
         FROM reservations r JOIN stores s ON s.id=r.store JOIN products p ON p.id=r.product
         WHERE (? IS NULL OR r.store=?) AND (? IS NULL OR r.product=?) AND (?='all' OR r.status=?)
           AND (? IS NULL OR storeflow_fold(r.customer) LIKE ? ESCAPE '\\')
         ORDER BY r.created DESC,r.rowid DESC LIMIT ?`,
        input.store ?? null,
        input.store ?? null,
        input.product ?? null,
        input.product ?? null,
        input.status,
        input.status,
        input.customer || null,
        likePattern(input.customer ?? ""),
        input.limit,
      )
      .map((r) => ({
        ...r,
        overdue: r.status === "active" && !!r.until && r.until < day,
      }));
  },
  reservationCreate: (svc, input) => svc.ledger.reserve(input),
  reservationRelease: (svc, input) => svc.ledger.releaseReservation(input.id),
  stockMovements: (svc, input) => svc.db.readSnapshot(()=>movements(svc, input)),
  productSuppliers: (svc, input) => svc.ledger.productSuppliers(input.product),
  productSupplierSave: (svc, input) => svc.ledger.saveProductSupplier(input),
  productSupplierDelete: (svc, input) =>
    svc.ledger.deleteProductSupplier(input.product, input.supplier),
  priceHistory: (svc, input) =>
    svc.ledger.priceHistory(input.product, input.limit),
};
