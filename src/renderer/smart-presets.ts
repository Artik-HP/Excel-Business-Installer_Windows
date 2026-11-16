import { emptyDraft, type Draft } from "./smart-draft";
import type { Key } from "./i18n";

// Готовые сценарии конструктора: заготовки правил, которые пользователь загружает и меняет. Это обычные
// черновики (то же, что сохраняют «Сценарии»), поэтому проходят ту же проверку и тот же предпросмотр.
export type SmartPreset = { id: string; label: Key; hint: Key; draft: Draft };

type Cond = { type: "cond"; field: string; op: "empty" | "gt" | "gte" | "lt" | "lte"; value?: string };
const cond = (field: string, op: Cond["op"], value?: string): Cond => ({
  type: "cond",
  field,
  op,
  ...(value === undefined ? {} : { value }),
});
const group = (...rules: Cond[]) => ({ type: "group" as const, op: "and" as const, rules });

export function smartPresets(stores: { id: string; kind?: "store" | "warehouse" }[]): SmartPreset[] {
  const warehouses = stores.filter((s) => s.kind === "warehouse").map((s) => s.id);
  const shops = stores.filter((s) => s.kind !== "warehouse").map((s) => s.id);
  const base = emptyDraft();
  return [
    {
      id: "noReceipt",
      label: "smPresetNoReceipt",
      hint: "smPresetNoReceiptHint",
      draft: {
        ...base,
        name: "Без прихода → где продаётся хуже всего",
        filter: group(cond("Приход", "empty"), cond("Остаток", "gt", "0")),
        preset: "lowestSales",
      },
    },
    {
      id: "slowToFast",
      label: "smPresetSlowToFast",
      hint: "smPresetSlowToFastHint",
      draft: {
        ...base,
        name: "Залежавшееся → туда, где продаётся",
        filter: group(cond("Продажи", "lt", "2"), cond("Остаток", "gt", "5")),
        targetFilter: group(cond("Продажи", "gte", "5")),
        keepMin: "2",
        preset: "highestSales",
      },
    },
    {
      id: "deadToWarehouse",
      label: "smPresetDeadToWarehouse",
      hint: "smPresetDeadToWarehouseHint",
      draft: {
        ...base,
        name: "Неходовое → на склад",
        sourceMode: warehouses.length ? "except" : "all",
        sources: warehouses,
        targetMode: warehouses.length ? "only" : "all",
        targets: warehouses,
        filter: group(cond("Дней без продаж", "gte", "60"), cond("Остаток", "gt", "0")),
        preset: "equal",
      },
    },
    {
      id: "refillFromWarehouse",
      label: "smPresetRefill",
      hint: "smPresetRefillHint",
      draft: {
        ...base,
        name: "Пополнить магазины со склада",
        sourceMode: warehouses.length ? "only" : "all",
        sources: warehouses,
        targetMode: shops.length && warehouses.length ? "only" : "all",
        targets: warehouses.length ? shops : [],
        targetStock: "10",
        preset: "largestDeficit",
      },
    },
    {
      id: "balance",
      label: "smPresetBalance",
      hint: "smPresetBalanceHint",
      draft: {
        ...base,
        name: "Выровнять сеть по прогнозу спроса",
        filter: group(cond("Остаток", "gt", "0")),
        preset: "forecastDemand",
        keepMin: "1",
        coverDays: "30",
      },
    },
  ];
}
