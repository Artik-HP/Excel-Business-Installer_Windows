import { randomUUID } from "node:crypto";
import type {
  ReportCatalog,
  ReportColumn,
  ReportDataset,
  ReportDefinition,
  ReportResult,
  ReportView,
} from "../shared/analysis.js";
import { reportDefinition } from "../shared/analysis.js";
import type { Database } from "./database.js";
import { likePattern } from "./search-fold.js";
import { MOVEMENT_TIME, RECEIPT_TIME_JOIN } from "./movement-time.js";

// Конструктор отчётов. Поля, группировки и величины берутся ТОЛЬКО из белого списка ниже:
// пользовательский ввод никогда не попадает в SQL как текст (только значения параметров).
type Dim = { label: string; sql: string };
type Additive = { label: string; kind: ReportColumn["kind"]; sql: string };
type Ratio = {
  label: string;
  kind: ReportColumn["kind"];
  /** Числитель и знаменатель — ключи аддитивных величин; результат = num × scale / den. */
  num: string;
  den: string;
  scale: number;
};
type Measure = Additive | Ratio;
type Spec = {
  from: string;
  where: string;
  dims: Record<string, Dim>;
  measures: Record<string, Measure>;
  filters: {
    store?: string;
    supplier?: string;
    category?: string;
    search?: string;
    kind?: string;
    created?: string;
  };
};

const SIGN = "(CASE WHEN d.kind='sale' THEN 1 ELSE -1 END)";
const DAY_LOCAL = "date(d.created,'localtime')";
const PRODUCT_DIMS = {
  category: { label: "Категория", sql: "COALESCE(p.category,'—')" },
  brand: {
    label: "Бренд",
    sql: "CASE WHEN p.brand='' THEN '—' ELSE p.brand END",
  },
  supplier: { label: "Поставщик", sql: "COALESCE(sp.name,'—')" },
  product: { label: "Товар", sql: "p.name" },
  sku: { label: "Артикул", sql: "p.sku" },
};

const SPECS: Record<ReportDataset, Spec> = {
  sales: {
    from: "FROM lines l JOIN documents d ON d.id=l.document JOIN products p ON p.id=l.product JOIN stores s ON s.id=d.store LEFT JOIN suppliers sp ON sp.id=p.supplier",
    where: "d.kind IN ('sale','return')",
    dims: {
      day: { label: "День", sql: DAY_LOCAL },
      month: { label: "Месяц", sql: "strftime('%Y-%m',d.created,'localtime')" },
      weekday: {
        label: "День недели",
        sql: "strftime('%w',d.created,'localtime')",
      },
      hour: { label: "Час", sql: "strftime('%H',d.created,'localtime')" },
      store: { label: "Магазин", sql: "s.name" },
      kind: { label: "Операция", sql: "d.kind" },
      ...PRODUCT_DIMS,
    },
    measures: {
      qty: { label: "Количество", kind: "qty", sql: `SUM(${SIGN}*l.qty)` },
      revenue: {
        label: "Выручка",
        kind: "money",
        sql: `SUM(${SIGN}*l.amount)`,
      },
      cost: {
        label: "Себестоимость",
        kind: "money",
        sql: `SUM(${SIGN}*l.cost)`,
      },
      profit: {
        label: "Валовая прибыль",
        kind: "money",
        sql: `SUM(${SIGN}*(l.amount-l.cost))`,
      },
      discount: {
        label: "Скидки",
        kind: "money",
        sql: `SUM(${SIGN}*l.discount)`,
      },
      documents: {
        label: "Документов",
        kind: "count",
        sql: "COUNT(DISTINCT d.id)",
      },
      margin: {
        label: "Маржа, %",
        kind: "percent",
        num: "profit",
        den: "revenue",
        scale: 10000,
      },
      avgPrice: {
        label: "Средняя цена",
        kind: "money",
        num: "revenue",
        den: "qty",
        scale: 1000,
      },
    },
    filters: {
      store: "d.store=?",
      supplier: "p.supplier=?",
      category: "p.category=?",
      kind: "d.kind=?",
      created: "d.created",
    },
  },
  stock: {
    from: "FROM balances b JOIN products p ON p.id=b.product JOIN stores s ON s.id=b.store LEFT JOIN suppliers sp ON sp.id=p.supplier",
    where: "1=1",
    dims: {
      store: { label: "Магазин", sql: "s.name" },
      unit: { label: "Единица", sql: "p.unit" },
      ...PRODUCT_DIMS,
    },
    measures: {
      qty: { label: "Остаток", kind: "qty", sql: "SUM(b.qty)" },
      value: { label: "Стоимость остатка", kind: "money", sql: "SUM(b.value)" },
      products: {
        label: "Товаров",
        kind: "count",
        sql: "COUNT(DISTINCT b.product)",
      },
      avgCost: {
        label: "Средняя себестоимость",
        kind: "money",
        num: "value",
        den: "qty",
        scale: 1000,
      },
    },
    filters: {
      store: "b.store=?",
      supplier: "p.supplier=?",
      category: "p.category=?",
    },
  },
  movements: {
    // День приёмки перемещения, а не отправки — как в журнале движений (src/core/movement-time.ts).
    from: `FROM movements m JOIN documents d ON d.id=m.document JOIN products p ON p.id=m.product JOIN stores s ON s.id=m.store LEFT JOIN suppliers sp ON sp.id=p.supplier ${RECEIPT_TIME_JOIN}`,
    where: "1=1",
    dims: {
      day: { label: "День", sql: `date(${MOVEMENT_TIME},'localtime')` },
      month: { label: "Месяц", sql: `strftime('%Y-%m',${MOVEMENT_TIME},'localtime')` },
      store: { label: "Магазин", sql: "s.name" },
      kind: { label: "Операция", sql: "d.kind" },
      ...PRODUCT_DIMS,
    },
    measures: {
      qtyIn: {
        label: "Приход, кол-во",
        kind: "qty",
        sql: "SUM(CASE WHEN m.qty>0 THEN m.qty ELSE 0 END)",
      },
      qtyOut: {
        label: "Расход, кол-во",
        kind: "qty",
        sql: "SUM(CASE WHEN m.qty<0 THEN -m.qty ELSE 0 END)",
      },
      net: { label: "Изменение, кол-во", kind: "qty", sql: "SUM(m.qty)" },
      valueNet: {
        label: "Изменение, стоимость",
        kind: "money",
        sql: "SUM(m.value)",
      },
      movements: { label: "Движений", kind: "count", sql: "COUNT(*)" },
    },
    filters: {
      store: "m.store=?",
      supplier: "p.supplier=?",
      category: "p.category=?",
      kind: "d.kind=?",
      created: `(${MOVEMENT_TIME})`,
    },
  },
  purchases: {
    from: "FROM purchase_lines pl JOIN purchase_orders po ON po.id=pl.purchase JOIN products p ON p.id=pl.product JOIN stores s ON s.id=po.store JOIN suppliers sp ON sp.id=po.supplier",
    where: "po.status<>'draft'",
    dims: {
      // Местные день и месяц, как в наборе «продажи»: срез по UTC уносил ночные заказы в соседние сутки и месяцы.
      day: { label: "День", sql: "date(po.created,'localtime')" },
      month: {
        label: "Месяц",
        sql: "strftime('%Y-%m',po.created,'localtime')",
      },
      store: { label: "Магазин", sql: "s.name" },
      supplier: { label: "Поставщик", sql: "sp.name" },
      status: { label: "Статус", sql: "po.status" },
      number: { label: "Заказ", sql: "po.number" },
      category: PRODUCT_DIMS.category,
      brand: PRODUCT_DIMS.brand,
      product: PRODUCT_DIMS.product,
      sku: PRODUCT_DIMS.sku,
    },
    measures: {
      orderedQty: {
        label: "Заказано, кол-во",
        kind: "qty",
        sql: "SUM(pl.qty)",
      },
      orderedAmount: {
        label: "Заказано, сумма",
        kind: "money",
        sql: "SUM((pl.price*pl.qty+500)/1000)",
      },
      receivedQty: {
        label: "Принято, кол-во",
        kind: "qty",
        sql: "SUM(pl.received)",
      },
      receivedAmount: {
        label: "Принято, сумма",
        kind: "money",
        sql: "SUM((pl.price*pl.received+500)/1000)",
      },
      orders: {
        label: "Заказов",
        kind: "count",
        sql: "COUNT(DISTINCT po.id)",
      },
      fulfilment: {
        label: "Выполнение, %",
        kind: "percent",
        num: "receivedAmount",
        den: "orderedAmount",
        scale: 10000,
      },
    },
    filters: {
      store: "po.store=?",
      supplier: "po.supplier=?",
      category: "p.category=?",
      kind: "po.status=?",
      created: "po.created",
    },
  },
};
const isRatio = (m: Measure): m is Ratio => "num" in m;
/** Начало и конец местного дня в UTC (даты отчёта — местные). */
const dayStart = (day: string) => new Date(`${day}T00:00:00`).toISOString();
const dayEnd = (day: string) => new Date(`${day}T23:59:59.999`).toISOString();

export function reportCatalog(): ReportCatalog {
  return Object.fromEntries(
    (Object.keys(SPECS) as ReportDataset[]).map((k) => [
      k,
      {
        dimensions: Object.entries(SPECS[k].dims).map(([key, d]) => ({
          key,
          label: d.label,
        })),
        measures: Object.entries(SPECS[k].measures).map(([key, m]) => ({
          key,
          label: m.label,
          kind: m.kind,
        })),
      },
    ]),
  ) as ReportCatalog;
}

/** Проверка определения по белому списку; возвращает его же (с применёнными значениями по умолчанию). */
export function validateDefinition(input: unknown): ReportDefinition {
  const def = reportDefinition.parse(input);
  const spec = SPECS[def.dataset];
  for (const g of def.groupBy)
    if (!Object.hasOwn(spec.dims, g))
      throw new Error(`Недопустимая группировка отчёта: ${g}`);
  if (new Set(def.groupBy).size !== def.groupBy.length)
    throw new Error("Группировки не должны повторяться");
  for (const m of def.measures)
    if (!Object.hasOwn(spec.measures, m))
      throw new Error(`Недопустимая величина отчёта: ${m}`);
  if (new Set(def.measures).size !== def.measures.length)
    throw new Error("Величины не должны повторяться");
  if (
    def.sort &&
    !def.groupBy.includes(def.sort.by) &&
    !def.measures.includes(def.sort.by)
  )
    throw new Error("Сортировка возможна только по выбранным полям");
  if (def.filters.from && def.filters.to && def.filters.from > def.filters.to)
    throw new Error("Начало периода не может быть позже окончания");
  return def;
}

export class ReportBuilder {
  constructor(public db: Database) {}

  run(input: unknown): ReportResult {
    const def = validateDefinition(input);
    const spec = SPECS[def.dataset];
    // Условия отбора: только параметры, текст запроса собирается из белого списка.
    const where: string[] = [spec.where];
    const params: (string | number | null)[] = [];
    const f = def.filters;
    if (f.store && spec.filters.store) {
      where.push(spec.filters.store);
      params.push(f.store);
    }
    if (f.supplier && spec.filters.supplier) {
      where.push(spec.filters.supplier);
      params.push(f.supplier);
    }
    if (f.category && spec.filters.category) {
      where.push(spec.filters.category);
      params.push(f.category);
    }
    if (f.kind && spec.filters.kind) {
      where.push(spec.filters.kind);
      params.push(f.kind);
    }
    if (spec.filters.created) {
      if (f.from) {
        where.push(`${spec.filters.created}>=?`);
        params.push(dayStart(f.from));
      }
      if (f.to) {
        where.push(`${spec.filters.created}<=?`);
        params.push(dayEnd(f.to));
      }
    }
    if (f.search) {
      where.push(
        "(storeflow_fold(p.name) LIKE ? ESCAPE '\\' OR storeflow_fold(p.sku) LIKE ? ESCAPE '\\')",
      );
      params.push(likePattern(f.search), likePattern(f.search));
    }
    // Аддитивные величины: запрошенные + нужные для долей.
    const additive: string[] = [];
    const need = (key: string) => {
      const m = spec.measures[key];
      if (isRatio(m)) {
        need(m.num);
        need(m.den);
      } else if (!additive.includes(key)) additive.push(key);
    };
    def.measures.forEach(need);
    const dimensions = def.groupBy.map((g, i) => `${spec.dims[g].sql} AS g${i}`);
    const measures = additive.map((k, i) => `${(spec.measures[k] as Additive).sql} AS m${i}`);
    const base = `${spec.from} WHERE ${where.join(" AND ")}`;
    const groups = def.groupBy.map((_, i) => `g${i}`);
    const select = `SELECT 0 AS is_total,${[...dimensions, ...measures].join(",")} ${base}`;
    // Оба SELECT внутри одного запроса видят один снимок SQLite, даже если другое соединение пишет в это время.
    const query = groups.length
      ? `${select} GROUP BY ${groups.join(",")} UNION ALL
         SELECT 1,${[...groups.map(() => "NULL"), ...measures].join(",")} ${base}`
      : select;
    const compute = (row: Record<string, string | number | null>) => {
      const values = new Map<string, number>();
      additive.forEach((k, i) => values.set(k, Number(row[`m${i}`] ?? 0)));
      return def.measures.map((key) => {
        const m = spec.measures[key];
        if (!isRatio(m)) return values.get(key) ?? 0;
        const den = values.get(m.den) ?? 0;
        return den > 0
          ? Math.round(((values.get(m.num) ?? 0) * m.scale) / den)
          : null;
      });
    };
    const columns: ReportColumn[] = [
      ...def.groupBy.map((g): ReportColumn => ({
        key: g,
        kind: "dim",
        label: spec.dims[g].label,
      })),
      ...def.measures.map((m): ReportColumn => ({
        key: m,
        kind: spec.measures[m].kind,
        label: spec.measures[m].label,
      })),
    ];
    const sort =
      def.sort ??
      (def.groupBy.length
        ? { by: def.measures[0], dir: "desc" as const }
        : null);
    const index = sort ? columns.findIndex((c) => c.key === sort.by) : -1;
    const direction = sort?.dir === "asc" ? 1 : -1;
    type Entry = { row: (string | number | null)[]; ordinal: number };
    const compare = (a: Entry, b: Entry) => {
      const primary = (() => {
        if (!sort) return 0;
        const x = a.row[index], y = b.row[index];
        if (x === y) return 0;
        if (x === null) return 1;
        if (y === null) return -1;
        return typeof x === "number" && typeof y === "number"
          ? (x - y) * direction
          : String(x).localeCompare(String(y)) * direction;
      })();
      return primary || a.ordinal - b.ordinal;
    };
    // В памяти только лучшие limit строк; корень кучи — худшая из сохранённых.
    // Просматриваем все группы, поэтому поздняя крупная группа не теряется за старым cutoff.
    const heap: Entry[] = [];
    let totalRows = 0;
    let aggregateRow: Record<string, string | number | null> | undefined;
    for (const raw of this.db.iterate<Record<string, string | number | null>>(query, ...(groups.length ? [...params, ...params] : params))) {
      if (raw.is_total || !groups.length) aggregateRow = raw;
      if (raw.is_total) continue;
      const row = [...def.groupBy.map((_, i) => raw[`g${i}`] ?? "—"), ...compute(raw)];
      const entry = { row, ordinal: totalRows++ };
      if (heap.length < def.limit) {
        heap.push(entry);
        let child = heap.length - 1;
        while (child > 0) {
          const parent = (child - 1) >> 1;
          if (compare(heap[child], heap[parent]) <= 0) break;
          [heap[child], heap[parent]] = [heap[parent], heap[child]];
          child = parent;
        }
      } else if (compare(entry, heap[0]) < 0) {
        heap[0] = entry;
        let parent = 0;
        while (parent * 2 + 1 < heap.length) {
          let child = parent * 2 + 1;
          if (child + 1 < heap.length && compare(heap[child + 1], heap[child]) > 0) child++;
          if (compare(heap[child], heap[parent]) <= 0) break;
          [heap[child], heap[parent]] = [heap[parent], heap[child]];
          parent = child;
        }
      }
    }
    const rows = heap.sort(compare).map(entry => entry.row);
    const totals = [...def.groupBy.map(() => null), ...compute(aggregateRow ?? {})];
    return { columns, rows, totals, totalRows, truncated: totalRows > rows.length, definition: def };
  }

  // ---------- сохранённые представления ----------
  views(): ReportView[] {
    return this.db
      .all<{ id: string; name: string; definition: string; updated: string }>(
        "SELECT id,name,definition,updated FROM report_views ORDER BY storeflow_sortkey(name),name,id",
      )
      .flatMap((r) => {
        try {
          return [
            {
              id: r.id,
              name: r.name,
              updated: r.updated,
              definition: validateDefinition(JSON.parse(r.definition)),
            },
          ];
        } catch {
          return []; // устаревшее или повреждённое представление не ломает список
        }
      });
  }
  saveView(
    id: string | undefined,
    name: string,
    definition: unknown,
  ): ReportView[] {
    const def = validateDefinition(definition);
    const now = new Date().toISOString();
    const byName = this.db.one<{ id: string }>(
      "SELECT id FROM report_views WHERE name=?",
      name,
    );
    const key = id ?? byName?.id ?? randomUUID();
    this.db.transaction(() => {
      // Одно имя — одно представление: сохранение под существующим именем заменяет его.
      if (byName && byName.id !== key)
        this.db.run("DELETE FROM report_views WHERE id=?", byName.id);
      this.db.run(
        "INSERT INTO report_views(id,name,definition,created,updated) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,definition=excluded.definition,updated=excluded.updated",
        key,
        name,
        JSON.stringify(def),
        now,
        now,
      );
    });
    return this.views();
  }
  deleteView(id: string): ReportView[] {
    this.db.run("DELETE FROM report_views WHERE id=?", id);
    return this.views();
  }
}
