import type { Database } from "./database.js";
import type { AvailabilityRow } from "../shared/stock.js";

// Подзапросы для JOIN: активные резервы и перемещения в пути по (точка, товар).
export const RESERVED_SQL =
  "(SELECT store,product,SUM(qty) qty FROM reservations WHERE status='active' GROUP BY store,product)";
export const INCOMING_SQL =
  "(SELECT d.target store,l.product product,SUM(l.qty) qty FROM documents d JOIN lines l ON l.document=d.id WHERE d.kind='transfer' AND d.status='transit' GROUP BY d.target,l.product)";

/**
 * Остатки с резервами и товаром в пути. В список попадают все пары (точка, товар), у которых есть
 * остаток, действующий резерв или перемещение в пути. Ожидаемые поставки появятся вместе с модулем
 * закупок (колонка `expected` пока 0).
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
      0 expected,
      COALESCE(b.qty,0)+COALESCE(i.qty,0)-COALESCE(r.qty,0) forecast
    FROM (
      SELECT store,product FROM balances
      UNION SELECT store,product FROM reservations WHERE status='active'
      UNION SELECT d.target,l.product FROM documents d JOIN lines l ON l.document=d.id WHERE d.kind='transfer' AND d.status='transit'
    ) x
    JOIN stores s ON s.id=x.store
    JOIN products p ON p.id=x.product
    LEFT JOIN balances b ON b.store=x.store AND b.product=x.product
    LEFT JOIN ${RESERVED_SQL} r ON r.store=x.store AND r.product=x.product
    LEFT JOIN ${INCOMING_SQL} i ON i.store=x.store AND i.product=x.product
    WHERE (? IS NULL OR x.store=?) AND (? IS NULL OR x.product=?)
    ORDER BY p.name,s.name,x.store,x.product`,
    filter.store ?? null,
    filter.store ?? null,
    filter.product ?? null,
    filter.product ?? null,
  );
}
