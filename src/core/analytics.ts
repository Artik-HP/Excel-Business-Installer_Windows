import type { Metrics, Period } from "../shared/contracts.js";
import { Database } from "./database.js";
import { availabilityRows } from "./availability.js";
import { MOVEMENT_TIME, RECEIPT_TIME_JOIN } from "./movement-time.js";

const PRICE_KINDS: Record<string, string> = {
  price: "Розничная",
  cost: "Закупочная",
  wholesale: "Оптовая",
  supplier: "Цена поставщика",
};

export class Analytics {
  constructor(public db: Database) {}
  private cached?: { db: Database; key: string; value: Metrics };
  /**
   * Показатели главного экрана. Каждое обращение к снимку (поиск по товарам, смена страницы) пересчитывало
   * их заново: на базе в 100 000 продаж это 2 секунды на каждое нажатие клавиши. Результат запоминается и
   * сбрасывается при любой записи в базу (`total_changes()` считает все изменения этого соединения,
   * включая триггеры) и при смене суток («сегодня»).
   */
  metrics(p: Period = {}): Metrics {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    const changes = this.db.one<{ n: number }>("SELECT total_changes() n")!.n;
    const key = JSON.stringify([changes, p.store ?? null, p.from ?? null, p.to ?? null, day.getTime()]);
    if (this.cached?.db === this.db && this.cached.key === key)
      return structuredClone(this.cached.value);
    const value = this.computeMetrics(p);
    this.cached = { db: this.db, key, value: structuredClone(value) };
    return value;
  }
  private computeMetrics(p: Period): Metrics {
    const params = [
      p.store ?? null,
      p.store ?? null,
      p.from ?? "0000",
      p.to ?? "9999",
    ];
    const where =
      "(? IS NULL OR d.store=?) AND d.created>=? AND d.created<=? AND d.kind IN ('sale','return')";
    const m = this.db.one<{
      revenue: number;
      cost: number;
      sales: number;
      returns: number;
      discounts: number;
      refunds: number;
    }>(
      `SELECT COALESCE(SUM(CASE WHEN kind='sale' THEN total ELSE -total END),0) revenue,COALESCE(SUM(CASE WHEN kind='sale' THEN cost ELSE -cost END),0) cost,COUNT(CASE WHEN kind='sale' THEN 1 END) sales,COUNT(CASE WHEN kind='return' THEN 1 END) returns,COALESCE(SUM(CASE WHEN kind='sale' THEN discount ELSE -discount END),0) discounts,COALESCE(SUM(CASE WHEN kind='return' THEN total ELSE 0 END),0) refunds FROM documents d WHERE ${where}`,
      ...params,
    )!;
    const stock = this.db.one<{ inventory: number; inventoryValue: number }>(
      `SELECT COALESCE(SUM(qty),0) inventory,COALESCE(SUM(value),0) inventoryValue FROM balances WHERE (? IS NULL OR store=?)`,
      p.store ?? null,
      p.store ?? null,
    )!;
    const low = this.db.one<{ n: number }>(
      `SELECT COUNT(*) n FROM products p CROSS JOIN stores s LEFT JOIN balances b ON b.product=p.id AND b.store=s.id WHERE p.active=1 AND s.active=1 AND (? IS NULL OR s.id=?) AND COALESCE(b.qty,0)<=p.minimum`,
      p.store ?? null,
      p.store ?? null,
    )!.n;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    // Свёртка позиций по товарам — самый дорогой запрос расчёта (все позиции × документы периода: на 100 000 продаж
    // около 1,4 с). Раньше то же соединение выполнялось дважды, для «топ-10» и для «категорий», и ещё соединялось с
    // товарами на каждую позицию. Теперь свёртка одна, а имена и категории берутся у уже свёрнутых товаров.
    const perProduct = this.db.all<{ product: string; qty: number; revenue: number }>(
      `SELECT l.product product,SUM(CASE WHEN d.kind='sale' THEN l.qty ELSE -l.qty END) qty,SUM(CASE WHEN d.kind='sale' THEN l.amount ELSE -l.amount END) revenue FROM lines l JOIN documents d ON d.id=l.document WHERE ${where} GROUP BY l.product`,
      ...params,
    );
    const catalog = new Map(
      this.db
        .all<{ id: string; name: string; category: string | null }>(
          "SELECT id,name,category FROM products",
        )
        .map((p) => [p.id, p]),
    );
    // Равная выручка упорядочивается по названию: порядок строк не зависит от плана запроса.
    const byName = (a: { name: string }, b: { name: string }) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    const top = perProduct
      .map((r) => ({ name: catalog.get(r.product)!.name, qty: r.qty, revenue: r.revenue }))
      .sort((a, b) => b.revenue - a.revenue || byName(a, b))
      .slice(0, 10);
    // Категория NULL и пустая категория — разные группы (как при группировке в SQL); NULL показывается как «—».
    const categoryRevenue = new Map<string | null, number>();
    for (const r of perProduct) {
      const category = catalog.get(r.product)!.category;
      categoryRevenue.set(category, (categoryRevenue.get(category) ?? 0) + r.revenue);
    }
    const categories = [...categoryRevenue]
      .map(([category, revenue]) => ({ name: category ?? "—", revenue }))
      .sort((a, b) => b.revenue - a.revenue || byName(a, b));
    return {
      inventoryByUnit: this.db.all(
        `SELECT p.unit,SUM(b.qty) qty FROM balances b JOIN products p ON p.id=b.product WHERE (? IS NULL OR b.store=?) GROUP BY p.unit`,
        p.store ?? null,
        p.store ?? null,
      ),
      ...m,
      ...stock,
      grossProfit: m.revenue - m.cost,
      average: m.sales ? Math.round((m.revenue + m.refunds) / m.sales) : 0,
      low,
      products: this.db.one<{ n: number }>(
        "SELECT COUNT(*) n FROM products WHERE active=1",
      )!.n,
      stores: this.db.one<{ n: number }>(
        "SELECT COUNT(*) n FROM stores WHERE active=1",
      )!.n,
      today: this.db.one<{ n: number }>(
        `SELECT COALESCE(SUM(CASE WHEN kind='sale' THEN total ELSE -total END),0) n FROM documents d WHERE kind IN('sale','return') AND created>=? AND (? IS NULL OR store=?)`,
        today.toISOString(),
        p.store ?? null,
        p.store ?? null,
      )!.n,
      daily: this.db.all(
        `SELECT date(d.created,'localtime') day,SUM(CASE WHEN kind='sale' THEN total ELSE -total END) revenue,SUM(CASE WHEN kind='sale' THEN total-cost ELSE cost-total END) profit FROM documents d WHERE ${where} GROUP BY day ORDER BY day`,
        ...params,
      ),
      byStore: this.db.all(
        `SELECT s.name,SUM(CASE WHEN d.kind='sale' THEN d.total ELSE -d.total END) revenue,SUM(CASE WHEN d.kind='sale' THEN d.total-d.cost ELSE d.cost-d.total END) profit FROM documents d JOIN stores s ON s.id=d.store WHERE ${where} GROUP BY s.id ORDER BY revenue DESC`,
        ...params,
      ),
      top,
      categories,
    };
  }
  report(
    kind: string,
    p: Period,
  ): { headers: string[]; rows: (string | number)[][] } {
    const store = p.store ?? null;
    const dates = [store, store, p.from ?? "0000", p.to ?? "9999"];
    if (kind === "catalog")
      return {
        headers: [
          "SKU",
          "Название",
          "Штрихкод",
          "Категория",
          "Единица",
          "Закупочная цена",
          "Розничная цена",
          "Минимум",
          "Активен",
          "Оптовая цена",
          "Производитель",
          "Максимальный запас",
          "Страховой запас",
          "Упаковка",
          "Срок годности (дней)",
          "Место хранения",
          "Изображение",
        ],
        rows: this.db
          .all<{
            sku: string;
            name: string;
            barcode: string;
            category: string;
            unit: string;
            cost: number;
            price: number;
            minimum: number;
            active: number;
            wholesale: number;
            manufacturer: string;
            maximum: number;
            safety: number;
            pack: number;
            shelfDays: number;
            location: string;
            image: string;
          }>("SELECT * FROM products ORDER BY storeflow_sortkey(name),name,id")
          .map((r) => [
            r.sku,
            r.name,
            r.barcode ?? "",
            r.category ?? "",
            r.unit,
            r.cost / 100,
            r.price / 100,
            r.minimum / 1000,
            r.active,
            r.wholesale / 100,
            r.manufacturer,
            r.maximum / 1000,
            r.safety / 1000,
            r.pack / 1000,
            r.shelfDays,
            r.location,
            r.image,
          ]),
      };
    if (kind === "availability")
      return {
        headers: [
          "Магазин",
          "SKU",
          "Товар",
          "Единица",
          "Остаток",
          "В резерве",
          "Доступно",
          "В пути",
          "Ожидается",
          "Прогноз",
        ],
        rows: availabilityRows(this.db, { store: p.store }).map((r) => [
          r.storeName,
          r.sku,
          r.name,
          r.unit,
          r.qty / 1000,
          r.reserved / 1000,
          r.available / 1000,
          r.incoming / 1000,
          r.expected / 1000,
          r.forecast / 1000,
        ]),
      };
    if (kind === "reservations")
      return {
        headers: [
          "Дата UTC",
          "Магазин",
          "SKU",
          "Товар",
          "Количество",
          "Покупатель",
          "Действует до",
          "Статус",
          "Примечание",
        ],
        rows: this.db
          .all<{
            created: string;
            store: string;
            sku: string;
            name: string;
            qty: number;
            customer: string;
            until: string | null;
            status: string;
            note: string;
          }>(
            `SELECT r.created,s.name store,p.sku,p.name,r.qty,r.customer,r.until,r.status,r.note FROM reservations r JOIN stores s ON s.id=r.store JOIN products p ON p.id=r.product WHERE (? IS NULL OR r.store=?) AND r.created>=? AND r.created<=? ORDER BY r.created`,
            ...dates,
          )
          .map((r) => [
            r.created,
            r.store,
            r.sku,
            r.name,
            r.qty / 1000,
            r.customer,
            r.until ?? "",
            r.status,
            r.note,
          ]),
      };
    if (["stock", "low", "unsold"].includes(kind)) {
      const extra =
        kind === "low"
          ? "AND COALESCE(b.qty,0)<=p.minimum"
          : kind === "unsold"
            ? `AND NOT EXISTS(SELECT 1 FROM lines l JOIN documents d ON d.id=l.document WHERE l.product=p.id AND d.kind='sale' AND d.store=s.id AND d.created>=? AND d.created<=?)`
            : "";
      const params: (string | null)[] = [store, store];
      if (kind === "unsold") params.push(p.from ?? "0000", p.to ?? "9999");
      const rows = this.db.all<{
        name: string;
        sku: string;
        store: string;
        qty: number;
        value: number;
        unit: string;
      }>(
        `SELECT p.name,p.sku,p.unit,s.name store,COALESCE(b.qty,0) qty,COALESCE(b.value,0) value FROM products p CROSS JOIN stores s LEFT JOIN balances b ON b.product=p.id AND b.store=s.id WHERE ${kind === "stock" ? "((p.active=1 AND s.active=1) OR b.qty>0 OR b.value>0)" : "p.active=1 AND s.active=1"} AND (? IS NULL OR s.id=?) ${extra} ORDER BY storeflow_sortkey(p.name),p.name,p.id,storeflow_sortkey(s.name),s.name,s.id`,
        ...params,
      );
      return {
        headers: ["Магазин", "SKU", "Товар", "Единица", "Остаток", "Стоимость"],
        rows: rows.map((r) => [
          r.store,
          r.sku,
          r.name,
          r.unit,
          r.qty / 1000,
          r.value / 100,
        ]),
      };
    }
    if (kind === "stores" || kind === "categories") {
      const m = this.metrics(p);
      const rows = kind === "stores" ? m.byStore : m.categories;
      return {
        headers: ["Название", "Выручка"],
        rows: rows.map((r) => [r.name, r.revenue / 100]),
      };
    }
    if (kind === "profit") {
      const m = this.metrics(p);
      return {
        headers: ["Дата (местное время)", "Выручка", "Валовая прибыль"],
        rows: m.daily.map((r) => [r.day, r.revenue / 100, r.profit / 100]),
      };
    }
    if (kind === "prices")
      return {
        headers: ["Дата UTC", "SKU", "Товар", "Вид цены", "Поставщик", "Было", "Стало"],
        rows: this.db
          .all<{
            created: string;
            sku: string;
            name: string;
            kind: string;
            supplier: string | null;
            oldValue: number;
            newValue: number;
          }>(
            "SELECT h.created,p.sku,p.name,h.kind,s.name supplier,h.oldValue,h.newValue FROM price_history h JOIN products p ON p.id=h.product LEFT JOIN suppliers s ON s.id=h.ref WHERE h.created>=? AND h.created<=? ORDER BY h.id",
            p.from ?? "0000",
            p.to ?? "9999",
          )
          .map((r) => [
            r.created,
            r.sku,
            r.name,
            PRICE_KINDS[r.kind] ?? r.kind,
            r.supplier ?? "",
            r.oldValue / 100,
            r.newValue / 100,
          ]),
      };
    if (kind === "movements") {
      const rows = this.db.all<{
        created: string;
        id: string;
        kind: string;
        store: string;
        sku: string;
        name: string;
        qty: number;
        value: number;
      }>(
        `SELECT * FROM (SELECT m.id seq,${MOVEMENT_TIME} created,d.id,d.kind,s.name store,p.sku,p.name,m.qty,m.value FROM movements m JOIN documents d ON d.id=m.document JOIN products p ON p.id=m.product JOIN stores s ON s.id=m.store ${RECEIPT_TIME_JOIN} WHERE (? IS NULL OR m.store=?)) WHERE created>=? AND created<=? ORDER BY seq`,
        ...dates,
      );
      return {
        headers: [
          "Дата UTC",
          "Документ",
          "Операция",
          "Магазин",
          "SKU",
          "Товар",
          "Движение количества",
          "Движение стоимости",
        ],
        rows: rows.map((r) => [
          r.created,
          r.id,
          r.kind,
          r.store,
          r.sku,
          r.name,
          r.qty / 1000,
          r.value / 100,
        ]),
      };
    }
    const kinds: Record<string, string> = {
      sales: "sale",
      returns: "return",
      receipts: "receipt",
      transfers: "transfer",
      adjustments: "adjustment",
    };
    const filter = kinds[kind];
    // Перемещение принадлежит двум точкам: в отчёте выбранной точки видны и отправленные, и ожидаемые ею товары.
    const transfers = kind === "transfers";
    const rows = this.db.all<{
      created: string;
      id: string;
      kind: string;
      store: string;
      target: string | null;
      sku: string;
      name: string;
      qty: number;
      amount: number;
      cost: number;
      status: string;
    }>(
      `SELECT d.created,d.id,d.kind,s.name store,t.name target,p.sku,p.name,l.qty,l.amount,l.cost,d.status FROM lines l JOIN documents d ON d.id=l.document JOIN products p ON p.id=l.product JOIN stores s ON s.id=d.store LEFT JOIN stores t ON t.id=d.target WHERE (? IS NULL OR d.store=? OR d.target=?) AND d.created>=? AND d.created<=? ${filter ? "AND d.kind=?" : ""} ORDER BY d.created,d.id,storeflow_sortkey(p.name),p.sku`,
      dates[0],
      dates[1],
      dates[1],
      dates[2],
      dates[3],
      ...(filter ? [filter] : []),
    );
    return {
      headers: [
        "Дата UTC",
        "Документ",
        "Операция",
        "Магазин",
        "SKU",
        "Товар",
        "Количество",
        "Сумма",
        "Себестоимость",
        "Статус",
        ...(transfers ? ["Получатель"] : []),
      ],
      rows: rows.map((r) => [
        r.created,
        r.id,
        r.kind,
        r.store,
        r.sku,
        r.name,
        r.qty / 1000,
        r.amount / 100,
        r.cost / 100,
        r.status,
        ...(transfers ? [r.target ?? ""] : []),
      ]),
    };
  }
}
