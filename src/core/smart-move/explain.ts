import {
  presetStrategy,
  type LeafStrategy,
  type Metric,
  type PresetName,
  type SmartMoveSpec,
  type StoreScope,
} from "../../shared/smart-move.js";
import { unitsText } from "./dataset.js";
import { describeRuleLang, t, type Lang, type SmKey } from "./strings.js";

// Объяснения для предпросмотра, истории и выгрузок — на языке интерфейса.

export const metricLabel = (m: Metric, lang: Lang): string =>
  typeof m !== "string"
    ? t(lang, "m_field", { name: m.field })
    : t(lang, `m_${m}` as SmKey);

export function describeLeaf(leaf: LeafStrategy, lang: Lang): string {
  switch (leaf.kind) {
    case "equal":
      return t(lang, "s_equal");
    case "proportional":
      return t(lang, "s_proportional", { metric: metricLabel(leaf.metric, lang) });
    case "ranked":
      return t(lang, "s_ranked", {
        keys: leaf.keys
          .map(
            (k, i) =>
              `${i ? t(lang, "s_then") : ""}${metricLabel(k.metric, lang)} — ${t(lang, k.dir === "asc" ? "s_asc" : "s_desc")}`,
          )
          .join("; "),
      });
    case "blend":
      return t(lang, "s_blend", {
        parts: leaf.parts
          .map(
            (p) =>
              `${metricLabel(p.metric, lang)} (${t(lang, p.dir === "asc" ? "s_lessBetter" : "s_moreBetter")}, ${t(lang, "s_weight")} ${p.weight})`,
          )
          .join("; "),
      });
  }
}

type One = { preset: PresetName } | LeafStrategy;
const leafOf = (x: One): LeafStrategy => ("preset" in x ? presetStrategy(x.preset) : x);

export function describeStrategy(spec: SmartMoveSpec, lang: Lang): string {
  const s = spec.strategy;
  if ("kind" in s && s.kind === "split")
    return s.parts
      .map((p) => `${p.share}% ${describeLeaf(leafOf(p.strategy), lang)}`)
      .join("; ");
  return describeLeaf(leafOf(s as One), lang);
}

const scopeText = (scope: StoreScope, names: (key: string) => string, lang: Lang) =>
  scope.mode === "all"
    ? t(lang, "r_allStores")
    : scope.mode === "only"
      ? scope.stores.map(names).join(", ")
      : t(lang, "r_except", { names: scope.stores.map(names).join(", ") });

/** Правила задания простыми словами — для предпросмотра и журнала. */
export function describeSpec(
  spec: SmartMoveSpec,
  names: (key: string) => string,
  lang: Lang,
): string[] {
  const out: string[] = [];
  out.push(t(lang, "r_from", { scope: scopeText(spec.sources, names, lang) }));
  out.push(
    t(lang, "r_to", {
      scope: scopeText(spec.targets, names, lang),
      note: spec.targets.mode === "all" ? t(lang, "r_notSender") : "",
    }),
  );
  if (spec.filter) out.push(t(lang, "r_filter", { rule: describeRuleLang(spec.filter, lang) }));
  if (spec.targetFilter)
    out.push(t(lang, "r_targetFilter", { rule: describeRuleLang(spec.targetFilter, lang) }));
  out.push(
    "days" in spec.period
      ? t(lang, "r_periodDays", { n: spec.period.days })
      : t(lang, "r_periodRange", { from: spec.period.from, to: spec.period.to }),
  );
  const q = spec.quantity;
  out.push(
    q.mode === "all"
      ? t(lang, "r_qtyAll")
      : q.mode === "fixed"
        ? t(lang, "r_qtyFixed", { qty: unitsText(q.qty) })
        : t(lang, "r_qtyPercent", { percent: q.percent }),
  );
  const c = spec.constraints;
  const limits: string[] = [];
  if (c.keepMin) limits.push(t(lang, "c_keepMin", { n: unitsText(c.keepMin) }));
  if (c.respectProductMinimum) limits.push(t(lang, "c_minimum"));
  if (c.respectProductMaximum) limits.push(t(lang, "c_maximum"));
  if (c.respectProductPack) limits.push(t(lang, "c_pack"));
  if (c.targetStock !== undefined) limits.push(t(lang, "c_target", { n: unitsText(c.targetStock) }));
  if (c.maxAtTarget !== undefined) limits.push(t(lang, "c_max", { n: unitsText(c.maxAtTarget) }));
  if (c.minBatch) limits.push(t(lang, "c_batch", { n: unitsText(c.minBatch) }));
  if (c.pack) limits.push(t(lang, "c_packN", { n: unitsText(c.pack) }));
  if (c.maxRecipients) limits.push(t(lang, "c_recipients", { n: c.maxRecipients }));
  if (c.shortage === "skip" && q.mode === "fixed") limits.push(t(lang, "c_shortageSkip"));
  if (limits.length) out.push(t(lang, "r_limits", { list: limits.join("; ") }));
  out.push(t(lang, "r_strategy", { text: describeStrategy(spec, lang) }));
  out.push(t(lang, `r_missing_${spec.missingData}` as SmKey));
  return out;
}

export type ReasonInput = {
  strategy: string;
  rank: number;
  of: number;
  parts: { part: number; qty: number }[];
  factors: { key: string; value: number | string | null }[];
  capLimited: boolean;
  missing: string[];
};
export function lineReason(r: ReasonInput, lang: Lang): string {
  const facts = r.factors
    .map((f) => {
      const name = t(lang, `f_${f.key}` as SmKey);
      return `${name}: ${f.value === null ? t(lang, "x_noData") : f.value}`;
    })
    .join(", ");
  const place = r.rank
    ? t(lang, "x_place", { rank: r.rank, of: r.of })
    : t(lang, "x_noOrder");
  const split =
    r.parts.length > 1
      ? t(lang, "x_parts", {
          list: r.parts
            .map((p) => t(lang, "x_partItem", { part: p.part, qty: unitsText(p.qty) }))
            .join(", "),
        })
      : "";
  return (
    `${r.strategy}; ${place}; ${facts}` +
    split +
    (r.capLimited ? t(lang, "x_capLimited") : "") +
    (r.missing.length ? t(lang, "x_missing", { list: r.missing.join(", ") }) : "")
  );
}
