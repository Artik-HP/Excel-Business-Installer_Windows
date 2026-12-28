import type { z } from "zod";
import type { actions } from "../shared/contracts.js";
import type {
  AbcClass,
  AbcRow,
  AbcXyzResult,
  DeadStockResult,
  DeadStockRow,
  FinancialResult,
  HeatmapResult,
  KpiCompare,
  KpiDelta,
  KpiSet,
  LowMarginRow,
  TurnoverResult,
  TurnoverRow,
  XyzClass,
} from "../shared/analysis.js";
import type { Database } from "./database.js";
import { localDay } from "./local-day.js";
import { MOVEMENT_TIME, RECEIPT_TIME_JOIN } from "./movement-time.js";

// Аналитические расчёты по продажам, остаткам и движениям. Только чтение. Деньги — копейки,
// количества — тысячные доли, проценты — сотые доли процента (целые), поэтому итоги точны.

type Period = { store?: string; from?: string; to?: string };
const args = (p: Period) => [
  p.store ?? null,
  p.store ?? null,
  p.from ?? "0000",
  p.to ?? "9999",
];
const SALES =
  "FROM lines l JOIN documents d ON d.id=l.document JOIN products p ON p.id=l.product WHERE d.kind IN ('sale','return') AND (? IS NULL OR d.store=?) AND d.created>=? AND d.created<=?";
const SIGN = "(CASE WHEN d.kind='sale' THEN 1 ELSE -1 END)";
const DAY = 24 * 3600 * 1000;
/** Отношение a/b в сотых долях процента; null, если b ≤ 0. */
const ratioBp = (a: number, b: number): number | null =>
  b > 0 ? Math.round((a / b) * 10000) : null;
const dayNumber = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY);
};

export class Analysis {
  constructor(public db: Database) {}

  // ---------- сравнение периодов ----------
  private kpi(p: Period): KpiSet {
    const m = this.db.one<{
      revenue: number;
      cost: number;
      sales: number;
      returns: number;
      discounts: number;
      refunds: number;
    }>(
      `SELECT COALESCE(SUM(CASE WHEN d.kind='sale' THEN d.total ELSE -d.total END),0) revenue,COALESCE(SUM(CASE WHEN d.kind='sale' THEN d.cost ELSE -d.cost END),0) cost,COUNT(CASE WHEN d.kind='sale' THEN 1 END) sales,COUNT(CASE WHEN d.kind='return' THEN 1 END) returns,COALESCE(SUM(CASE WHEN d.kind='sale' THEN d.discount ELSE -d.discount END),0) discounts,COALESCE(SUM(CASE WHEN d.kind='return' THEN d.total ELSE 0 END),0) refunds FROM documents d WHERE d.kind IN ('sale','return') AND (? IS NULL OR d.store=?) AND d.created>=? AND d.created<=?`,
      ...args(p),
    )!;
    const units = this.db.one<{ n: number }>(
      `SELECT COALESCE(SUM(${SIGN}*l.qty),0) n ${SALES}`,
      ...args(p),
    )!.n;
    const profit = m.revenue - m.cost;
    return {
      revenue: m.revenue,
      cost: m.cost,
      profit,
      marginBp: ratioBp(profit, m.revenue),
      sales: m.sales,
      returns: m.returns,
      average: m.sales ? Math.round((m.revenue + m.refunds) / m.sales) : 0,
      units,
      discounts: m.discounts,
    };
  }
  compare(p: Period): KpiCompare {
    const current = this.kpi(p);
    // Предыдущий период — такой же длины, заканчивается перед началом текущего.
    let previousRange: KpiCompare["previousRange"] = null;
    if (p.from) {
      const from = Date.parse(p.from);
      const to = p.to ? Date.parse(p.to) : Date.now();
      const length = Math.max(to - from, 1);
      const prevTo = from - 1;
      previousRange = {
        from: new Date(prevTo - length).toISOString(),
        to: new Date(prevTo).toISOString(),
      };
    }
    const previous = previousRange
      ? this.kpi({ store: p.store, ...previousRange })
      : null;
    let deltas: KpiCompare["deltas"] = null;
    if (previous) {
      const delta = (a: number | null, b: number | null): KpiDelta => {
        const x = a ?? 0;
        const y = b ?? 0;
        return {
          abs: x - y,
          percent:
            y !== 0 ? Math.round(((x - y) / Math.abs(y)) * 1000) / 10 : null,
        };
      };
      deltas = Object.fromEntries(
        (Object.keys(current) as (keyof KpiSet)[]).map((k) => [
          k,
          delta(current[k], previous[k]),
        ]),
      ) as NonNullable<KpiCompare["deltas"]>;
    }
    const stock = this.db.one<{ v: number }>(
      "SELECT COALESCE(SUM(value),0) v FROM balances WHERE (? IS NULL OR store=?)",
      p.store ?? null,
      p.store ?? null,
    )!.v;
    return {
      current,
      previous,
      deltas,
      range: { from: p.from ?? null, to: p.to ?? null },
      previousRange,
      inventoryValue: stock,
    };
  }

  // ---------- ABC / XYZ ----------
  abcXyz(input: z.output<typeof actions.abcXyz>): AbcXyzResult {
    const p: Period = input;
    const rows = this.db.all<{
      product: string;
      sku: string;
      name: string;
      category: string;
      qty: number;
      revenue: number;
      profit: number;
    }>(
      `SELECT p.id product,p.sku,p.name,COALESCE(p.category,'') category,SUM(${SIGN}*l.qty) qty,SUM(${SIGN}*l.amount) revenue,SUM(${SIGN}*(l.amount-l.cost)) profit ${SALES} GROUP BY p.id`,
      ...args(p),
    );
    const value = (r: (typeof rows)[number]) =>
      input.metric === "revenue"
        ? r.revenue
        : input.metric === "profit"
          ? r.profit
          : r.qty;
    rows.sort((a, b) => value(b) - value(a) || a.name.localeCompare(b.name));
    const total = rows.reduce((s, r) => s + Math.max(value(r), 0), 0);
    // XYZ: спрос по периодам (месяцы или 7-дневные окна) с нулями там, где продаж не было.
    const daily = this.db.all<{ product: string; day: string; qty: number }>(
      `SELECT p.id product,date(d.created,'localtime') day,SUM(${SIGN}*l.qty) qty ${SALES} GROUP BY p.id,day`,
      ...args(p),
    );
    let startDay = p.from ? localDay(new Date(p.from)) : "";
    const endDay = p.to ? localDay(new Date(p.to)) : localDay();
    if (!startDay)
      startDay = daily.reduce((m, r) => (!m || r.day < m ? r.day : m), "");
    const bucketOf = (day: string): number => {
      if (input.bucket === "week")
        return Math.floor((dayNumber(day) - dayNumber(startDay)) / 7);
      const [sy, sm] = startDay.split("-").map(Number);
      const [y, m] = day.split("-").map(Number);
      return (y - sy) * 12 + (m - sm);
    };
    const buckets = startDay ? Math.max(bucketOf(endDay), 0) + 1 : 0;
    const demand = new Map<string, number[]>();
    for (const r of daily) {
      const i = bucketOf(r.day);
      if (i < 0 || i >= buckets) continue;
      const v = demand.get(r.product) ?? new Array<number>(buckets).fill(0);
      v[i] += r.qty;
      demand.set(r.product, v);
    }
    const out: AbcRow[] = [];
    let cumulative = 0;
    const matrix = Object.fromEntries(
      (["A", "B", "C"] as AbcClass[]).map((c) => [
        c,
        { X: 0, Y: 0, Z: 0, "-": 0 },
      ]),
    ) as AbcXyzResult["matrix"];
    for (const r of rows) {
      const v = value(r);
      const before = cumulative;
      if (v > 0) cumulative += v;
      const shareBp = total > 0 && v > 0 ? Math.round((v / total) * 10000) : 0;
      const cumulativeBp =
        total > 0 ? Math.round((cumulative / total) * 10000) : 0;
      // Класс определяет доля накопленного итога ДО товара: первый товар, пересёкший порог, ещё в классе.
      const beforeShare = total > 0 ? (before / total) * 100 : 100;
      const abc: AbcClass =
        v <= 0 || beforeShare >= input.bShare
          ? "C"
          : beforeShare >= input.aShare
            ? "B"
            : "A";
      let cvBp: number | null = null;
      let xyz: XyzClass | null = null;
      const vector = demand.get(r.product);
      if (vector && buckets >= 3) {
        const mean = vector.reduce((s, x) => s + x, 0) / buckets;
        if (mean > 0) {
          const variance =
            vector.reduce((s, x) => s + (x - mean) ** 2, 0) / buckets;
          cvBp = Math.round((Math.sqrt(variance) / mean) * 10000);
          xyz =
            cvBp <= input.xCv * 100 ? "X" : cvBp <= input.yCv * 100 ? "Y" : "Z";
        }
      }
      matrix[abc][xyz ?? "-"]++;
      out.push({
        ...r,
        value: v,
        shareBp,
        cumulativeBp,
        abc,
        cvBp,
        xyz,
      });
    }
    return {
      metric: input.metric,
      rows: out.slice(0, input.limit),
      total,
      products: out.length,
      buckets,
      matrix,
      range: { from: p.from ?? null, to: p.to ?? null },
    };
  }

  // ---------- оборачиваемость ----------
  turnover(input: z.output<typeof actions.turnover>): TurnoverResult {
    const p: Period = input;
    const now = Date.now();
    const first = this.db.one<{ m: string | null }>(
      "SELECT MIN(created) m FROM documents",
    )?.m;
    const fromMs = p.from
      ? Date.parse(p.from)
      : first
        ? Date.parse(first)
        : now;
    const toMs = p.to ? Date.parse(p.to) : now;
    const periodDays = Math.max(Math.ceil((toMs - fromMs) / DAY), 1);
    const stock = this.db.all<{
      product: string;
      opening: number;
      closing: number;
    }>(
      // Товар перемещения лежит у получателя с приёмки, а не с отправки: иначе остаток на начало и конец расходился бы с журналом.
      `SELECT m.product,COALESCE(SUM(CASE WHEN ${MOVEMENT_TIME}<? THEN m.value ELSE 0 END),0) opening,COALESCE(SUM(CASE WHEN ${MOVEMENT_TIME}<=? THEN m.value ELSE 0 END),0) closing FROM movements m JOIN documents d ON d.id=m.document ${RECEIPT_TIME_JOIN} WHERE (? IS NULL OR m.store=?) GROUP BY m.product`,
      p.from ?? "0000",
      p.to ?? "9999",
      p.store ?? null,
      p.store ?? null,
    );
    const cogs = new Map(
      this.db
        .all<{ product: string; cogs: number }>(
          `SELECT p.id product,SUM(${SIGN}*l.cost) cogs ${SALES} GROUP BY p.id`,
          ...args(p),
        )
        .map((r) => [r.product, r.cogs] as const),
    );
    const meta = new Map(
      this.db
        .all<{ id: string; sku: string; name: string; category: string }>(
          "SELECT id,sku,name,COALESCE(category,'') category FROM products",
        )
        .map((r) => [r.id, r] as const),
    );
    const seen = new Set<string>();
    const rows: TurnoverRow[] = [];
    const push = (product: string, opening: number, closing: number) => {
      const c = cogs.get(product) ?? 0;
      const average = (opening + closing) / 2;
      if (c <= 0 && average <= 0) return;
      const m = meta.get(product);
      if (!m) return;
      const turns = average > 0 ? c / average : null;
      rows.push({
        product,
        sku: m.sku,
        name: m.name,
        category: m.category,
        openingValue: opening,
        closingValue: closing,
        averageValue: Math.round(average),
        cogs: c,
        turns: turns === null ? null : Math.round(turns * 100) / 100,
        daysOfStock:
          turns && turns > 0
            ? Math.round((periodDays / turns) * 10) / 10
            : null,
      });
    };
    for (const s of stock) {
      seen.add(s.product);
      push(s.product, s.opening, s.closing);
    }
    for (const product of cogs.keys())
      if (!seen.has(product)) push(product, 0, 0);
    rows.sort((a, b) => b.closingValue - a.closingValue || b.cogs - a.cogs);
    const opening = rows.reduce((s, r) => s + r.openingValue, 0);
    const closing = rows.reduce((s, r) => s + r.closingValue, 0);
    const totalCogs = rows.reduce((s, r) => s + r.cogs, 0);
    const average = (opening + closing) / 2;
    const turns = average > 0 ? totalCogs / average : null;
    return {
      rows: rows.slice(0, input.limit),
      periodDays,
      totals: {
        openingValue: opening,
        closingValue: closing,
        cogs: totalCogs,
        turns: turns === null ? null : Math.round(turns * 100) / 100,
        daysOfStock:
          turns && turns > 0
            ? Math.round((periodDays / turns) * 10) / 10
            : null,
      },
    };
  }

  // ---------- неликвид ----------
  deadStock(input: z.output<typeof actions.deadStock>): DeadStockResult {
    const store = input.store ?? null;
    const now = Date.now();
    const raw = this.db.all<{
      product: string;
      sku: string;
      name: string;
      category: string;
      qty: number;
      value: number;
      lastSale: string | null;
      lastMovement: string | null;
    }>(
      // Последние даты считаются одним проходом по строкам и движениям, а не подзапросом на каждый товар:
      // у движений нет индекса по одному товару, и подзапросы на базе в 5 000 товаров и 30 000 продаж
      // занимали около минуты.
      `WITH last_sale AS (
         SELECT l.product product,MAX(d.created) at FROM lines l JOIN documents d ON d.id=l.document
         WHERE d.kind='sale' AND (? IS NULL OR d.store=?) GROUP BY l.product),
       last_move AS (
         SELECT m.product product,MAX(${MOVEMENT_TIME}) at FROM movements m JOIN documents d ON d.id=m.document ${RECEIPT_TIME_JOIN}
         WHERE (? IS NULL OR m.store=?) GROUP BY m.product)
       SELECT p.id product,p.sku,p.name,COALESCE(p.category,'') category,b.qty,b.value,s.at lastSale,v.at lastMovement
       FROM products p
       JOIN (SELECT product,SUM(qty) qty,SUM(value) value FROM balances WHERE (? IS NULL OR store=?) GROUP BY product) b ON b.product=p.id
       LEFT JOIN last_sale s ON s.product=p.id
       LEFT JOIN last_move v ON v.product=p.id
       WHERE b.qty>0`,
      store,
      store,
      store,
      store,
      store,
      store,
    );
    const bucketOf = (days: number | null): DeadStockRow["bucket"] =>
      days === null
        ? "never"
        : days <= 30
          ? "30"
          : days <= 60
            ? "60"
            : days <= 90
              ? "90"
              : days <= 180
                ? "180"
                : "more";
    const byBucket = Object.fromEntries(
      (["30", "60", "90", "180", "more", "never"] as const).map((b) => [
        b,
        { count: 0, value: 0 },
      ]),
    ) as DeadStockResult["byBucket"];
    const rows: DeadStockRow[] = [];
    for (const r of raw) {
      const days = r.lastSale
        ? Math.floor((now - Date.parse(r.lastSale)) / DAY)
        : null;
      if (days !== null && days < input.days) continue;
      const bucket = bucketOf(days);
      byBucket[bucket].count++;
      byBucket[bucket].value += r.value;
      rows.push({ ...r, daysSinceSale: days, bucket });
    }
    rows.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
    return {
      rows: rows.slice(0, input.limit),
      totalValue: rows.reduce((s, r) => s + r.value, 0),
      byBucket,
    };
  }

  // ---------- низкая маржа ----------
  lowMargin(input: z.output<typeof actions.lowMargin>): LowMarginRow[] {
    const p: Period = input;
    if (input.basis === "catalog")
      return this.db
        .all<{
          product: string;
          sku: string;
          name: string;
          category: string;
          price: number;
          cost: number;
        }>(
          "SELECT id product,sku,name,COALESCE(category,'') category,price,cost FROM products WHERE active=1 AND price>0",
        )
        .map((r) => ({
          product: r.product,
          sku: r.sku,
          name: r.name,
          category: r.category,
          revenue: r.price,
          cost: r.cost,
          marginBp: ratioBp(r.price - r.cost, r.price),
          price: r.price,
          catalogCost: r.cost,
        }))
        .filter((r) => r.marginBp !== null && r.marginBp < input.thresholdBp)
        .sort((a, b) => (a.marginBp ?? 0) - (b.marginBp ?? 0))
        .slice(0, input.limit);
    return this.db
      .all<{
        product: string;
        sku: string;
        name: string;
        category: string;
        revenue: number;
        cost: number;
        price: number;
        catalogCost: number;
      }>(
        `SELECT p.id product,p.sku,p.name,COALESCE(p.category,'') category,SUM(${SIGN}*l.amount) revenue,SUM(${SIGN}*l.cost) cost,p.price,p.cost catalogCost ${SALES} GROUP BY p.id`,
        ...args(p),
      )
      .filter((r) => r.revenue > 0)
      .map((r) => ({ ...r, marginBp: ratioBp(r.revenue - r.cost, r.revenue) }))
      .filter((r) => r.marginBp !== null && r.marginBp < input.thresholdBp)
      .sort((a, b) => (a.marginBp ?? 0) - (b.marginBp ?? 0))
      .slice(0, input.limit);
  }

  // ---------- тепловая карта ----------
  heatmap(p: Period): HeatmapResult {
    const counts = Array.from({ length: 7 }, () =>
      new Array<number>(24).fill(0),
    );
    const revenue = Array.from({ length: 7 }, () =>
      new Array<number>(24).fill(0),
    );
    for (const r of this.db.all<{
      wd: number;
      hr: number;
      n: number;
      revenue: number;
    }>(
      `SELECT CAST(strftime('%w',d.created,'localtime') AS INTEGER) wd,CAST(strftime('%H',d.created,'localtime') AS INTEGER) hr,COUNT(*) n,SUM(d.total) revenue FROM documents d WHERE d.kind='sale' AND (? IS NULL OR d.store=?) AND d.created>=? AND d.created<=? GROUP BY wd,hr`,
      ...args(p),
    )) {
      counts[r.wd][r.hr] = r.n;
      revenue[r.wd][r.hr] = r.revenue;
    }
    return { counts, revenue, max: Math.max(0, ...counts.flat()) };
  }

  // ---------- финансовые срезы ----------
  financial(p: Period): FinancialResult {
    const store = p.store ?? null;
    const profitByCategory = this.db
      .all<{ name: string; revenue: number; cost: number }>(
        `SELECT COALESCE(p.category,'—') name,SUM(${SIGN}*l.amount) revenue,SUM(${SIGN}*l.cost) cost ${SALES} GROUP BY p.category ORDER BY revenue DESC`,
        ...args(p),
      )
      .map((r) => ({
        ...r,
        profit: r.revenue - r.cost,
        marginBp: ratioBp(r.revenue - r.cost, r.revenue),
      }));
    // Динамика цен: первое «было» и последнее «стало» за период, число изменений.
    const history = this.db.all<{
      product: string;
      sku: string;
      name: string;
      kind: string;
      oldValue: number;
      newValue: number;
    }>(
      `SELECT h.product,p.sku,p.name,h.kind,h.oldValue,h.newValue FROM price_history h JOIN products p ON p.id=h.product WHERE h.kind IN ('price','cost') AND h.created>=? AND h.created<=? ORDER BY h.id`,
      p.from ?? "0000",
      p.to ?? "9999",
    );
    const moves = new Map<string, FinancialResult["priceMoves"][number]>();
    for (const h of history) {
      const key = h.product + "|" + h.kind;
      const m = moves.get(key);
      if (!m)
        moves.set(key, {
          product: h.product,
          sku: h.sku,
          name: h.name,
          kind: h.kind,
          from: h.oldValue,
          to: h.newValue,
          percent: null,
          changes: 1,
        });
      else {
        m.to = h.newValue;
        m.changes++;
      }
    }
    const priceMoves = [...moves.values()]
      .map((m) => ({
        ...m,
        percent:
          m.from > 0
            ? Math.round(((m.to - m.from) / m.from) * 1000) / 10
            : null,
      }))
      .filter((m) => m.to !== m.from)
      .sort((a, b) => Math.abs(b.percent ?? 0) - Math.abs(a.percent ?? 0))
      .slice(0, 50);
    return {
      stockByCategory: this.db.all(
        "SELECT COALESCE(p.category,'—') name,SUM(b.value) value,SUM(b.qty) qty FROM balances b JOIN products p ON p.id=b.product WHERE (? IS NULL OR b.store=?) GROUP BY p.category HAVING SUM(b.value)>0 ORDER BY value DESC",
        store,
        store,
      ),
      stockByStore: this.db.all(
        "SELECT s.name name,SUM(b.value) value FROM balances b JOIN stores s ON s.id=b.store WHERE (? IS NULL OR b.store=?) GROUP BY s.id HAVING SUM(b.value)>0 ORDER BY value DESC",
        store,
        store,
      ),
      profitByCategory,
      priceMoves,
      purchases: this.db.all(
        `SELECT strftime('%Y-%m',po.created,'localtime') month,s.name supplier,SUM((pl.price*pl.qty+500)/1000) ordered,SUM((pl.price*pl.received+500)/1000) received,COUNT(DISTINCT po.id) orders FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase=po.id JOIN suppliers s ON s.id=po.supplier WHERE po.status NOT IN ('draft','cancelled') AND (? IS NULL OR po.store=?) AND po.created>=? AND po.created<=? GROUP BY month,po.supplier ORDER BY month DESC,ordered DESC`,
        store,
        store,
        p.from ?? "0000",
        p.to ?? "9999",
      ),
    };
  }
}
