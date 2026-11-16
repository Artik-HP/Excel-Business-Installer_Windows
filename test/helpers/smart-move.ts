import type {
  Cell,
  ColumnDef,
  Dataset,
  SmartRow,
  StoreInfo,
} from "../../src/core/smart-move/dataset";
import { unitsText } from "../../src/core/smart-move/dataset";

/** Тысячные доли из штук. */
export const u = (n: number) => Math.round(n * 1000);

export const columns: ColumnDef[] = [
  { name: "Магазин", label: "Магазин", type: "text", aliases: ["Точка", "Торговая точка", "Склад", "Store"] },
  { name: "Артикул", label: "Артикул", type: "text", aliases: ["SKU", "Код товара"] },
  { name: "Название", label: "Название", type: "text", aliases: ["Товар", "Name"] },
  { name: "Категория", label: "Категория", type: "text", aliases: ["Category"] },
  { name: "Остаток", label: "Остаток", type: "qty", aliases: ["Stock"] },
  { name: "Резерв", label: "Резерв", type: "qty", aliases: [] },
  { name: "Продажи", label: "Продажи", type: "qty", aliases: ["Продано", "Реализация", "Sales"] },
  { name: "Приход", label: "Приход", type: "qty", aliases: ["Поступление", "Получено"] },
  { name: "Вес", label: "Вес", type: "qty", aliases: [] },
];

export type RowOpts = {
  name?: string;
  category?: string;
  stock?: number;
  reserved?: number;
  incoming?: number;
  sales?: number | null;
  receipt?: Cell;
  unit?: "pcs" | "kg" | "l";
  minimum?: number;
  maximum?: number | null;
  pack?: number | null;
  priority?: number | null;
  weight?: number | null;
  extra?: Record<string, Cell>;
};

export function row(store: string, sku: string, o: RowOpts = {}): SmartRow {
  const stock = u(o.stock ?? 0);
  const sales = o.sales === undefined ? 0 : o.sales === null ? null : u(o.sales);
  const reserved = u(o.reserved ?? 0);
  return {
    store,
    sku,
    name: o.name ?? "Товар " + sku,
    unit: o.unit ?? "pcs",
    product: "p-" + sku,
    stock,
    reserved,
    incoming: u(o.incoming ?? 0),
    sales,
    minimum: u(o.minimum ?? 0),
    maximum: o.maximum == null ? null : u(o.maximum),
    pack: o.pack == null ? null : u(o.pack),
    priority: o.priority ?? null,
    weight: o.weight ?? null,
    cells: {
      Магазин: store,
      Артикул: sku,
      Название: o.name ?? "Товар " + sku,
      Категория: o.category ?? "",
      Остаток: unitsText(stock),
      Резерв: unitsText(reserved),
      Продажи: sales === null ? null : unitsText(sales),
      Приход: o.receipt === undefined ? null : o.receipt,
      ...(o.extra ?? {}),
    },
  };
}

export function stores(...names: string[]): StoreInfo[] {
  return names.map((n) => ({ key: n, name: n, salesKnown: true }));
}

export function dataset(
  rows: SmartRow[],
  storeList: StoreInfo[],
  extra: Partial<Dataset> = {},
): Dataset {
  return {
    columns,
    stores: storeList,
    rows,
    periodDays: 30,
    candidates: "allStores",
    synthesize: (store, like) => ({
      ...row(store.key, like.sku, {
        name: like.name,
        category: String(like.cells["Категория"] ?? ""),
        unit: like.unit,
        sales: store.salesKnown ? 0 : null,
      }),
      product: like.product,
    }),
    ...extra,
  };
}

/** Детерминированный генератор для property-тестов. */
export function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
