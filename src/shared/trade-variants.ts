import type { TradePlan } from "./trading.js";

export function compareTradePlans(previous: TradePlan, current: TradePlan) {
  if (previous.revision !== current.revision) throw new Error("Сравнивайте варианты одного снимка данных");
  const routes = new Map<string, { sku: string; from: string; to: string; before: number; after: number }>();
  for (const [plan, field] of [[previous, "before"], [current, "after"]] as const) {
    for (const line of plan.lines) {
      const key = JSON.stringify([line.sku, line.from, line.to]);
      const route = routes.get(key) ?? { sku: line.sku, from: line.from, to: line.to, before: 0, after: 0 };
      route[field] += Math.round(line.quantity * 1000);
      if (!Number.isSafeInteger(route[field])) throw new Error("Сумма перемещений превышает точность");
      routes.set(key, route);
    }
  }
  return [...routes.values()].filter((r) => r.before !== r.after).map((r) => ({ ...r, before: r.before / 1000, after: r.after / 1000 }));
}
