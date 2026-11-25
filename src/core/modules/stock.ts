import type { Handlers } from "./types.js";
import type { Service } from "../service.js";
import { availabilityRows } from "../availability.js";
import { likePattern } from "../search-fold.js";
import { MOVEMENT_TIME, RECEIPT_TIME_JOIN } from "../movement-time.js";
import { bulkTransferItems, previewBulkTransfer, postBulkTransfer, selectBulkTransfer } from "../bulk-transfer.js";
import type {
  MovementPage,
  MovementRow,
  ReservationRow,
} from "../../shared/stock.js";

type Movements = Parameters<NonNullable<Handlers["stockMovements"]>>[1];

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
