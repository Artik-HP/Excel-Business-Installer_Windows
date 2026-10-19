import type { TradeTable } from "../../shared/trading.js";
import type { RuleNode } from "../../shared/rules.js";
import { compileRule } from "../table/rules.js";

/**
 * Text of a cell for conditions. Numbers are shown with the 15 significant digits Excel keeps, so
 * a formula result such as 12.000000000000002 satisfies "= 12" exactly like the cell the user sees.
 */
const cellText = (v: TradeTable["rows"][number][number]) =>
  v === null
    ? ""
    : typeof v === "number" && Number.isFinite(v)
      ? String(Number(v.toPrecision(15)))
      : String(v);

/** A text view for the existing safe predicate engine, with original cell types attached. */
export function tradePredicate(rule: RuleNode | undefined, table: TradeTable) {
  if (!rule) return () => true;
  const rows = table.rows.map((row) => row.map(cellText));
  const native = new Map(rows.map((r, i) => [r, table.rows[i]]));
  const test = compileRule(rule, table.headers, {
    rows,
    native: (row, col) => native.get(row)?.[col],
  });
  return (index: number) => test(rows[index]);
}
