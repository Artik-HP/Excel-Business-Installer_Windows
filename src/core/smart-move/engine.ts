import { createHash } from "node:crypto";
import { sortKey } from "../text-order.js";
import {
  SMART_MOVE_MAX_LINES,
  SMART_MOVE_VERSION,
  metricsOf,
  presetStrategy,
  smartMoveSpecSchema,
  type LeafStrategy,
  type Metric,
  type SkipCode,
  type SmartMoveLeftover,
  type SmartMoveLine,
  type SmartMovePlan,
  type SmartMoveSkip,
  type SmartMoveSpec,
  type SmartMoveSpecInput,
  type StoreScope,
} from "../../shared/smart-move.js";
import type { RuleNode } from "../../shared/rules.js";
import { compileRule } from "../table/rules.js";
import {
  cellText,
  columnResolver,
  resolveRule,
  UnknownColumnError,
  unitsText,
  type Cell,
  type Dataset,
  type SmartRow,
  type StoreInfo,
} from "./dataset.js";
import {
  NO_LIMIT,
  metricKey,
  orderLeaf,
  runLeaf,
  weightedUnits,
  type Cand,
} from "./allocate.js";
import { describeLeaf, describeSpec, lineReason, metricLabel } from "./explain.js";
import { localizeError } from "../../shared/error-i18n.js";
import { t, type Lang } from "./strings.js";

// Движок умных перемещений: чистая функция «данные + задание → план». Не читает базу и файлы,
// не использует время и случайность. Выполнение плана — отдельный шаг исполнителя.

const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
function lcm(values: number[]): number {
  let r = 1n;
  for (const v of values) {
    const b = BigInt(Math.max(1, v));
    r = (r / gcd(r, b)) * b;
    if (r > 1_000_000_000_000n) throw new Error("Кратность упаковки слишком велика");
  }
  return Number(r);
}
const unitStep = (unit: SmartRow["unit"]) => (unit === "pcs" ? 1000 : 1);
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
const EXAMPLES = 25;

class Skips {
  readonly map = new Map<SkipCode, SmartMoveSkip>();
  add(code: SkipCode, sku: string, store: string, detail: string, n = 1) {
    let s = this.map.get(code);
    if (!s) this.map.set(code, (s = { code, count: 0, examples: [] }));
    s.count += n;
    if (s.examples.length < EXAMPLES) s.examples.push({ sku, store, detail });
  }
}

function scopeSet(
  scope: StoreScope,
  stores: StoreInfo[],
  label: string,
  problems: string[],
  lang: Lang,
): Set<string> {
  const all = new Set(stores.map((s) => s.key));
  if (scope.mode === "all") return all;
  const unknown = scope.stores.filter((s) => !all.has(s));
  if (unknown.length)
    problems.push(t(lang, "p_unknownStore", { label, names: unknown.join(", ") }));
  const known = scope.stores.filter((s) => all.has(s));
  return scope.mode === "only"
    ? new Set(known)
    : new Set([...all].filter((s) => !known.includes(s)));
}

function numericCell(value: Cell | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value * 1000) : null;
  if (typeof value !== "string" || !value.trim()) return null;
  const n = Number(value.replace(/[\s ]/g, "").replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 1000) : null;
}

/** Проверка условий строки: правило компилируется один раз, строки проецируются по требованию. */
function makeTester(rule: RuleNode | undefined, ds: Dataset, label: string, lang: Lang) {
  if (!rule) return { test: () => true, error: null as string | null };
  const headers = ds.columns.map((c) => c.name);
  try {
    const canonical = resolveRule(rule, columnResolver(ds.columns), headers);
    const natives = new WeakMap<string[], unknown[]>();
    const project = (row: SmartRow) => {
      const text = headers.map((h) =>
        h in row.cells ? cellText(row.cells[h]) : (undefined as unknown as string),
      );
      natives.set(text, headers.map((h) => (h in row.cells ? row.cells[h] : undefined)));
      return text;
    };
    const needsRows = /"op":"(duplicate|unique)"/.test(JSON.stringify(canonical));
    const rows = needsRows ? ds.rows.map(project) : undefined;
    const test = compileRule(canonical, headers, {
      rows,
      native: (r, c) => natives.get(r)?.[c],
    });
    return { test: (row: SmartRow) => test(project(row)), error: null };
  } catch (e) {
    const message =
      e instanceof UnknownColumnError
        ? t(lang, "p_noColumn", {
            name: e.column,
            list: e.known.slice(0, 40).join(", ") + (e.known.length > 40 ? "…" : ""),
          })
        : localizeError(e instanceof Error ? e.message : String(e), lang);
    return { test: () => false, error: `${label}: ${message}` };
  }
}

/** `sortKey` дорогой (нормализация и разбор по символам): внутри одного расчёта ключ строки считается один раз. */
function cachedSortKey() {
  const cache = new Map<string, string>();
  return (value: string) => {
    let key = cache.get(value);
    if (key === undefined) {
      key = sortKey(value);
      cache.set(value, key);
    }
    return key;
  };
}

type SourceRow = { row: SmartRow; send: number };
type Ctx = {
  /** Ключ сортировки названий с запоминанием результата. */
  key: (value: string) => string;
  lang: Lang;
  spec: SmartMoveSpec;
  ds: Dataset;
  storeName: Map<string, string>;
  targetStores: Set<string>;
  targetTest: (row: SmartRow) => boolean;
  skips: Skips;
  warnings: Set<string>;
  problems: string[];
  missing: Map<string, Set<string>>;
  zeroed: Map<string, number>;
  priority: Map<string, number>;
  percent: Map<string, number>;
  lines: SmartMoveLine[];
  leftovers: SmartMoveLeftover[];
  running: Map<string, number>;
  rowKey: (store: string, sku: string) => string;
  parts: { share: number | null; leaf: LeafStrategy }[];
  used: Metric[];
  metricField: Map<string, string>;
  /** Магазины без остатка, но с продажами, которым выбранное правило ничего не дало (для рекомендации). */
  advice: Map<string, number>;
};

function resolveStrategy(spec: SmartMoveSpec) {
  const s = spec.strategy;
  const leaf = (x: { preset: Parameters<typeof presetStrategy>[0] } | LeafStrategy): LeafStrategy =>
    "preset" in x ? presetStrategy(x.preset) : x;
  if ("kind" in s && s.kind === "split")
    return s.parts.map((p) => ({ share: p.share as number | null, leaf: leaf(p.strategy) }));
  return [{ share: null, leaf: leaf(s as { preset: Parameters<typeof presetStrategy>[0] } | LeafStrategy) }];
}

function paramMap(
  source: Record<string, number> | undefined,
  stores: StoreInfo[],
  label: string,
  problems: string[],
  lang: Lang,
) {
  const map = new Map<string, number>();
  for (const [k, v] of Object.entries(source ?? {})) {
    const hit = stores.find((s) => s.key === k) ?? stores.find((s) => s.name === k);
    if (!hit) problems.push(t(lang, "p_unknownStore", { label, names: k }));
    else map.set(hit.key, v);
  }
  return map;
}

export function planSmartMove(
  ds: Dataset,
  input: SmartMoveSpecInput | SmartMoveSpec,
  options: { lang?: Lang } = {},
): SmartMovePlan {
  const lang = options.lang ?? "ru";
  const spec = smartMoveSpecSchema.parse(input);
  const problems: string[] = [...(ds.problems ?? [])];
  const warnings = new Set<string>(ds.warnings ?? []);
  const storeName = new Map(ds.stores.map((s) => [s.key, s.name]));
  const names = (k: string) => storeName.get(k) ?? k;
  const sources = scopeSet(spec.sources, ds.stores, t(lang, "lbl_from"), problems, lang);
  const targets = scopeSet(spec.targets, ds.stores, t(lang, "lbl_to"), problems, lang);
  if (!sources.size) problems.push(t(lang, "p_noSources"));
  if (!targets.size) problems.push(t(lang, "p_noTargets"));
  const filter = makeTester(spec.filter, ds, t(lang, "lbl_filter"), lang);
  const targetFilter = makeTester(spec.targetFilter, ds, t(lang, "lbl_targetFilter"), lang);
  if (filter.error) problems.push(filter.error);
  if (targetFilter.error) problems.push(targetFilter.error);
  const seen = new Set<string>();
  const rowKey = (store: string, sku: string) => JSON.stringify([store, sku]);
  for (const r of ds.rows) {
    const k = rowKey(r.store, r.sku);
    if (seen.has(k))
      problems.push(t(lang, "p_duplicateRow", { sku: r.sku, store: names(r.store) }));
    seen.add(k);
  }
  const resolveField = columnResolver(ds.columns);
  const metricField = new Map<string, string>();
  for (const m of metricsOf(spec.strategy))
    if (typeof m !== "string") {
      const hit = resolveField(m.field);
      if (hit) metricField.set(m.field, hit);
      else problems.push(t(lang, "p_strategyColumn", { name: m.field }));
    }
  const key = cachedSortKey();
  const ctx: Ctx = {
    key,
    lang,
    spec,
    ds,
    metricField,
    advice: new Map(),
    storeName,
    targetStores: targets,
    targetTest: targetFilter.test,
    skips: new Skips(),
    warnings,
    problems,
    missing: new Map(),
    zeroed: new Map(),
    priority: paramMap(spec.storeParams.priority, ds.stores, t(lang, "lbl_priorities"), problems, lang),
    percent: paramMap(spec.storeParams.percent, ds.stores, t(lang, "lbl_percents"), problems, lang),
    lines: [],
    leftovers: [],
    running: new Map(ds.rows.map((r) => [rowKey(r.store, r.sku), r.stock])),
    rowKey,
    parts: resolveStrategy(spec),
    used: [...new Map(metricsOf(spec.strategy).map((m) => [metricKey(m), m])).values()],
  };
  // приоритеты и доли берутся из параметров магазинов или из столбцов таблицы; нет ни того ни другого —
  // расчёт невозможен, и пользователь узнаёт об этом заранее, а не получает случайный порядок
  if (ctx.used.includes("priority") && !ctx.priority.size && !ds.rows.some((r) => r.priority !== null))
    problems.push(t(lang, "p_noPriority"));
  if (ctx.used.includes("percent") && !ctx.percent.size && !ds.rows.some((r) => r.weight !== null))
    problems.push(t(lang, "p_noPercent"));

  // ---- 1. строки-источники ----
  const c = spec.constraints;
  const bySku = new Map<string, SmartRow[]>();
  for (const r of ds.rows) {
    const list = bySku.get(r.sku);
    if (list) list.push(r);
    else bySku.set(r.sku, [r]);
  }
  const selected = new Map<string, SourceRow[]>();
  let sourceRows = 0,
    selectedRows = 0;
  if (!problems.length) {
    for (const r of ds.rows) {
      if (!sources.has(r.store)) continue;
      sourceRows++;
      if (!filter.test(r)) {
        ctx.skips.add("filter", r.sku, names(r.store), t(lang, "d_filter"));
        continue;
      }
      if (r.stock <= 0) {
        ctx.skips.add("noStock", r.sku, names(r.store), t(lang, "d_noStock"));
        continue;
      }
      const free = Math.max(0, r.stock - r.reserved);
      if (free <= 0) {
        ctx.skips.add("reserved", r.sku, names(r.store), t(lang, "d_reserved"));
        continue;
      }
      const keep = Math.max(c.keepMin, r.minimum);
      const base = free - keep;
      if (base <= 0) {
        ctx.skips.add("keepMin", r.sku, names(r.store), t(lang, "d_keepMin", { free: unitsText(free), keep: unitsText(keep) }));
        continue;
      }
      let want = base;
      const q = spec.quantity;
      if (q.mode === "fixed") {
        if (q.qty > base) {
          if (c.shortage === "skip") {
            ctx.skips.add("shortage", r.sku, names(r.store), t(lang, "d_shortageSkip", { want: unitsText(q.qty), have: unitsText(base) }));
            continue;
          }
          ctx.skips.add("shortage", r.sku, names(r.store), t(lang, "d_shortageClamp", { want: unitsText(q.qty), have: unitsText(base) }));
        } else want = q.qty;
      } else if (q.mode === "percent") {
        want = Math.min(base, Math.floor((free * q.percent) / 100));
      }
      selectedRows++;
      const list = selected.get(r.sku) ?? [];
      list.push({ row: r, send: want });
      selected.set(r.sku, list);
    }
  }

  // ---- 2. по артикулам ----
  const skus = [...selected.keys()].sort((a, b) => {
    const x = key(a),
      y = key(b);
    return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
  });
  let movedProducts = 0;
  const startedClean = problems.length === 0;
  for (const sku of skus) {
    if (!startedClean) break;
    if (planSku(ctx, sku, selected.get(sku)!, bySku.get(sku)!)) movedProducts++;
    if (ctx.lines.length > SMART_MOVE_MAX_LINES) {
      // лимит — проблема плана, а не авария: пользователь и помощник видят причину и сужают условия
      problems.push(t(lang, "p_tooManyLines", { n: SMART_MOVE_MAX_LINES }));
      break;
    }
    if (problems.length > 50) {
      problems.splice(50, problems.length, t(lang, "p_more"));
      break;
    }
  }

  // ---- 3. итоги ----
  for (const [metric, stores] of ctx.missing)
    warnings.add(
      t(lang, "w_missing", {
        metric,
        stores: [...stores].sort().join(", "),
        policy: t(lang, `pol_${spec.missingData}` as "pol_zero"),
      }),
    );
  for (const [metric, n] of ctx.zeroed) warnings.add(t(lang, "w_zeroed", { metric, n }));
  if (ctx.advice.size)
    warnings.add(
      t(lang, "a_stockout", {
        list: [...ctx.advice]
          .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
          .slice(0, 5)
          .map(([name, n]) => `${name} (${n})`)
          .join(", "),
      }),
    );
  ctx.lines.sort((a, b) => {
    const x = key(a.sku),
      y = key(b.sku);
    return x < y ? -1 : x > y ? 1 : a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0;
  });
  const sent = new Map<string, number>(),
    received = new Map<string, number>();
  for (const l of ctx.lines) {
    sent.set(l.from, (sent.get(l.from) ?? 0) + l.qty);
    received.set(l.to, (received.get(l.to) ?? 0) + l.qty);
  }
  const before = new Map<string, number>();
  for (const r of ds.rows) before.set(r.store, (before.get(r.store) ?? 0) + r.stock);
  const touched = [...new Set([...sent.keys(), ...received.keys()])];
  const total = ctx.lines.reduce((n, l) => n + l.qty, 0);
  const leftover = ctx.leftovers.reduce((n, l) => n + l.qty, 0);
  assertInvariants(ctx, selected);
  const plan: SmartMovePlan = {
    version: SMART_MOVE_VERSION,
    hash: "",
    ok: problems.length === 0,
    problems,
    warnings: [...warnings],
    lines: problems.length ? [] : ctx.lines,
    skipped: [...ctx.skips.map.values()].sort((a, b) => a.code.localeCompare(b.code)),
    leftovers: ctx.leftovers,
    summary: {
      sourceRows,
      selectedRows,
      products: skus.length,
      movedProducts,
      lines: ctx.lines.length,
      quantity: total,
      leftover,
      stores: touched
        .map((k) => ({
          store: k,
          name: names(k),
          before: before.get(k) ?? 0,
          sent: sent.get(k) ?? 0,
          received: received.get(k) ?? 0,
          after: (before.get(k) ?? 0) - (sent.get(k) ?? 0) + (received.get(k) ?? 0),
        }))
        .sort((a, b) => (key(a.name) < key(b.name) ? -1 : 1)),
    },
    rules: describeSpec(spec, names, lang),
  };
  plan.hash = planHash(spec, plan.lines);
  return plan;
}

/** Хэш исполняемого содержимого: любое изменение остатков или условий, меняющее маршруты, меняет и хэш. */
export function planHash(spec: SmartMoveSpec, lines: SmartMoveLine[]): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        v: SMART_MOVE_VERSION,
        spec,
        lines: lines.map((l) => [l.sku, l.from, l.to, l.qty]),
      }),
    )
    .digest("hex");
}

function planSku(
  ctx: Ctx,
  sku: string,
  sourceRows: SourceRow[],
  rows: SmartRow[],
): boolean {
  const { spec, ds } = ctx;
  const c = spec.constraints;
  const names = (k: string) => ctx.storeName.get(k) ?? k;
  const like = sourceRows[0].row;
  const step = lcm([
    unitStep(like.unit),
    c.pack,
    ...sourceRows.map((s) => s.row.pack ?? 1),
  ]);
  // Количество источника кратно шагу; остаток меньше шага остаётся у отправителя.
  const sources: SourceRow[] = [];
  for (const s of sourceRows) {
    const send = Math.floor(s.send / step) * step;
    if (send <= 0)
      ctx.skips.add("pack", sku, names(s.row.store), t(ctx.lang, "d_pack", { have: unitsText(s.send), step: unitsText(step) }));
    else sources.push({ row: s.row, send });
  }
  if (!sources.length) return false;
  const pool = sources.reduce((n, s) => n + s.send, 0);
  const senders = new Set(sources.map((s) => s.row.store));
  const bad = (n: number) => !Number.isSafeInteger(n);
  if (bad(pool)) throw new Error("Сумма количества превышает точность");

  // получатели: строки артикула и (для учёта) отсутствующие пары «магазин × товар»
  const byStore = new Map(rows.map((r) => [r.store, r]));
  const candidates: SmartRow[] = [];
  for (const store of ds.stores) {
    if (!ctx.targetStores.has(store.key)) continue;
    if (senders.has(store.key)) continue; // магазин не отправляет и не получает один артикул
    let row = byStore.get(store.key);
    if (!row) {
      if (ds.candidates !== "allStores") continue;
      row = ds.synthesize ? ds.synthesize(store, like) : { ...like, store: store.key, stock: 0, reserved: 0, incoming: 0, sales: store.salesKnown ? 0 : null, cells: {} };
    }
    if (!ctx.targetTest(row)) {
      ctx.skips.add("targetFilter", sku, store.name, t(ctx.lang, "d_targetFilter"));
      continue;
    }
    candidates.push(row);
  }

  const minUnits = Math.max(1, Math.ceil(c.minBatch / step));
  const cands: Cand[] = [];
  const metricFactors = new Map<Cand, { key: string; value: number | string | null }[]>();
  const rowOf = new Map<Cand, SmartRow>();
  const freeOf = new Map<Cand, number>();
  for (const row of candidates) {
    const free = Math.max(0, row.stock - row.reserved) + row.incoming;
    const physical = row.stock + row.incoming;
    let capT = Infinity;
    if (c.targetStock !== undefined) capT = Math.min(capT, c.targetStock - free);
    const level = Math.min(c.maxAtTarget ?? Infinity, row.maximum ?? Infinity);
    if (Number.isFinite(level)) capT = Math.min(capT, level - physical);
    capT = Math.max(0, capT);
    const cap = Number.isFinite(capT) ? Math.floor(capT / step) : NO_LIMIT;
    if (cap <= 0) {
      ctx.skips.add("targetFull", sku, names(row.store), t(ctx.lang, "d_targetFull"));
      continue;
    }
    const cand: Cand = {
      store: row.store,
      name: names(row.store),
      tie: ctx.key(names(row.store)),
      cap,
      values: new Map(),
      flags: new Set(),
    };
    const value = (m: Metric): number | null => {
      if (typeof m !== "string") return numericCell(row.cells[ctx.metricField.get(m.field) ?? m.field]);
      switch (m) {
        case "sales":
          return row.sales;
        case "stock":
          return free;
        case "deficit":
          return Math.max(0, (c.targetStock ?? 0) - free);
        case "demand": {
          if (row.sales === null) return null;
          const need = Number(ceilDiv(BigInt(row.sales) * BigInt(c.coverDays), BigInt(ds.periodDays)));
          return Math.max(0, need - free);
        }
        case "turnover":
          if (row.sales === null) return null;
          return physical > 0 ? row.sales / physical : row.sales > 0 ? Number.MAX_SAFE_INTEGER : 0;
        case "priority":
          return ctx.priority.get(row.store) ?? row.priority;
        case "percent":
          return ctx.percent.get(row.store) ?? row.weight;
      }
    };
    for (const m of ctx.used) cand.values.set(metricKey(m), value(m));
    metricFactors.set(cand, [
      { key: "sales", value: row.sales === null ? null : Number(unitsText(row.sales)) },
      { key: "stock", value: Number(unitsText(free)) },
      { key: "cap", value: cap >= NO_LIMIT ? "∞" : Number(unitsText(cap * step)) },
    ]);
    rowOf.set(cand, row);
    freeOf.set(cand, free);
    cands.push(cand);
  }

  // данные, которых нет: политика пользователя, значения не подменяются
  const live: Cand[] = [];
  let rejected = false;
  for (const cand of cands) {
    const gaps = ctx.used.filter((m) => cand.values.get(metricKey(m)) === null);
    if (!gaps.length) {
      live.push(cand);
      continue;
    }
    for (const m of gaps) {
      const label = metricLabel(m, ctx.lang);
      const set = ctx.missing.get(label) ?? new Set<string>();
      switch (spec.missingData) {
        case "reject":
          rejected = true;
          ctx.problems.push(t(ctx.lang, "p_missing", { metric: label, sku, store: cand.name }));
          break;
        case "exclude":
          set.add(cand.name);
          ctx.missing.set(label, set);
          break;
        case "zero":
          cand.values.set(metricKey(m), 0);
          cand.flags.add("zero:" + label);
          ctx.zeroed.set(label, (ctx.zeroed.get(label) ?? 0) + 1);
          break;
        case "deprioritize":
          set.add(cand.name);
          ctx.missing.set(label, set);
          cand.flags.add("missing:" + label);
          break;
      }
    }
    if (rejected) continue;
    if (spec.missingData === "exclude") {
      ctx.skips.add("missingData", sku, cand.name, t(ctx.lang, "d_missing", { list: gaps.map((g) => metricLabel(g, ctx.lang)).join(", ") }));
      continue;
    }
    live.push(cand);
  }
  if (rejected) return false;

  const poolUnits = pool / step;
  const finite = live.every((x) => x.cap < NO_LIMIT);
  const alloc = new Map<Cand, { units: number; parts: { part: number; units: number; rank: number; of: number }[] }>();
  const order: Cand[] = [];
  const inOrder = new Set<Cand>();
  let carry = 0;
  let placedTotal = 0;
  if (live.length) {
    const shares = ctx.parts.map((p) => p.share ?? 100);
    const totals =
      ctx.parts.length === 1
        ? [poolUnits]
        : weightedUnits(poolUnits, shares.map(() => poolUnits), shares, 0);
    ctx.parts.forEach((part, i) => {
      const want = totals[i] + carry;
      let pickable = live.filter((x) => x.cap > 0);
      if (c.maxRecipients !== undefined && ctx.parts.length === 1)
        pickable = orderLeaf(pickable, part.leaf).slice(0, c.maxRecipients);
      const res = runLeaf(want, pickable, part.leaf, minUnits, finite);
      let placed = 0;
      res.ordered.forEach((cand, j) => {
        const u = res.units[j];
        if (u <= 0) return;
        const a = alloc.get(cand) ?? { units: 0, parts: [] };
        a.units += u;
        a.parts.push({ part: i + 1, units: u, rank: j + 1, of: res.ordered.length });
        alloc.set(cand, a);
        if (!inOrder.has(cand)) {
          inOrder.add(cand);
          order.push(cand);
        }
        cand.cap -= u;
        placed += u;
      });
      placedTotal += placed;
      carry = want - placed;
    });
  }
  // рекомендация, не вмешательство: правило пользователя не меняется
  const first = ctx.parts.length === 1 ? ctx.parts[0].leaf : null;
  if (first && first.kind === "ranked" && first.keys[0].metric === "sales" && first.keys[0].dir === "asc")
    for (const cand of live) {
      const row = rowOf.get(cand)!;
      if (freeOf.get(cand) === 0 && row.sales !== null && row.sales > 0 && !alloc.has(cand))
        ctx.advice.set(cand.name, (ctx.advice.get(cand.name) ?? 0) + 1);
    }
  const leftUnits = poolUnits - placedTotal;
  if (leftUnits > 0) {
    const reason = t(
      ctx.lang,
      !candidates.length
        ? "l_noTargets"
        : !cands.length
          ? "l_noRoom"
          : !live.length
            ? "l_noData"
            : placedTotal === 0 && c.minBatch
              ? "l_belowBatch"
              : placedTotal === 0
                ? "l_noWeight"
                : "l_full",
    );
    ctx.leftovers.push({ sku, name: like.name, qty: leftUnits * step, reason });
    ctx.skips.add("noRecipients", sku, "", reason);
  }
  if (!order.length) return false;

  // источники отдают по очереди: у кого больше, затем по названию
  const keyOf = (s: SourceRow) => ctx.key(names(s.row.store));
  const pool2 = [...sources]
    .sort(
      (a, b) =>
        b.send - a.send ||
        (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : a.row.store < b.row.store ? -1 : a.row.store > b.row.store ? 1 : 0),
    )
    .map((s) => ({ row: s.row, left: s.send }));
  const strategyText =
    ctx.parts.length === 1 ? describeLeaf(ctx.parts[0].leaf, ctx.lang) : t(ctx.lang, "s_split");
  for (const cand of order) {
    const a = alloc.get(cand)!;
    const row = rowOf.get(cand)!;
    let need = a.units * step;
    const first = a.parts[0];
    const flags = [...cand.flags];
    for (const s of pool2) {
      if (need <= 0) break;
      if (s.left <= 0) continue;
      const take = Math.min(s.left, need);
      s.left -= take;
      need -= take;
      const sk = ctx.rowKey(s.row.store, sku),
        tk = ctx.rowKey(row.store, sku);
      const sourceBefore = ctx.running.get(sk) ?? s.row.stock;
      const targetBefore = (ctx.running.get(tk) ?? row.stock) ;
      ctx.running.set(sk, sourceBefore - take);
      ctx.running.set(tk, targetBefore + take);
      const factors = metricFactors.get(cand)!;
      ctx.lines.push({
        sku,
        name: like.name,
        unit: like.unit,
        product: like.product,
        from: s.row.store,
        fromName: names(s.row.store),
        to: row.store,
        toName: names(row.store),
        qty: take,
        sourceBefore,
        sourceAfter: sourceBefore - take,
        targetBefore,
        targetAfter: targetBefore + take,
        rank: first.rank,
        of: first.of,
        part: ctx.parts.length > 1 ? first.part : 0,
        factors,
        flags,
        reason: lineReason(
          {
            strategy: strategyText,
            rank: first.rank,
            of: first.of,
            parts: a.parts.map((p) => ({ part: p.part, qty: p.units * step })),
            factors,
            capLimited: cand.cap <= 0 && finite,
            missing: flags.filter((f) => f.startsWith("missing:")).map((f) => f.slice(8)),
          },
          ctx.lang,
        ),
      });
    }
    if (need > 0) throw new Error("Нарушен баланс распределения");
  }
  return true;
}

/** Защита от собственных ошибок: нарушение любого условия — отказ, а не «почти правильный» план. */
function assertInvariants(ctx: Ctx, selected: Map<string, SourceRow[]>) {
  const out = new Map<string, number>();
  const direction = new Map<string, Set<string>>();
  for (const l of ctx.lines) {
    if (!(l.qty > 0) || !Number.isSafeInteger(l.qty)) throw new Error("Нарушен инвариант: некорректное количество");
    if (l.from === l.to) throw new Error("Нарушен инвариант: перемещение в тот же магазин");
    const k = ctx.rowKey(l.from, l.sku);
    out.set(k, (out.get(k) ?? 0) + l.qty);
    const set = direction.get(l.sku) ?? new Set<string>();
    set.add("s:" + l.from);
    if (set.has("r:" + l.from) || set.has("s:" + l.to))
      throw new Error("Нарушен инвариант: магазин и отправляет, и получает один артикул");
    set.add("r:" + l.to);
    direction.set(l.sku, set);
  }
  for (const [k, qty] of out) {
    const [store, sku] = JSON.parse(k) as [string, string];
    const row = selected.get(sku)?.find((s) => s.row.store === store);
    if (!row || qty > row.send || qty > row.row.stock - row.row.reserved)
      throw new Error("Нарушен инвариант: отправлено больше доступного");
  }
}
