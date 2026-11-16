import type {
  TradeTable,
  TradeMapping,
  MonthHistory,
  TradeDemandResult,
} from "../../shared/trading.js";
import { inventory, units } from "./planner.js";

export function demandHistory(
  tables: TradeTable[],
  mapping: TradeMapping,
  history: MonthHistory,
  scope: "network" | "store",
  blanks: "zero" | "reject",
): TradeDemandResult {
  if (
    new Set(history.map((x) => x.month)).size !== history.length ||
    new Set(history.map((x) => x.column)).size !== history.length
  )
    throw new Error("Месяцы и столбцы истории не должны повторяться");
  const periods = [...history].sort((a, b) => a.month.localeCompare(b.month));
  // Reuse strict identity/duplicate/quantity validation of the stock snapshot.
  const items = inventory(tables, mapping, blanks, true);
  const vectors = new Map<
    string,
    { sku: string; store?: string; values: number[] }
  >();
  const columns = new Map(
    tables.map((table) => [
      table.id,
      periods.map((period) => {
        const index = table.headers.indexOf(period.column);
        if (index < 0)
          throw new Error(
            `Лист «${table.sheet}»: нет столбца «${period.column}»`,
          );
        return index;
      }),
    ]),
  );
  for (const item of items) {
    const key =
      scope === "store" ? JSON.stringify([item.sku, item.store]) : item.sku;
    const vector = vectors.get(key) ?? {
      sku: item.sku,
      ...(scope === "store" ? { store: item.store } : {}),
      values: periods.map(() => 0),
    };
    const cols = columns.get(item.table.id)!;
    for (let i = 0; i < periods.length; i++) {
      const count = units(
        item.table.rows[item.row][cols[i]],
        `${item.table.sheet}, строка ${item.table.rowNumbers[item.row]}, ${periods[i].column}`,
        blanks,
      );
      const next = vector.values[i] + count;
      if (!Number.isSafeInteger(next))
        throw new Error("Сумма аналитики превышает точность");
      vector.values[i] = next;
    }
    vectors.set(key, vector);
  }
  const indices = periods.map(
    (x) => Number(x.month.slice(0, 4)) * 12 + Number(x.month.slice(5)) - 1,
  );
  const continuous = indices.every((x, i) => !i || x === indices[i - 1] + 1);
  const products = [...vectors.values()].map((vector) => {
    const mean = vector.values.reduce(
      (sum, x) => sum + x / vector.values.length,
      0,
    );
    let cv: number | null = null,
      xyz: "X" | "Y" | "Z" | null = null,
      seasonality: number[] | null = null;
    if (vector.values.length >= 3 && mean > 0) {
      const variance = vector.values.reduce(
        (sum, x) => sum + ((x - mean) / mean) ** 2 / vector.values.length,
        0,
      );
      // Same rounded basis-point CV and default thresholds as Analytics.abcXyz.
      const bp = Math.round(Math.sqrt(variance) * 10000);
      cv = bp / 100;
      xyz = bp <= 1000 ? "X" : bp <= 2500 ? "Y" : "Z";
    }
    if (periods.length >= 24 && continuous && mean > 0) {
      const sums = Array<number>(12).fill(0),
        counts = Array<number>(12).fill(0);
      vector.values.forEach((x, i) => {
        const m = Number(periods[i].month.slice(5)) - 1;
        sums[m] += x;
        counts[m]++;
      });
      seasonality = sums.map(
        (x, m) => Math.round((x / counts[m] / mean) * 10000) / 10000,
      );
    }
    const reason =
      mean <= 0
        ? "Нет положительного среднего спроса"
        : periods.length < 3
          ? "Для XYZ нужны минимум три месяца"
          : !seasonality
            ? "Для сезонности нужны минимум 24 последовательных месяца"
            : "Сезонность описывает историю; рекомендации автоматически не меняются";
    return {
      sku: vector.sku,
      ...(vector.store ? { store: vector.store } : {}),
      xyz,
      cv,
      seasonality,
      reason,
    };
  });
  return {
    periods: periods.map((x) => x.month),
    products,
    model:
      "Месячные количества; CV = стандартное отклонение / среднее, минимум 3 месяца. X ≤ 10%, Y ≤ 25%, иначе Z. Сезонный индекс = среднее календарного месяца / общий месячный средний, минимум 24 последовательных месяца. В network сначала суммируются месячные количества магазинов. Классы и индексы описательные; спрос, закупка и складской учёт не меняются.",
  };
}
