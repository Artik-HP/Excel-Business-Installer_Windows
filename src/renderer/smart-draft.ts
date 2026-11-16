import type { GroupNode, RuleNode } from "../shared/rules";
import {
  presetNames,
  smartMoveSpecSchema,
  type LeafStrategy,
  type Metric,
  type PresetName,
  type SmartMoveSpec,
  type SmartMoveSpecInput,
} from "../shared/smart-move";
import { scaled } from "../core/numbers";

// Черновик конструктора умных перемещений: всё, что пользователь вводит на шагах, хранится в
// простых полях (строки и флажки). `toSpec` превращает его в строгое задание движка, `fromSpec` —
// обратно (шаблоны, история, разбор текста). Модель, текст и конструктор дают одно и то же задание.

export type ScopeMode = "all" | "only" | "except";
export type StrategyKind = "preset" | "split" | "ranked" | "blend";
export type RankKey = { metric: string; dir: "asc" | "desc" };
export type BlendPart = RankKey & { weight: string };
export type SplitPart = { share: string; preset: PresetName };
export type Draft = {
  name: string;
  sourceMode: ScopeMode;
  sources: string[];
  targetMode: ScopeMode;
  targets: string[];
  filter: GroupNode;
  targetFilter: GroupNode;
  periodDays: string;
  quantityMode: "all" | "fixed" | "percent";
  fixedQty: string;
  percent: string;
  keepMin: string;
  targetStock: string;
  maxAtTarget: string;
  minBatch: string;
  pack: string;
  maxRecipients: string;
  coverDays: string;
  shortage: "clamp" | "skip";
  respectMin: boolean;
  respectMax: boolean;
  respectPack: boolean;
  strategyKind: StrategyKind;
  preset: PresetName;
  split: SplitPart[];
  ranked: RankKey[];
  blend: BlendPart[];
  fill: "auto" | "sequential" | "spread";
  priority: Record<string, string>;
  percentByStore: Record<string, string>;
  missingData: "deprioritize" | "exclude" | "reject" | "zero";
  receive: boolean;
  lotPolicy: "fifo" | "fefo";
  note: string;
};

const emptyGroup = (): GroupNode => ({ type: "group", op: "and", rules: [] });
export const emptyDraft = (): Draft => ({
  name: "",
  sourceMode: "all",
  sources: [],
  targetMode: "all",
  targets: [],
  filter: emptyGroup(),
  targetFilter: emptyGroup(),
  periodDays: "30",
  quantityMode: "all",
  fixedQty: "",
  percent: "100",
  keepMin: "",
  targetStock: "",
  maxAtTarget: "",
  minBatch: "",
  pack: "",
  maxRecipients: "",
  coverDays: "30",
  shortage: "clamp",
  respectMin: false,
  respectMax: true,
  respectPack: false,
  strategyKind: "preset",
  preset: "lowestSales",
  split: [
    { share: "70", preset: "lowestStock" },
    { share: "30", preset: "proportionalSales" },
  ],
  ranked: [
    { metric: "sales", dir: "asc" },
    { metric: "stock", dir: "asc" },
  ],
  blend: [
    { metric: "sales", dir: "desc", weight: "60" },
    { metric: "stock", dir: "asc", weight: "40" },
  ],
  fill: "auto",
  priority: {},
  percentByStore: {},
  missingData: "deprioritize",
  receive: false,
  lotPolicy: "fefo",
  note: "",
});

/** Показатели, которые встроены в движок; любое другое имя — пользовательский числовой столбец. */
export const BUILTIN_METRICS = ["sales", "stock", "deficit", "demand", "turnover", "priority", "percent"] as const;
const metricOf = (value: string): Metric =>
  (BUILTIN_METRICS as readonly string[]).includes(value) ? (value as Metric) : { field: value };
const metricName = (m: Metric) => (typeof m === "string" ? m : m.field);

const nonEmpty = (g: GroupNode): RuleNode | undefined => (g.rules.length ? g : undefined);
const isEmpty = (s: string) => !s.trim();
export type DraftErrors = Partial<Record<keyof Draft | "strategy", true>>;

/**
 * Задание движка из черновика; ошибки ввода возвращаются по полям, исключения не бросаются.
 * `fromColumns` — приоритеты и доли магазинов уже есть в сопоставленных столбцах таблицы: вводить их вручную не нужно.
 */
export function toSpec(
  d: Draft,
  fromColumns: { priority?: boolean; percent?: boolean } = {},
): { spec?: SmartMoveSpecInput; errors: DraftErrors } {
  const errors: DraftErrors = {};
  const dec = (value: string, field: keyof Draft | "strategy"): number | undefined => {
    if (isEmpty(value)) return undefined;
    try {
      return scaled(value, 3);
    } catch {
      errors[field] = true;
      return undefined;
    }
  };
  const int = (value: string, field: keyof Draft | "strategy", min: number, max: number): number | undefined => {
    if (isEmpty(value)) return undefined;
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) {
      errors[field] = true;
      return undefined;
    }
    return n;
  };
  const scope = (mode: ScopeMode, stores: string[], field: keyof Draft | "strategy") => {
    if (mode === "all") return { mode: "all" as const };
    if (!stores.length) errors[field] = true;
    return { mode, stores };
  };
  const period = int(d.periodDays, "periodDays", 1, 3650) ?? 30;
  const quantity =
    d.quantityMode === "all"
      ? { mode: "all" as const }
      : d.quantityMode === "fixed"
        ? (() => {
            const qty = dec(d.fixedQty, "fixedQty");
            if (!qty || qty <= 0) errors.fixedQty = true;
            return { mode: "fixed" as const, qty: qty ?? 1 };
          })()
        : (() => {
            const percent = int(d.percent, "percent", 1, 100);
            if (percent === undefined) errors.percent = true;
            return { mode: "percent" as const, percent: percent ?? 100 };
          })();
  const keepMin = dec(d.keepMin, "keepMin");
  const targetStock = dec(d.targetStock, "targetStock");
  const maxAtTarget = dec(d.maxAtTarget, "maxAtTarget");
  const minBatch = dec(d.minBatch, "minBatch");
  const pack = dec(d.pack, "pack");
  const maxRecipients = int(d.maxRecipients, "maxRecipients", 1, 500);
  const constraints = {
    ...(keepMin ? { keepMin } : {}),
    respectProductMinimum: d.respectMin,
    respectProductMaximum: d.respectMax,
    respectProductPack: d.respectPack,
    ...(targetStock !== undefined ? { targetStock } : {}),
    ...(maxAtTarget !== undefined ? { maxAtTarget } : {}),
    ...(minBatch ? { minBatch } : {}),
    ...(pack ? { pack } : {}),
    ...(maxRecipients ? { maxRecipients } : {}),
    coverDays: int(d.coverDays, "coverDays", 1, 3650) ?? 30,
    shortage: d.shortage,
  };
  let strategy: SmartMoveSpecInput["strategy"];
  if (d.strategyKind === "preset") strategy = { preset: d.preset };
  else if (d.strategyKind === "ranked")
    strategy = {
      kind: "ranked",
      keys: d.ranked.slice(0, 4).map((k) => ({ metric: metricOf(k.metric), dir: k.dir })),
      fill: d.fill,
    };
  else if (d.strategyKind === "blend")
    strategy = {
      kind: "blend",
      parts: d.blend.slice(0, 4).map((p) => ({
        metric: metricOf(p.metric),
        dir: p.dir,
        weight: int(p.weight, "strategy", 1, 100) ?? 1,
      })),
      fill: d.fill,
    };
  else {
    const parts = d.split.map((p) => ({ share: int(p.share, "strategy", 1, 99) ?? 0, strategy: { preset: p.preset } }));
    if (parts.reduce((n, p) => n + p.share, 0) !== 100) errors.strategy = true;
    strategy = { kind: "split", parts } as never;
  }
  const params = (record: Record<string, string>, field: keyof Draft | "strategy", min: number, max: number) => {
    const out: Record<string, number> = {};
    for (const [store, value] of Object.entries(record)) {
      if (isEmpty(value)) continue;
      const n = int(value, field, min, max);
      if (n !== undefined) out[store] = n;
    }
    return Object.keys(out).length ? out : undefined;
  };
  const priority = params(d.priority, "priority", 0, 1000);
  const percentByStore = params(d.percentByStore, "percentByStore", 1, 100);
  // схема не требует параметров магазинов (в таблицах они могут быть в столбцах), поэтому проверка здесь
  const needs = needsOf(d);
  if (needs.priority && !priority && !fromColumns.priority) errors.priority = true;
  if (needs.percent && !percentByStore && !fromColumns.percent) errors.percentByStore = true;
  const spec: SmartMoveSpecInput = {
    name: d.name.trim(),
    sources: scope(d.sourceMode, d.sources, "sources"),
    targets: scope(d.targetMode, d.targets, "targets"),
    ...(nonEmpty(d.filter) ? { filter: nonEmpty(d.filter) } : {}),
    ...(nonEmpty(d.targetFilter) ? { targetFilter: nonEmpty(d.targetFilter) } : {}),
    period: { days: period },
    quantity,
    constraints,
    strategy,
    missingData: d.missingData,
    storeParams: { ...(priority ? { priority } : {}), ...(percentByStore ? { percent: percentByStore } : {}) },
    execution: { receive: d.receive, lotPolicy: d.lotPolicy, note: d.note.trim() },
  };
  if (Object.keys(errors).length) return { errors };
  const parsed = smartMoveSpecSchema.safeParse(spec);
  if (!parsed.success) {
    // схема знает правила, зависящие от нескольких полей (дефицит без целевого запаса, максимум меньше цели)
    const text = parsed.error.issues.map((i) => i.message).join(" ");
    if (/целевой запас|Максимум у получателя/.test(text)) {
      errors.targetStock = true;
      errors.maxAtTarget = true;
    }
    if (/100%/.test(text)) errors.strategy = true;
    if (!Object.keys(errors).length) errors.strategy = true;
    return { errors };
  }
  return { spec, errors };
}

const text = (n: number | undefined) => (n === undefined ? "" : String(n / 1000));
const groupOf = (rule: RuleNode | undefined): GroupNode =>
  !rule ? emptyGroup() : rule.type === "group" ? rule : { type: "group", op: "and", rules: [rule] };

/** Черновик из задания (шаблон, запуск из истории, разбор текста). */
export function fromSpec(input: SmartMoveSpecInput | SmartMoveSpec): Draft {
  const spec = smartMoveSpecSchema.parse(input);
  const d = emptyDraft();
  d.name = spec.name;
  d.sourceMode = spec.sources.mode;
  d.sources = spec.sources.mode === "all" ? [] : [...spec.sources.stores];
  d.targetMode = spec.targets.mode;
  d.targets = spec.targets.mode === "all" ? [] : [...spec.targets.stores];
  d.filter = groupOf(spec.filter);
  d.targetFilter = groupOf(spec.targetFilter);
  d.periodDays = "days" in spec.period ? String(spec.period.days) : "30";
  d.quantityMode = spec.quantity.mode;
  if (spec.quantity.mode === "fixed") d.fixedQty = text(spec.quantity.qty);
  if (spec.quantity.mode === "percent") d.percent = String(spec.quantity.percent);
  const c = spec.constraints;
  d.keepMin = c.keepMin ? text(c.keepMin) : "";
  d.targetStock = text(c.targetStock);
  d.maxAtTarget = text(c.maxAtTarget);
  d.minBatch = c.minBatch ? text(c.minBatch) : "";
  d.pack = c.pack ? text(c.pack) : "";
  d.maxRecipients = c.maxRecipients ? String(c.maxRecipients) : "";
  d.coverDays = String(c.coverDays);
  d.shortage = c.shortage;
  d.respectMin = c.respectProductMinimum;
  d.respectMax = c.respectProductMaximum;
  d.respectPack = c.respectProductPack;
  const s = spec.strategy;
  if ("preset" in s) {
    d.strategyKind = "preset";
    d.preset = s.preset;
  } else if (s.kind === "split") {
    d.strategyKind = "split";
    d.split = s.parts.map((p) => ({
      share: String(p.share),
      preset: "preset" in p.strategy && presetNames.includes(p.strategy.preset) ? p.strategy.preset : "equal",
    }));
  } else if (s.kind === "ranked") {
    d.strategyKind = "ranked";
    d.ranked = s.keys.map((k) => ({ metric: metricName(k.metric), dir: k.dir }));
    d.fill = s.fill;
  } else if (s.kind === "blend") {
    d.strategyKind = "blend";
    d.blend = s.parts.map((p) => ({ metric: metricName(p.metric), dir: p.dir, weight: String(p.weight) }));
    d.fill = s.fill;
  } else {
    // equal / proportional как отдельные листья конструктор показывает ближайшим пресетом
    d.strategyKind = "preset";
    d.preset = s.kind === "equal" ? "equal" : "proportionalSales";
  }
  d.priority = Object.fromEntries(Object.entries(spec.storeParams.priority ?? {}).map(([k, v]) => [k, String(v)]));
  d.percentByStore = Object.fromEntries(Object.entries(spec.storeParams.percent ?? {}).map(([k, v]) => [k, String(v)]));
  d.missingData = spec.missingData;
  d.receive = spec.execution.receive;
  d.lotPolicy = spec.execution.lotPolicy;
  d.note = spec.execution.note;
  return d;
}

/** Какие показатели нужны выбранной стратегии: по ним экран показывает приоритеты, проценты, целевой запас. */
export function needsOf(d: Draft): { priority: boolean; percent: boolean; target: boolean } {
  const used = new Set<string>();
  if (d.strategyKind === "preset") {
    const p = d.preset;
    if (p === "priority") used.add("priority");
    if (p === "percent") used.add("percent");
    if (p === "largestDeficit" || p === "targetStock") used.add("deficit");
  } else if (d.strategyKind === "split")
    for (const part of d.split) {
      if (part.preset === "priority") used.add("priority");
      if (part.preset === "percent") used.add("percent");
      if (part.preset === "largestDeficit" || part.preset === "targetStock") used.add("deficit");
    }
  else for (const k of d.strategyKind === "ranked" ? d.ranked : d.blend) used.add(k.metric);
  return { priority: used.has("priority"), percent: used.has("percent"), target: used.has("deficit") };
}

export type { LeafStrategy };
