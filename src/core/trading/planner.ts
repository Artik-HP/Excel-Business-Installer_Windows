import { randomUUID } from "node:crypto";
import { Decimal } from "../table/decimal.js";
import { describeRule } from "../table/rules.js";
import { tradePredicate } from "./rules.js";
import { calendarDay } from "./dates.js";
import type {
  TradeTable,
  TradeCell,
  TradeMapping,
  TradeRecipe,
  TradePlan,
  TradeAnalysis,
} from "../../shared/trading.js";

/**
 * Excel хранит и показывает 15 значащих цифр: результат формулы 10.000000000000002 или
 * 0.30000000000000004 для него — просто 10 и 0,3. Без этого округления «шум» двойной точности
 * (вес в кг, остаток после вычитания) блокировал бы весь расчёт ошибкой «более 3 знаков».
 */
function excelPrecision(d: Decimal): Decimal {
  const digits = (d.n < 0n ? -d.n : d.n).toString().length;
  return digits > 15 ? d.round(d.s - (digits - 15)) : d;
}
export function units(
  value: TradeCell | undefined,
  field: string,
  blankNumbers: "zero" | "reject",
  signed = false,
): number {
  if (value === null || value === undefined || value === "") {
    if (blankNumbers === "zero") return 0;
    throw new Error(
      `Пустое количество «${field}». Исправьте данные или явно разрешите пустое как 0`,
    );
  }
  if (
    typeof value === "boolean" ||
    (typeof value === "string" && !value.trim())
  )
    throw new Error(`Некорректное количество «${field}»`);
  const parsed = Decimal.parse(String(value));
  const d = parsed && excelPrecision(parsed);
  if (!d || (!signed && d.isNegative()) || d.s > 3)
    throw new Error(
      `«${field}»: требуется ${signed ? "" : "неотрицательное "}число до 3 десятичных знаков; формулы сначала пересчитайте в Excel`,
    );
  const scaled = d.n * 10n ** BigInt(3 - d.s);
  if (scaled > 1_000_000_000_000n || scaled < -1_000_000_000_000n)
    throw new Error(`«${field}»: количество слишком большое`);
  return Number(scaled);
}
type Item = {
  sku: string;
  store: string;
  name: string;
  table: TradeTable;
  row: number;
  stockCol: number;
  stock: number;
  reserve: number;
  incoming: number;
  minimum: number;
  maximum: number | null;
  pack: number | null;
  sales: number | null;
  priority: number;
  weight: number;
  sent: number;
  received: number;
};
const text = (v: TradeCell | undefined) => (v == null ? "" : String(v).trim());
export const packSizesDiffer = (sizes: Iterable<number>) => new Set(sizes).size > 1;
export function inventory(
  tables: TradeTable[],
  mapping: TradeMapping,
  blankNumbers: "zero" | "reject",
  analytical = false,
) {
  const items: Item[] = [],
    seen = new Set<string>();
  for (const table of tables) {
    for (const field of Object.values(mapping).filter(Boolean))
      if (!table.headers.includes(field))
        throw new Error(
          `Лист «${table.sheet}»: нет столбца «${field}». Сопоставьте имена во всех выбранных таблицах`,
        );
    const col = (name: keyof TradeMapping) =>
      table.headers.indexOf(mapping[name] ?? "");
    for (let row = 0; row < table.rows.length; row++) {
      const values = table.rows[row],
        sku = text(values[col("sku")]),
        store = text(values[col("store")]);
      if (!sku || !store)
        throw new Error(
          `${table.sheet}, строка ${table.rowNumbers[row]}: пустой артикул или магазин`,
        );
      const key = JSON.stringify([sku, store]);
      if (seen.has(key))
        throw new Error(
          `Повторный остаток: «${sku}» / «${store}». Выберите один снимок или устраните дубликаты; остатки не суммируются автоматически`,
        );
      seen.add(key);
      const num = (field: keyof TradeMapping, fallback = 0) =>
        col(field) < 0
          ? fallback
          : units(
              values[col(field)],
              `${field}, ${sku}/${store}`,
              blankNumbers,
              analytical && (field === "stock" || field === "sales"),
            );
      const stock = num("stock"),
        reserve = num("reserve"),
        minimum = num("minimum"),
        maximum = col("maximum") < 0 ? null : num("maximum");
      const pack = col("pack") < 0 ? null : num("pack");
      if (!analytical && reserve > stock)
        throw new Error(`Резерв превышает остаток: ${sku}/${store}`);
      if (pack === 0)
        throw new Error(
          `Кратность упаковки должна быть положительной: ${sku}/${store}`,
        );
      if (maximum !== null && maximum < minimum)
        throw new Error(`Максимум меньше минимума: ${sku}/${store}`);
      items.push({
        sku,
        store,
        name: text(values[col("name")]),
        table,
        row,
        stockCol: col("stock"),
        stock,
        reserve,
        incoming: num("incoming"),
        minimum,
        maximum,
        pack,
        sales: col("sales") < 0 ? null : num("sales"),
        priority: num("priority", 1000),
        weight: num("weight", 1000),
        sent: 0,
        received: 0,
      });
    }
  }
  return items;
}

/** Capped largest remainder allocation. Integer arithmetic avoids double-spending rounding. */
export function allocate(
  total: number,
  caps: number[],
  weights: number[],
): number[] {
  if (
    !Number.isSafeInteger(total) ||
    total < 0 ||
    caps.length !== weights.length ||
    [...caps, ...weights].some((v) => !Number.isSafeInteger(v) || v < 0)
  )
    throw new Error("Некорректные параметры распределения");
  const result = caps.map(() => 0);
  let remaining = total;
  for (let pass = 0; remaining > 0 && pass <= caps.length; pass++) {
    const active = caps
      .map((cap, i) => i)
      .filter((i) => caps[i] > result[i] && weights[i] > 0);
    if (!active.length) break;
    const sum = active.reduce((n, i) => n + BigInt(weights[i]), 0n);
    const before = remaining;
    const exact = active.map((i) => ({
      i,
      numerator: BigInt(before) * BigInt(weights[i]),
    }));
    for (const { i, numerator } of exact) {
      const q = Math.min(caps[i] - result[i], Number(numerator / sum));
      result[i] += q;
      remaining -= q;
    }
    const order = exact
      .filter(({ i }) => result[i] < caps[i])
      .sort((a, b) => {
        const x = a.numerator % sum,
          y = b.numerator % sum;
        return x === y ? a.i - b.i : x > y ? -1 : 1;
      });
    for (const { i } of order) {
      if (!remaining) break;
      result[i]++;
      remaining--;
    }
    if (remaining === before) break;
  }
  return result;
}
const totalOf = (items: Item[], current = false) => {
  const sum = items.reduce(
    (n, i) => n + BigInt(i.stock + (current ? i.received - i.sent : 0)),
    0n,
  );
  if (sum > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("Суммарное количество превышает точность отчёта");
  return Number(sum);
};

export function simulate(
  tables: TradeTable[],
  recipe: TradeRecipe,
  revision: number,
): { plan: TradePlan; proposed: TradeTable[] } {
  const items = inventory(tables, recipe.mapping, recipe.blankNumbers),
    groups = new Map<string, Item[]>();
  for (const item of items) {
    const group = groups.get(item.sku) ?? [];
    group.push(item);
    groups.set(item.sku, group);
  }
  const before = totalOf(items),
    lines: TradePlan["lines"] = [],
    warnings = new Set<string>(tables.flatMap((t) => t.warnings));
  let matched = 0;
  if (recipe.blankNumbers === "zero")
    warnings.add(
      "Пустые числовые поля интерпретированы как 0 по выбранной настройке. Пробелы и ошибки не подменяются нулём.",
    );
  for (const rule of [...recipe.rules].sort(
    (a, b) => b.priority - a.priority,
  )) {
    if ((rule.mode === "sales" || rule.useDemand) && !recipe.mapping.sales)
      throw new Error(
        "Для распределения по продажам/покрытию сопоставьте продажи",
      );
    if (rule.mode === "percent" && !recipe.mapping.weight)
      throw new Error("Для процентного распределения сопоставьте вес/процент");
    if (rule.mode === "priority" && !recipe.mapping.priority)
      throw new Error("Для приоритета сопоставьте столбец приоритета");
    const sourcePredicates = new Map(
      tables.map((t) => [t.id, tradePredicate(rule.sourceFilter, t)]),
    );
    const targetPredicates = new Map(
      tables.map((t) => [t.id, tradePredicate(rule.targetFilter, t)]),
    );
    for (const group of groups.values()) {
      const packs = new Set(
        group.map((i) => i.pack ?? Math.round(rule.pack * 1000)),
      );
      if (packSizesDiffer(packs))
        throw new Error(`Разная кратность упаковки у артикула ${group[0].sku}`);
      const pack = [...packs][0];
      const sources = group.filter(
        (i) =>
          (!rule.sources.length || rule.sources.includes(i.store)) &&
          sourcePredicates.get(i.table.id)!(i.row),
      );
      for (const source of sources) {
        // Incoming stock is never re-exported in the same plan; this also prevents cycles.
        if (source.received) continue;
        const available = Math.floor(
          Math.max(
            0,
            source.stock -
              source.sent -
              source.reserve -
              Math.max(source.minimum, Math.round(rule.minimum * 1000)),
          ) / pack,
        );
        if (!available) continue;
        matched++;
        const targets = group.filter(
          (i) =>
            i !== source &&
            !i.sent &&
            (!rule.targets.length || rule.targets.includes(i.store)) &&
            targetPredicates.get(i.table.id)!(i.row),
        );
        const caps = targets.map((i) => {
          const current = i.stock + i.received - i.sent;
          const demand = rule.useDemand
            ? Number(
                (BigInt(i.sales ?? 0) * BigInt(rule.coverDays) +
                  BigInt(rule.periodDays - 1)) /
                  BigInt(rule.periodDays),
              )
            : Math.round(rule.targetStock * 1000);
          const target = Math.max(i.minimum, demand);
          const max = Math.min(
            i.maximum ?? Number.MAX_SAFE_INTEGER,
            rule.maximum === undefined
              ? Number.MAX_SAFE_INTEGER
              : Math.round(rule.maximum * 1000),
          );
          const room = Math.max(0, Math.min(target, max) - current);
          return Math.floor(
            Math.min(
              room,
              rule.mode === "fixed"
                ? Math.max(0, Math.round(rule.fixed * 1000) - i.received)
                : room,
            ) / pack,
          );
        });
        let assigned: number[];
        if (rule.mode === "priority") {
          assigned = targets.map(() => 0);
          let remaining = available;
          for (const { i } of targets
            .map((v, i) => ({ i, p: v.priority }))
            .sort((a, b) => b.p - a.p || a.i - b.i)) {
            const q = Math.min(remaining, caps[i]);
            assigned[i] = q;
            remaining -= q;
          }
        } else {
          const weights = targets.map((i, j) =>
            rule.mode === "sales"
              ? (i.sales ?? 0)
              : rule.mode === "percent"
                ? i.weight
                : rule.mode === "equal" || rule.mode === "fixed"
                  ? 1
                  : caps[j],
          );
          assigned = allocate(available, caps, weights);
        }
        assigned.forEach((units, j) => {
          const quantity = units * pack;
          if (!quantity) return;
          const target = targets[j],
            sourceBefore = source.stock - source.sent,
            targetBefore = target.stock + target.received;
          source.sent += quantity;
          target.received += quantity;
          if (
            source.sent >
            source.stock -
              source.reserve -
              Math.max(source.minimum, Math.round(rule.minimum * 1000))
          )
            throw new Error("Нарушен доступный остаток");
          lines.push({
            sku: source.sku,
            name: source.name || target.name,
            from: source.store,
            to: target.store,
            quantity: quantity / 1000,
            sourceBefore: sourceBefore / 1000,
            sourceAfter: (sourceBefore - quantity) / 1000,
            targetBefore: targetBefore / 1000,
            targetAfter: (targetBefore + quantity) / 1000,
            rule: rule.name,
            reason: `${rule.mode}; ${rule.sourceFilter ? describeRule(rule.sourceFilter) : "все товары источника"}; ${rule.targetFilter ? describeRule(rule.targetFilter) : "все товары назначения"}; упаковка ${pack / 1000}, резерв ${source.reserve / 1000}`,
          });
          if (lines.length > 100_000)
            throw new Error("План превышает 100 000 маршрутов; сузьте условия");
        });
      }
    }
  }
  const after = totalOf(items, true);
  if (before !== after) throw new Error("Нарушен баланс перемещения");
  const byRow = new Map(items.map((i) => [`${i.table.id}:${i.row}`, i]));
  const proposed = tables.map((t) => ({
    ...t,
    rows: t.rows.map((r, n) => {
      const item = byRow.get(`${t.id}:${n}`)!;
      if (!item.sent && !item.received) return r;
      const row = r.slice();
      row[item.stockCol] = (item.stock + item.received - item.sent) / 1000;
      return row;
    }),
  }));
  const quantity = lines.reduce(
    (n, l) => n + BigInt(Math.round(l.quantity * 1000)),
    0n,
  );
  if (quantity > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("Сумма маршрутов слишком велика");
  return {
    plan: {
      id: randomUUID(),
      revision,
      lines,
      before: before / 1000,
      after: after / 1000,
      quantity: Number(quantity) / 1000,
      matched,
      warnings: [...warnings],
    },
    proposed,
  };
}

export function analyze(
  tables: TradeTable[],
  mapping: TradeMapping,
  periodDays: number,
  coverDays: number,
  blankNumbers: "zero" | "reject",
  scope: TradeAnalysis["scope"] = "network",
  asOf?: string,
): TradeAnalysis {
  const items = inventory(tables, mapping, blankNumbers, true);
  if ((mapping.incomingDate || mapping.incomingReceived) && !mapping.incoming) throw new Error("Сначала сопоставьте ожидаемое поступление");
  const start = mapping.incomingDate ? calendarDay(asOf ?? "") : undefined;
  const receipts = new Map<string,{received:number;overdue:number;later:number}>();
  for(const item of items){
    const row=item.table.rows[item.row];
    const received=mapping.incomingReceived?units(row[item.table.headers.indexOf(mapping.incomingReceived)],`${item.table.sheet}, строка ${item.table.rowNumbers[item.row]}, ${mapping.incomingReceived}`,blankNumbers):0;
    if(received>item.incoming) throw new Error(`Получено больше ожидаемого: ${item.sku}/${item.store}`);
    let remaining=item.incoming-received,overdue=0,later=0;
    if(mapping.incomingDate&&remaining>0){
      const col=item.table.headers.indexOf(mapping.incomingDate),raw=row[col];
      const native=item.table.dateCells?.[`${item.table.rowNumbers[item.row]}:${col}`];
      const value=native&&native.text===raw?native.text.slice(0,10):String(raw??"");
      let due:number;
      try{due=calendarDay(value);}catch{throw new Error(`Некорректная дата поступления: ${item.table.sheet}, строка ${item.table.rowNumbers[item.row]}`);}
      if(due<start!){overdue=remaining;remaining=0;}else if(due>start!+coverDays){later=remaining;remaining=0;}
    }
    item.incoming=remaining;
    receipts.set(JSON.stringify([item.sku,item.store]),{received,overdue,later});
  }
  const anomalous = new Set(
    items.filter((i) => i.stock < 0 || (i.sales ?? 0) < 0).map((i) => i.sku),
  );
  const negativeRows = items.filter(
    (i) => i.stock < 0 || (i.sales ?? 0) < 0,
  ).length;
  const add = (a: number, b: number) => {
    const n = a + b;
    if (!Number.isSafeInteger(n))
      throw new Error("Сумма аналитики превышает точность");
    return n;
  };
  const stores = new Map<
    string,
    { store: string; stock: number; sales: number | null }
  >();
  const products = new Map<string, TradeAnalysis["products"][number]>();
  const constraints = new Map<string, { reserve: number; incoming: number; minimum: number; maximum: number | null; packs: Set<number>;received:number;overdue:number;later:number }>();
  const skuPacks = new Map<string, Set<number>>();
  for (const i of items) {
    const key = scope === "store" ? JSON.stringify([i.sku, i.store]) : i.sku;
    const limits = constraints.get(key) ?? { reserve: 0, incoming: 0, minimum: 0, maximum: 0, packs: new Set<number>(),received:0,overdue:0,later:0 };
    const receipt=receipts.get(JSON.stringify([i.sku,i.store]))!;
    limits.received=add(limits.received,receipt.received);limits.overdue=add(limits.overdue,receipt.overdue);limits.later=add(limits.later,receipt.later);
    limits.reserve = add(limits.reserve, i.reserve);
    limits.incoming = add(limits.incoming, i.incoming);
    limits.minimum = add(limits.minimum, i.minimum);
    limits.maximum = limits.maximum === null || i.maximum === null ? null : add(limits.maximum, i.maximum);
    if (i.pack !== null) limits.packs.add(i.pack);
    const packs = skuPacks.get(i.sku) ?? new Set<number>();
    if (i.pack !== null) packs.add(i.pack);
    skuPacks.set(i.sku, packs);
    if (packs.size > 1 || i.reserve > i.stock) anomalous.add(i.sku);
    constraints.set(key, limits);
    const store = stores.get(i.store) ?? {
      store: i.store,
      stock: 0,
      sales: mapping.sales ? 0 : null,
    };
    store.stock = add(store.stock, i.stock);
    if (store.sales !== null) store.sales = add(store.sales, i.sales ?? 0);
    stores.set(i.store, store);
    const p = products.get(key) ?? {
      sku: i.sku,
      name: i.name,
      ...(scope === "store" ? { store: i.store } : {}),
      stock: 0,
      sales: mapping.sales ? 0 : null,
      abc: null,
      days: null,
      demand: null,
      purchase: null,
      uncovered: null,
    };
    p.stock = add(p.stock, i.stock);
    if (p.sales !== null) p.sales = add(p.sales, i.sales ?? 0);
    products.set(key, p);
  }
  const rows = [...products.values()].sort(
    (a, b) => (b.sales ?? 0) - (a.sales ?? 0) || a.sku.localeCompare(b.sku) || (a.store ?? "").localeCompare(b.store ?? ""),
  );
  const total = rows.reduce((n, p) => add(n, Math.max(0, p.sales ?? 0)), 0);
  let cumulative = 0;
  for (const p of rows) {
    const limits = constraints.get(scope === "store" ? JSON.stringify([p.sku, p.store]) : p.sku)!;
    const available = p.stock - limits.reserve;
    const projected = add(available, limits.incoming);
    p.reserve = limits.reserve / 1000;
    p.available = available / 1000;
    p.incoming = limits.incoming / 1000;
    if(mapping.incomingDate||mapping.incomingReceived){p.incomingReceived=limits.received/1000;p.incomingOverdue=limits.overdue/1000;p.incomingLater=limits.later/1000;}
    p.projectedAvailable = projected / 1000;
    p.explanation = "Нет сопоставленных продаж: спрос и закупка не рассчитываются.";
    if (p.sales !== null) {
      p.explanation = "Прогноз не рассчитан: проверьте отрицательные значения, резервы и упаковки.";
      p.abc =
        total && p.sales >= 0
          ? cumulative / total < 0.8
            ? "A"
            : cumulative / total < 0.95
              ? "B"
              : "C"
          : null;
      cumulative += Math.max(0, p.sales);
      if (!anomalous.has(p.sku)) {
        p.days =
          p.sales > 0
            ? Math.round((available / p.sales) * periodDays * 10) / 10
            : null;
        const demand = Number(
          (BigInt(p.sales) * BigInt(coverDays) + BigInt(periodDays - 1)) /
            BigInt(periodDays),
        );
        if (!Number.isSafeInteger(demand))
          throw new Error("Прогноз превышает точность");
        p.demand = demand / 1000;
        const target = Math.max(demand, limits.minimum);
        const pack = limits.packs.values().next().value ?? 1;
        const need = BigInt(Math.max(0, add(target, -projected)));
        let purchase = ((need + BigInt(pack) - 1n) / BigInt(pack)) * BigInt(pack);
        let capped = false;
        if (limits.maximum !== null) {
          const room = BigInt(Math.max(0, add(limits.maximum, -add(p.stock, limits.incoming))));
          const cap = (room / BigInt(pack)) * BigInt(pack);
          if (purchase > cap) { purchase = cap; capped = true; }
        }
        if (!Number.isSafeInteger(Number(purchase))) throw new Error("Закупка превышает точность");
        p.purchase = Number(purchase) / 1000;
        p.uncovered = Number(need > purchase ? need - purchase : 0n) / 1000;
        p.explanation = `Продажи ${p.sales / 1000} / ${periodDays} × ${coverDays}; спрос ${p.demand}; остаток ${p.stock / 1000} − резерв ${p.reserve} = доступно ${p.available}; поступления ${p.incoming}, ожидается доступно ${p.projectedAvailable}; цель ${target / 1000}; потребность ${Number(need) / 1000}; упаковка ${pack / 1000}; закупка ${p.purchase}${limits.maximum === null ? "" : `; максимум остатка ${limits.maximum / 1000}`}; непокрытый дефицит ${p.uncovered}${capped ? "; закупка ограничена максимумом с учётом поступлений и целой упаковки" : ""}.`;
      }
      p.sales /= 1000;
    }
    p.stock /= 1000;
  }
  return {
    scope,
    records: items.length,
    stores: [...stores.values()].map((s) => ({
      ...s,
      stock: s.stock / 1000,
      sales: s.sales === null ? null : s.sales / 1000,
    })),
    products: rows,
    model: `${scope === "store" ? "Расчёт по каждому магазину; избыток другой точки не покрывает дефицит автоматически" : "Расчёт по сети; остатки выбранных точек объединены и не гарантируют наличие товара в нужном магазине"}. Средние продажи за ${periodDays} дней × ${coverDays} дней покрытия; доступный запас = остаток − резерв. Поступления добавляются к ожидаемому доступному запасу и занимают место в максимуме. Закупка учитывает минимум, упаковку и максимум физического остатка при их сопоставлении. Без сезонности. ABC по неотрицательным итогам ${scope === "store" ? "пар артикул/магазин" : "артикулов"} (80/95%).`,
    warnings: [
      ...tables.flatMap((t) => t.warnings),
      mapping.incomingDate
        ? `Поступления: учтён только неполученный остаток с ${asOf} по конец горизонта ${coverDays} дней включительно. Просроченное и более позднее исключено; полученное уже входит в физический остаток. Одна строка содержит одну агрегированную партию.`
        : mapping.incomingReceived
        ? "Учтён неполученный остаток поступления. Полученное уже должно входить в физический запас. Даты не сопоставлены: проверьте срок вручную."
        : mapping.incoming
        ? "Поступления заданы пользователем: включайте только подтверждённые количества в пределах дней покрытия, которые ещё не входят в текущий остаток. Даты и надёжность поставок не проверяются."
        : "Ожидаемые поступления не сопоставлены и считаются нулём. Перед заказом сверяйте незавершённые закупки.",
      ...(scope === "store" ? ["Расчёт по точкам не перераспределяет товары: перед закупкой проверьте возможность перемещения из других магазинов."] : []),
      ...(anomalous.size > 0 ? ["Для конфликтных упаковок и резерва сверх остатка рекомендации не рассчитываются."] : []),
      "Годовые итоги не содержат месячных наблюдений: XYZ, сезонность и месячная динамика не рассчитаны.",
      "Прибыль, маржа и выручка требуют отдельного сопоставления денежных показателей и здесь не вычисляются.",
      ...(negativeRows
        ? [
            `Отрицательные остатки или продажи: ${negativeRows} строк, ${anomalous.size} артикулов. Значения сохранены в итогах; прогноз, покрытие и закупка для этих артикулов не рассчитаны. Перемещения требуют исправления исходных расхождений.`,
          ]
        : []),
      ...(mapping.sales
        ? []
        : [
            "Продажи не сопоставлены: ABC, покрытие, спрос и закупка недоступны.",
          ]),
      ...(blankNumbers === "zero"
        ? ["Пустые числовые ячейки считаются нулём по явной настройке."]
        : []),
    ],
  };
}
