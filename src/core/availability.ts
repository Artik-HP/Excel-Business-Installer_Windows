import type { Database } from "./database.js";
import type { AvailabilityRow } from "../shared/stock.js";

// Подзапросы для JOIN: активные резервы и перемещения в пути по (точка, товар).
export const RESERVED_SQL =
  "(SELECT store,product,SUM(qty) qty FROM reservations WHERE status='active' GROUP BY store,product)";
export const INCOMING_SQL =
  "(SELECT d.target store,l.product product,SUM(l.qty) qty FROM documents d JOIN lines l ON l.document=d.id WHERE d.kind='transfer' AND d.status='transit' GROUP BY d.target,l.product)";

/** Ожидаемые поставки: не принятая часть отправленных и частично принятых заказов поставщикам. */
export const EXPECTED_SQL =
  "(SELECT po.store store,pl.product product,SUM(pl.qty-pl.received) qty FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase=po.id WHERE po.status IN ('sent','partial') AND pl.qty>pl.received GROUP BY po.store,pl.product)";

/**
 * Остатки с резервами и товаром в пути. В список попадают все пары (точка, товар), у которых есть
 * остаток, действующий резерв, перемещение в пути или ожидаемая поставка по заказу поставщику.
 */
export function availabilityRows(
  db: Database,
  filter: { store?: string; product?: string } = {},
): AvailabilityRow[] {
  return db.all<AvailabilityRow>(
    `SELECT x.store,s.name storeName,x.product,p.sku,p.name,p.unit,p.minimum,
      COALESCE(b.qty,0) qty,
      COALESCE(r.qty,0) reserved,
      COALESCE(b.qty,0)-COALESCE(r.qty,0) available,
      COALESCE(i.qty,0) incoming,
      COALESCE(e.qty,0) expected,
      COALESCE(b.qty,0)+COALESCE(i.qty,0)+COALESCE(e.qty,0)-COALESCE(r.qty,0) forecast
    FROM (
      SELECT store,product FROM balances
      UNION SELECT store,product FROM reservations WHERE status='active'
      UNION SELECT d.target,l.product FROM documents d JOIN lines l ON l.document=d.id WHERE d.kind='transfer' AND d.status='transit'
      UNION SELECT po.store,pl.product FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase=po.id WHERE po.status IN ('sent','partial') AND pl.qty>pl.received
    ) x
    JOIN stores s ON s.id=x.store
    JOIN products p ON p.id=x.product
    LEFT JOIN balances b ON b.store=x.store AND b.product=x.product
    LEFT JOIN ${RESERVED_SQL} r ON r.store=x.store AND r.product=x.product
    LEFT JOIN ${INCOMING_SQL} i ON i.store=x.store AND i.product=x.product
    LEFT JOIN ${EXPECTED_SQL} e ON e.store=x.store AND e.product=x.product
    WHERE (? IS NULL OR x.store=?) AND (? IS NULL OR x.product=?)
    ORDER BY storeflow_sortkey(p.name),p.name,storeflow_sortkey(s.name),s.name,x.store,x.product`,
    filter.store ?? null,
    filter.store ?? null,
    filter.product ?? null,
    filter.product ?? null,
  );
}
