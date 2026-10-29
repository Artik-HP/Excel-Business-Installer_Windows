import type { Service } from "./service.js";
import { INCOMING_SQL, RESERVED_SQL } from "./availability.js";
import type { StoreCompareRow } from "../shared/analysis.js";

/**
 * Сравнение торговых точек: остатки, резервы, товар в пути, малые остатки и продажи за период
 * (продажи минус возвраты). Только чтение. Период по умолчанию — последние 30 суток.
 */
export function storeCompare(
  svc: Service,
  range: { from?: string; to?: string },
  now = new Date(),
): StoreCompareRow[] {
  const to = range.to ?? now.toISOString();
  const from = range.from ?? new Date(new Date(to).getTime() - 30 * 86_400_000).toISOString();
  const days = Math.max(1, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86_400_000));
  const db = svc.db;
  const rows = new Map<string, StoreCompareRow>(
    db
      .all<{ id: string; name: string; kind: "store" | "warehouse"; active: number }>(
        "SELECT id,name,kind,active FROM stores ORDER BY active DESC,storeflow_sortkey(name),name,id",
      )
      .map((s) => [
        s.id,
        {
          store: s.id,
          name: s.name,
          kind: s.kind,
          active: Boolean(s.active),
          positions: 0,
          stockQty: 0,
          stockValue: 0,
          reserved: 0,
          incoming: 0,
          low: 0,
          soldQty: 0,
          revenue: 0,
          profit: 0,
          turnoverDays: null,
        },
      ]),
  );
  for (const r of db.all<{ store: string; positions: number; qty: number; value: number }>(
    "SELECT b.store store,COUNT(*) positions,SUM(b.qty) qty,SUM(b.value) value FROM balances b JOIN products p ON p.id=b.product WHERE b.qty>0 AND p.active=1 GROUP BY b.store",
  )) {
    const row = rows.get(r.store);
    if (row) Object.assign(row, { positions: r.positions, stockQty: r.qty, stockValue: r.value });
  }
  for (const r of db.all<{ store: string; qty: number }>(`SELECT store,SUM(qty) qty FROM ${RESERVED_SQL} GROUP BY store`)) {
    const row = rows.get(r.store);
    if (row) row.reserved = r.qty;
  }
  for (const r of db.all<{ store: string; qty: number }>(`SELECT store,SUM(qty) qty FROM ${INCOMING_SQL} GROUP BY store`)) {
    const row = rows.get(r.store);
    if (row) row.incoming = r.qty;
  }
  // малый остаток: товар с минимумом, чей остаток в точке (нет строки остатка — это ноль) не выше минимума.
  // Считаем от обратного — по строкам остатков выше минимума, — чтобы не перебирать пары «точка × товар».
  const withMinimum =
    db.one<{ n: number }>("SELECT COUNT(*) n FROM products WHERE active=1 AND minimum>0")?.n ?? 0;
  const healthy = new Map(
    db
      .all<{ store: string; n: number }>(
        "SELECT b.store store,COUNT(*) n FROM balances b JOIN products p ON p.id=b.product WHERE p.active=1 AND p.minimum>0 AND b.qty>p.minimum GROUP BY b.store",
      )
      .map((r) => [r.store, r.n]),
  );
  for (const row of rows.values()) if (row.active) row.low = withMinimum - (healthy.get(row.store) ?? 0);
  for (const r of db.all<{ store: string; revenue: number; cost: number }>(
    "SELECT store,SUM(CASE kind WHEN 'sale' THEN total ELSE -total END) revenue,SUM(CASE kind WHEN 'sale' THEN cost ELSE -cost END) cost FROM documents WHERE kind IN ('sale','return') AND created>=? AND created<=? GROUP BY store",
    from,
    to,
  )) {
    const row = rows.get(r.store);
    if (row) Object.assign(row, { revenue: r.revenue, profit: r.revenue - r.cost });
  }
  for (const r of db.all<{ store: string; qty: number }>(
    "SELECT d.store store,SUM(CASE d.kind WHEN 'sale' THEN l.qty ELSE -l.qty END) qty FROM documents d JOIN lines l ON l.document=d.id WHERE d.kind IN ('sale','return') AND d.created>=? AND d.created<=? GROUP BY d.store",
    from,
    to,
  )) {
    const row = rows.get(r.store);
    if (row) row.soldQty = Math.max(0, r.qty);
  }
  for (const row of rows.values())
    // сколько суток хватит остатка при продажах периода; без продаж срок не определён
    row.turnoverDays = row.soldQty > 0 ? Math.round((row.stockQty / (row.soldQty / days)) * 10) / 10 : null;
  return [...rows.values()];
}
