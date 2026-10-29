import type { Service } from "../service.js";
import type { RuleNode } from "../../shared/rules.js";
import {
  metricsOf,
  presetNames,
  type Metric,
  type SmartMoveCatalog,
  type SmartMoveField,
  type SmartMoveSpec,
} from "../../shared/smart-move.js";
import { INCOMING_SQL, RESERVED_SQL } from "../availability.js";
import { mulDiv } from "../numbers.js";
import {
  columnResolver,
  moneyText,
  unitsText,
  type Cell,
  type Dataset,
  type SmartRow,
  type StoreInfo,
} from "./dataset.js";

// Адаптер учёта: SQLite → строки «магазин × товар» для движка. Только чтение; продажи и приход
// считаются за период задания, отсутствие данных остаётся «неизвестно», а не нулём.

const f = (
  name: string,
  type: SmartMoveField["type"],
  aliases: string[],
): SmartMoveField => ({ name, label: name, type, aliases });

export const ledgerColumns: SmartMoveField[] = [
  f("Магазин", "text", ["Точка", "Торговая точка", "Склад", "Магазин/склад", "Store", "Shop", "Warehouse", "Філія", "Торгова точка"]),
  f("Артикул", "text", ["SKU", "Код товара", "Article", "Артикул товара", "Код товару"]),
  f("Штрихкод", "text", ["Barcode", "EAN", "Штрих-код", "ШК"]),
  f("Название", "text", ["Наименование", "Товар", "Name", "Назва", "Найменування", "Product"]),
  f("Категория", "text", ["Category", "Категорія", "Группа", "Група"]),
  f("Бренд", "text", ["Brand", "Марка"]),
  f("Производитель", "text", ["Manufacturer", "Виробник", "Изготовитель"]),
  f("Поставщик", "text", ["Supplier", "Vendor", "Постачальник"]),
  f("Единица", "text", ["Unit", "Ед. изм.", "Одиниця"]),
  f("Остаток", "qty", ["Количество", "Stock", "Qty", "Quantity", "Залишок", "Кількість"]),
  f("Резерв", "qty", ["Reserved", "Reserve", "Зарезервировано"]),
  f("Свободно", "qty", ["Доступно", "Available", "Free", "Вільно"]),
  f("В пути", "qty", ["Транзит", "In transit", "In-transit", "В дорозі"]),
  f("Ожидается", "qty", ["Ожидаемые поступления", "Expected", "Очікується", "Заказано"]),
  f("Прогноз остатка", "qty", ["Forecast", "Прогноз"]),
  f("Минимум", "qty", ["Минимальный остаток", "Minimum", "Min", "Мінімум"]),
  f("Максимум", "qty", ["Максимальный запас", "Maximum", "Max", "Максимум"]),
  f("Продажи", "qty", ["Продано", "Реализация", "Sales", "Sold", "Продажі", "Продаж"]),
  f("Скорость продаж", "qty", ["Продажи в день", "Sales per day", "Velocity", "Швидкість продажів"]),
  f("Приход", "qty", ["Поступление", "Получено", "Receipts", "Received", "Надходження", "Отримано"]),
  f("Расход", "qty", ["Списание", "Выбытие", "Outflow", "Витрата"]),
  f("Последний приход", "date", ["Дата поступления", "Дата прихода", "Last receipt", "Дата останнього надходження"]),
  f("Последняя продажа", "date", ["Дата последней продажи", "Last sale", "Дата останнього продажу"]),
  f("Дней без продаж", "days", ["Days without sales", "Дні без продажів", "Залежалость"]),
  f("Дней с прихода", "days", ["Days since receipt", "Дні з надходження"]),
  f("Закупка", "money", ["Себестоимость", "Закупочная цена", "Цена закупки", "Cost", "Собівартість", "Закупівельна ціна"]),
  f("Цена", "money", ["Цена продажи", "Розничная цена", "Price", "Ціна", "Роздрібна ціна"]),
  f("Наценка %", "percent", ["Наценка", "Markup", "Націнка"]),
  f("Маржа %", "percent", ["Маржа", "Маржинальность", "Margin", "Маржинальність"]),
  f("Стоимость остатка", "money", ["Сумма остатка", "Value", "Вартість залишку"]),
];

const pad = (n: number) => String(n).padStart(2, "0");
export const localDay = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayNumber = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
};

export function periodBounds(period: SmartMoveSpec["period"], now: Date) {
  let from: string, to: string;
  if ("days" in period) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (period.days - 1));
    from = localDay(start);
    to = localDay(now);
  } else ({ from, to } = period);
  return {
    from,
    to,
    days: dayNumber(to) - dayNumber(from) + 1,
    fromIso: new Date(from + "T00:00:00").toISOString(),
    toIso: new Date(to + "T23:59:59.999").toISOString(),
  };
}

function ruleFields(rule: RuleNode | undefined, out: Set<string>) {
  if (!rule) return;
  if (rule.type === "group") rule.rules.forEach((r) => ruleFields(r, out));
  else {
    out.add(rule.field);
    if (rule.valueField !== undefined) out.add(rule.valueField);
  }
}
function metricFields(metric: Metric, out: Set<string>) {
  if (typeof metric !== "string") out.add(metric.field);
}

type Product = {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  category: string;
  brand: string;
  manufacturer: string;
  unit: "pcs" | "kg" | "l";
  cost: number;
  price: number;
  minimum: number;
  maximum: number;
  pack: number;
  supplier: string;
};
type Pair = {
  stock: number;
  value: number;
  reserved: number;
  incoming: number;
  expected: number;
  sales: number | null;
  receipts: number | null;
  outflow: number | null;
  lastReceipt: string | null;
  lastSale: string | null;
  price: number | null;
};

export function buildLedgerDataset(
  svc: Service,
  spec: SmartMoveSpec,
  now = new Date(),
): Dataset {
  const db = svc.db;
  const window = periodBounds(spec.period, now);
  const resolve = columnResolver(ledgerColumns);
  const wanted = new Set<string>();
  ruleFields(spec.filter, wanted);
  ruleFields(spec.targetFilter, wanted);
  for (const m of metricsOf(spec.strategy)) metricFields(m, wanted);
  const used = new Set(
    [...wanted].map((w) => resolve(w)).filter((x): x is string => Boolean(x)),
  );
  const needs = (name: string) => used.has(name);

  const stores = db.all<{ id: string; name: string }>(
    "SELECT id,name FROM stores WHERE active=1 ORDER BY name,id",
  );
  const salesStores = new Set(
    db
      .all<{ store: string }>(
        "SELECT DISTINCT store FROM documents WHERE kind='sale' AND created>=? AND created<=?",
        window.fromIso,
        window.toIso,
      )
      .map((r) => r.store),
  );
  const storeInfos: StoreInfo[] = stores.map((s) => ({
    key: s.id,
    name: s.name,
    salesKnown: salesStores.has(s.id),
  }));
  const storeById = new Map(storeInfos.map((s) => [s.key, s]));

  const products = new Map(
    db
      .all<Product>(
        `SELECT p.id,p.sku,p.barcode,p.name,COALESCE(p.category,'') category,p.brand,p.manufacturer,p.unit,p.cost,p.price,p.minimum,p.maximum,p.pack,COALESCE(s.name,'') supplier
         FROM products p LEFT JOIN suppliers s ON s.id=p.supplier WHERE p.active=1`,
      )
      .map((p) => [p.id, p]),
  );

  const pairs = new Map<string, Pair>();
  const pair = (store: string, product: string) => {
    if (!storeById.has(store) || !products.has(product)) return null;
    const key = store + "|" + product;
    let p = pairs.get(key);
    if (!p)
      pairs.set(
        key,
        (p = {
          stock: 0,
          value: 0,
          reserved: 0,
          incoming: 0,
          expected: 0,
          sales: null,
          receipts: null,
          outflow: null,
          lastReceipt: null,
          lastSale: null,
          price: null,
        }),
      );
    return p;
  };
  for (const r of db.all<{ store: string; product: string; qty: number; value: number }>(
    "SELECT store,product,qty,value FROM balances WHERE qty>0",
  )) {
    const p = pair(r.store, r.product);
    if (p) {
      p.stock = r.qty;
      p.value = r.value;
    }
  }
  for (const r of db.all<{ store: string; product: string; qty: number }>(
    `SELECT store,product,qty FROM ${RESERVED_SQL}`,
  )) {
    const p = pair(r.store, r.product);
    if (p) p.reserved = r.qty;
  }
  for (const r of db.all<{ store: string; product: string; qty: number }>(
    `SELECT store,product,qty FROM ${INCOMING_SQL}`,
  )) {
    const p = pair(r.store, r.product);
    if (p) p.incoming = r.qty;
  }
  if (needs("Ожидается") || needs("Прогноз остатка"))
    for (const r of db.all<{ store: string; product: string; qty: number }>(
      `SELECT po.store store,pl.product product,SUM(pl.qty-pl.received) qty FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase=po.id WHERE po.status IN ('sent','partial') AND pl.qty>pl.received GROUP BY po.store,pl.product`,
    )) {
      const p = pair(r.store, r.product);
      if (p) p.expected = r.qty;
    }
  // продажи за вычетом возвратов, приход и расход за период
  for (const r of db.all<{ store: string; product: string; qty: number }>(
    `SELECT d.store store,l.product product,SUM(CASE d.kind WHEN 'sale' THEN l.qty ELSE -l.qty END) qty
     FROM documents d JOIN lines l ON l.document=d.id
     WHERE d.kind IN ('sale','return') AND d.created>=? AND d.created<=? GROUP BY d.store,l.product`,
    window.fromIso,
    window.toIso,
  )) {
    const p = pair(r.store, r.product);
    if (p) p.sales = Math.max(0, r.qty);
  }
  if (needs("Приход") || needs("Расход")) {
    for (const r of db.all<{ store: string; product: string; qty: number }>(
      `SELECT d.store store,l.product product,SUM(l.qty) qty FROM documents d JOIN lines l ON l.document=d.id
       WHERE d.kind='receipt' AND d.created>=? AND d.created<=? GROUP BY d.store,l.product`,
      window.fromIso,
      window.toIso,
    )) {
      const p = pair(r.store, r.product);
      if (p) p.receipts = r.qty;
    }
    for (const r of db.all<{ store: string; product: string; qty: number }>(
      `SELECT d.store store,l.product product,SUM(l.qty) qty FROM documents d JOIN lines l ON l.document=d.id
       WHERE d.kind IN ('writeoff','supplierReturn') AND d.created>=? AND d.created<=? GROUP BY d.store,l.product`,
      window.fromIso,
      window.toIso,
    )) {
      const p = pair(r.store, r.product);
      if (p) p.outflow = r.qty;
    }
  }
  const lastOf = (kind: string, assign: (p: Pair, day: string) => void) => {
    for (const r of db.all<{ store: string; product: string; at: string }>(
      `SELECT d.store store,l.product product,MAX(d.created) at FROM documents d JOIN lines l ON l.document=d.id WHERE d.kind=? GROUP BY d.store,l.product`,
      kind,
    )) {
      const p = pair(r.store, r.product);
      if (p) assign(p, localDay(new Date(r.at)));
    }
  };
  if (needs("Последний приход") || needs("Дней с прихода"))
    lastOf("receipt", (p, day) => (p.lastReceipt = day));
  if (needs("Последняя продажа") || needs("Дней без продаж"))
    lastOf("sale", (p, day) => (p.lastSale = day));
  if (needs("Цена") || needs("Наценка %") || needs("Маржа %"))
    for (const r of db.all<{ store: string; product: string; price: number }>(
      "SELECT store,product,price FROM store_prices WHERE store IS NOT NULL",
    )) {
      const p = pair(r.store, r.product);
      if (p) p.price = r.price;
    }

  const today = dayNumber(localDay(now));
  const c = spec.constraints;
  const build = (store: StoreInfo, product: Product, p: Pair | undefined): SmartRow => {
    const a: Pair = p ?? {
      stock: 0, value: 0, reserved: 0, incoming: 0, expected: 0, sales: null, receipts: null,
      outflow: null, lastReceipt: null, lastSale: null, price: null,
    };
    // Отсутствие строки продаж значит 0 только там, где у магазина вообще есть продажи за период.
    const sales = a.sales ?? (store.salesKnown ? 0 : null);
    const cells: Record<string, Cell> = {};
    const free = Math.max(0, a.stock - a.reserved);
    const cost = a.stock > 0 ? mulDiv(a.value, 1000, a.stock) : product.cost;
    const price = a.price ?? product.price;
    const set = (name: string, value: () => Cell) => {
      if (needs(name)) cells[name] = value();
    };
    set("Магазин", () => store.name);
    set("Артикул", () => product.sku);
    set("Штрихкод", () => product.barcode ?? "");
    set("Название", () => product.name);
    set("Категория", () => product.category);
    set("Бренд", () => product.brand);
    set("Производитель", () => product.manufacturer);
    set("Поставщик", () => product.supplier);
    set("Единица", () => product.unit);
    set("Остаток", () => unitsText(a.stock));
    set("Резерв", () => unitsText(a.reserved));
    set("Свободно", () => unitsText(free));
    set("В пути", () => unitsText(a.incoming));
    set("Ожидается", () => unitsText(a.expected));
    set("Прогноз остатка", () => unitsText(a.stock + a.incoming + a.expected - a.reserved));
    set("Минимум", () => unitsText(product.minimum));
    set("Максимум", () => (product.maximum > 0 ? unitsText(product.maximum) : null));
    set("Продажи", () => (sales === null ? null : unitsText(sales)));
    set("Скорость продаж", () =>
      sales === null ? null : unitsText(Math.round(sales / window.days)),
    );
    set("Приход", () => (a.receipts === null ? null : unitsText(a.receipts)));
    set("Расход", () => (a.outflow === null ? null : unitsText(a.outflow)));
    set("Последний приход", () => a.lastReceipt);
    set("Последняя продажа", () => a.lastSale);
    set("Дней без продаж", () => (a.lastSale ? today - dayNumber(a.lastSale) : null));
    set("Дней с прихода", () => (a.lastReceipt ? today - dayNumber(a.lastReceipt) : null));
    set("Закупка", () => moneyText(cost));
    set("Цена", () => moneyText(price));
    set("Наценка %", () =>
      cost > 0 ? moneyText(Math.round(((price - cost) * 10000) / cost)) : null,
    );
    set("Маржа %", () =>
      price > 0 ? moneyText(Math.round(((price - cost) * 10000) / price)) : null,
    );
    set("Стоимость остатка", () => moneyText(a.value));
    return {
      store: store.key,
      sku: product.sku,
      name: product.name,
      unit: product.unit,
      product: product.id,
      stock: a.stock,
      reserved: a.reserved,
      incoming: a.incoming,
      sales,
      minimum: c.respectProductMinimum ? product.minimum : 0,
      maximum: c.respectProductMaximum && product.maximum > 0 ? product.maximum : null,
      pack: c.respectProductPack && product.pack > 0 ? product.pack : null,
      priority: null,
      weight: null,
      cells,
    };
  };

  const rows: SmartRow[] = [];
  for (const [key, a] of pairs) {
    // Пара без остатка и движения не информативна: её заменит синтез получателя.
    const [store, product] = key.split("|");
    const hasInfo =
      a.stock > 0 || a.reserved > 0 || a.incoming > 0 || a.sales !== null || a.receipts !== null || a.expected > 0;
    if (!hasInfo) continue;
    rows.push(build(storeById.get(store)!, products.get(product)!, a));
  }
  rows.sort((x, y) => (x.store + x.sku < y.store + y.sku ? -1 : 1));
  const bySku = new Map([...products.values()].map((p) => [p.id, p]));
  return {
    columns: ledgerColumns,
    stores: storeInfos,
    rows,
    periodDays: window.days,
    candidates: "allStores",
    synthesize: (store, like) =>
      build(store, bySku.get(like.product ?? "")!, undefined),
  };
}

export function ledgerCatalog(svc: Service): SmartMoveCatalog {
  const db = svc.db;
  return {
    stores: db
      .all<{ id: string; name: string; active: number; kind: "store" | "warehouse" }>(
        "SELECT id,name,active,kind FROM stores ORDER BY active DESC,name,id",
      )
      .map((s) => ({ id: s.id, name: s.name, active: Boolean(s.active), kind: s.kind })),
    categories: db
      .all<{ category: string }>(
        "SELECT DISTINCT category FROM products WHERE active=1 AND category IS NOT NULL AND category<>'' ORDER BY category",
      )
      .map((r) => r.category),
    suppliers: db.all<{ id: string; name: string }>(
      "SELECT id,name FROM suppliers WHERE active=1 ORDER BY name",
    ),
    brands: db
      .all<{ brand: string }>(
        "SELECT DISTINCT brand FROM products WHERE active=1 AND brand<>'' ORDER BY brand",
      )
      .map((r) => r.brand),
    fields: ledgerColumns,
    presets: presetNames,
  };
}
