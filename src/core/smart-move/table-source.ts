import { randomUUID } from "node:crypto";
import type { TradeCell, TradePlan, TradeTable } from "../../shared/trading.js";
import type {
  SmartMovePlan,
  SmartMoveSpec,
  SmartMoveTablePlan,
  SmartTableMapping,
} from "../../shared/smart-move.js";
import { roleOf, roleSynonyms, smartRoles, type SmartRole } from "../../shared/smart-synonyms.js";
import { units } from "../trading/planner.js";
import type { Cell, ColumnDef, Dataset, SmartRow, StoreInfo } from "./dataset.js";
import { t, type Lang } from "./strings.js";

// Адаптер Excel-таблиц: листы/файлы/строки общей таблицы → строки «магазин × товар» для движка.
// Любой столбец таблицы доступен в условиях под своим именем; роли (артикул, остаток, продажи…)
// задаются сопоставлением. Неизвестное не превращается в 0, формулы не изменяются.

export type TableRef = { table: TradeTable; row: number; stockCol: number };
export type TableBuild = {
  dataset: Dataset;
  refs: Map<string, TableRef>;
  excluded: SmartMoveTablePlan["excluded"];
};
export const refKey = (store: string, sku: string) => JSON.stringify([store, sku]);
const text = (v: TradeCell | undefined) => (v == null ? "" : String(v));

const mappedRoles = (m: SmartTableMapping): [SmartRole, string][] =>
  smartRoles
    .map((r) => [r, (m as Record<string, string | undefined>)[r]] as const)
    .filter((x): x is [SmartRole, string] => Boolean(x[1]));

export function buildTableDataset(
  tables: TradeTable[],
  m: SmartTableMapping,
  // periodDays — за сколько дней собраны продажи в таблице (задаёт пользователь в условии расчёта)
  options: { blank: "reject" | "zero"; lang: Lang; periodDays?: number },
): TableBuild {
  const { lang, blank } = options;
  const problems: string[] = [];
  const warnings: string[] = [];
  const excludedMap = new Map<string, { count: number; examples: string[] }>();
  const exclude = (reason: string, example: string) => {
    const e = excludedMap.get(reason) ?? { count: 0, examples: [] };
    e.count++;
    if (e.examples.length < 25) e.examples.push(example);
    excludedMap.set(reason, e);
  };
  if (m.storeFrom === "sheet" && new Set(tables.map((x) => x.sheet)).size !== tables.length)
    problems.push(t(lang, "t_dupSheet"));
  const roles = mappedRoles(m);
  for (const table of tables)
    for (const [, column] of roles)
      if (!table.headers.includes(column))
        problems.push(t(lang, "t_noColumn", { sheet: table.sheet, name: column }));

  // столбцы: все заголовки; синонимы ролей позволяют условию «Приход» найти столбец «Поступило»
  const columns = new Map<string, ColumnDef>();
  const rolesOfColumn = new Map<string, Set<SmartRole>>();
  for (const [role, column] of roles) {
    const set = rolesOfColumn.get(column) ?? new Set<SmartRole>();
    set.add(role);
    rolesOfColumn.set(column, set);
  }
  for (const table of tables)
    for (const header of table.headers) {
      if (!header || columns.has(header)) continue;
      const set = new Set(rolesOfColumn.get(header));
      const own = roleOf(header);
      if (own) set.add(own);
      const aliases = [...set].flatMap((r) => roleSynonyms[r]).filter((a) => a !== header.toLowerCase());
      columns.set(header, { name: header, label: header, type: "text", aliases });
    }
  if (m.storeFrom !== "column" && !columns.has("Магазин"))
    columns.set("Магазин", { name: "Магазин", label: "Магазин", type: "text", aliases: roleSynonyms.store });

  const rows: SmartRow[] = [];
  const refs = new Map<string, TableRef>();
  const stores = new Map<string, StoreInfo>();
  const fractional = new Set<string>();
  let salesFormula = 0,
    salesInvalid = 0;
  if (!problems.length)
    for (const table of tables) {
      const idx = (name?: string) => (name ? table.headers.indexOf(name) : -1);
      const skuCol = idx(m.sku),
        stockCol = idx(m.stock),
        storeCol = idx(m.store);
      const formulas = new Set(table.formulaCells);
      for (let r = 0; r < table.rows.length; r++) {
        const values = table.rows[r];
        const rowNo = table.rowNumbers[r];
        const where = `${table.sheet}, ${rowNo}`;
        const sku = text(values[skuCol]).trim();
        const store =
          m.storeFrom === "sheet"
            ? table.sheet
            : m.storeFrom === "file"
              ? table.file
              : text(values[storeCol]).trim();
        if (!sku) {
          exclude(t(lang, "e_noSku"), where);
          continue;
        }
        if (!store) {
          exclude(t(lang, "e_noStore"), `${where} (${sku})`);
          continue;
        }
        const tag = `${where}: ${sku} / ${store}`;
        // количество, которое можно прочитать как число: формула, пустое и ошибочное исключают строку
        const quantity = (column: string, required: boolean): number | null | undefined => {
          const col = idx(column);
          const raw = values[col];
          if (formulas.has(`${rowNo}:${col}`)) return undefined;
          if (raw === null || raw === undefined || (typeof raw === "string" && raw === "")) {
            if (blank === "zero") return 0;
            return required ? undefined : null;
          }
          try {
            return units(raw, `${column}, ${tag}`, "reject", false);
          } catch {
            return undefined;
          }
        };
        const stockRaw = values[stockCol];
        if (formulas.has(`${rowNo}:${stockCol}`)) {
          exclude(t(lang, "e_formula"), tag);
          continue;
        }
        if (typeof stockRaw === "number" && stockRaw < 0) {
          exclude(t(lang, "e_negative"), tag);
          continue;
        }
        const stock = quantity(m.stock, true);
        if (stock === undefined || stock === null) {
          const empty = stockRaw === null || stockRaw === undefined || stockRaw === "";
          exclude(t(lang, empty ? "e_blank" : "e_invalid", { column: m.stock }), tag);
          continue;
        }
        const need = (column: string | undefined): number | null | "bad" => {
          if (!column) return 0;
          const v = quantity(column, true);
          return v === undefined ? "bad" : v;
        };
        const reserve = need(m.reserve),
          incoming = need(m.incoming),
          minimum = need(m.minimum);
        const bad = [
          [reserve, m.reserve],
          [incoming, m.incoming],
          [minimum, m.minimum],
        ].find(([v]) => v === "bad");
        if (bad) {
          const raw = values[idx(bad[1] as string)];
          const empty = raw === null || raw === undefined || raw === "";
          exclude(t(lang, empty ? "e_blank" : "e_invalid", { column: bad[1] as string }), tag);
          continue;
        }
        const optional = (column: string | undefined) => (column ? quantity(column, false) : null);
        const maximum = optional(m.maximum) ?? null,
          pack = optional(m.pack) ?? null,
          priority = optional(m.priority) ?? null,
          weight = optional(m.weight) ?? null;
        let sales: number | null = null;
        if (m.sales) {
          const col = idx(m.sales);
          if (formulas.has(`${rowNo}:${col}`)) salesFormula++;
          else {
            const v = quantity(m.sales, false);
            if (v === undefined) salesInvalid++;
            else sales = v;
          }
        }
        const cells: Record<string, Cell> = {};
        table.headers.forEach((h, c) => {
          if (h) cells[h] = (values[c] ?? null) as Cell;
        });
        // виртуальный столбец «Магазин» (лист или файл) не затирает настоящий столбец с таким заголовком
        if (m.storeFrom !== "column" && !("Магазин" in cells)) cells["Магазин"] = store;
        const key = refKey(store, sku);
        if (refs.has(key)) {
          // дубликат пары: остатки не суммируются, пользователь выбирает один снимок
          problems.push(t(lang, "p_duplicateRow", { sku, store }));
          continue;
        }
        const quantities = [stock, reserve as number, incoming as number];
        if (quantities.some((q) => q % 1000 !== 0)) fractional.add(sku);
        stores.set(store, { key: store, name: store, salesKnown: Boolean(m.sales) });
        refs.set(key, { table, row: r, stockCol });
        rows.push({
          store,
          sku,
          name: m.name ? text(values[idx(m.name)]).trim() : "",
          unit: "pcs",
          product: null,
          stock,
          reserved: reserve as number,
          incoming: incoming as number,
          sales,
          minimum: minimum as number,
          maximum: maximum && maximum > 0 ? maximum : null,
          pack: pack && pack > 0 ? pack : null,
          priority,
          weight,
          cells,
        });
      }
    }
  // дробные количества → весовой товар: двигается любыми долями до тысячной
  for (const row of rows) if (fractional.has(row.sku)) row.unit = "kg";
  if (!problems.length && !rows.length) problems.push(t(lang, "t_noRows"));
  const excluded = [...excludedMap].map(([reason, v]) => ({ reason, ...v }));
  const total = excluded.reduce((n, e) => n + e.count, 0);
  if (total) warnings.push(t(lang, "w_excluded", { n: total }));
  if (salesFormula) warnings.push(t(lang, "w_salesFormula", { n: salesFormula }));
  if (salesInvalid) warnings.push(t(lang, "w_salesInvalid", { n: salesInvalid }));
  return {
    dataset: {
      columns: [...columns.values()],
      stores: [...stores.values()].sort((a, b) => (a.key < b.key ? -1 : 1)),
      rows,
      periodDays: options.periodDays ?? 30,
      candidates: "existing",
      problems,
      warnings,
    },
    refs,
    excluded,
  };
}

/** Рабочая копия таблиц с новыми остатками; ячейки с формулами не затрагиваются (строки с ними не участвуют). */
export function applyToTables(
  tables: TradeTable[],
  build: TableBuild,
  plan: SmartMovePlan,
): TradeTable[] {
  const delta = new Map<string, number>();
  for (const l of plan.lines) {
    delta.set(refKey(l.from, l.sku), (delta.get(refKey(l.from, l.sku)) ?? 0) - l.qty);
    delta.set(refKey(l.to, l.sku), (delta.get(refKey(l.to, l.sku)) ?? 0) + l.qty);
  }
  const result = tables.map((x) => ({ ...x, rows: x.rows.slice() }));
  const byId = new Map(result.map((x) => [x.id, x]));
  for (const [key, change] of delta) {
    const ref = build.refs.get(key);
    if (!ref) throw new Error("Нарушен инвариант: строка плана отсутствует в таблице");
    const target = byId.get(ref.table.id)!;
    const row = target.rows[ref.row].slice();
    const next = units(row[ref.stockCol], "stock", "reject") + change;
    if (next < 0) throw new Error("Нарушен инвариант: отрицательный остаток в таблице");
    row[ref.stockCol] = next / 1000;
    target.rows[ref.row] = row;
  }
  return result;
}

/** План в форме торгового модуля: его применяют и выгружают прежние действия сеанса. */
export function toTradePlan(
  plan: SmartMovePlan,
  spec: SmartMoveSpec,
  revision: number,
  build: TableBuild,
  lang: Lang,
): TradePlan {
  const rule = spec.name || t(lang, "n_default");
  const total = build.dataset.rows.reduce((n, r) => n + r.stock, 0);
  return {
    id: randomUUID(),
    revision,
    lines: plan.lines.map((l) => ({
      sku: l.sku,
      name: l.name,
      from: l.fromName,
      to: l.toName,
      quantity: l.qty / 1000,
      sourceBefore: l.sourceBefore / 1000,
      sourceAfter: l.sourceAfter / 1000,
      targetBefore: l.targetBefore / 1000,
      targetAfter: l.targetAfter / 1000,
      rule,
      reason: l.reason,
    })),
    before: total / 1000,
    after: total / 1000,
    quantity: plan.summary.quantity / 1000,
    matched: plan.summary.selectedRows,
    warnings: plan.warnings,
  };
}
