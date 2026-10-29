import { randomUUID } from "node:crypto";
import type { Intent, PlanCell, PlanColumn, PlanFact, PlanStep } from "../../shared/assistant.js";
import type { SmartMoveSpec } from "../../shared/smart-move.js";
import type { Service } from "../service.js";
import {
  listSmartMoveRuns,
  previewRevert,
  previewSmartMove,
} from "../smart-move/index.js";
import { unitsText } from "../smart-move/dataset.js";
import { t as sm, type SmKey } from "../smart-move/strings.js";
import { asText, type AsKey, type AsLang } from "./strings.js";

// Планы помощника для умных перемещений. Построение только читает данные; запись — отдельный шаг
// с подтверждением (smartMovePost / smartMoveRevert), который выполняет программа, а не модель.

export type SmartBuilt = {
  params: [string, string][];
  table: { columns: PlanColumn[]; rows: PlanCell[][] } | null;
  facts: PlanFact[];
  warnings: string[];
  steps: PlanStep[];
};
type Of<N extends Intent["name"]> = Extract<Intent, { name: N }>;
const MAX_LEFTOVER_WARNINGS = 5;

/** Последнее составленное задание: «Почему выбраны эти магазины?» отвечает по нему. */
const lastSpec = new WeakMap<Service, SmartMoveSpec>();

const ask = (lang: AsLang) => (key: AsKey, params: Record<string, string | number> = {}) =>
  asText(lang, key, params);

export function buildSmartMove(
  svc: Service,
  intent: Of<"smartMove">,
  lang: AsLang,
  origin: "ai" | "text",
  explain = false,
): SmartBuilt {
  const t = ask(lang);
  const spec = intent.spec;
  lastSpec.set(svc, spec);
  const plan = previewSmartMove(svc, spec);
  const warnings: string[] = [...plan.problems, ...plan.warnings];
  for (const l of plan.leftovers.slice(0, MAX_LEFTOVER_WARNINGS))
    warnings.push(t("sm_leftoverWarn", { qty: unitsText(l.qty), sku: l.sku, reason: l.reason }));
  for (const s of plan.skipped.filter((x) => x.code !== "noRecipients"))
    warnings.push(`${sm(lang, `k_${s.code}` as SmKey)}: ${s.count}`);
  const columns: PlanColumn[] = [
    { label: t("c_sku"), kind: "text" },
    { label: t("c_name"), kind: "text" },
    { label: t("sm_from"), kind: "text" },
    { label: t("sm_to"), kind: "text" },
    { label: t("sm_qty"), kind: "qty" },
    { label: t("sm_senderAfter"), kind: "qty" },
    { label: t("sm_targetAfter"), kind: "qty" },
    { label: t("sm_rank"), kind: "count" },
    { label: t("sm_why"), kind: "text" },
  ];
  const rows: PlanCell[][] = plan.lines.map((l) => [
    l.sku,
    l.name,
    l.fromName,
    l.toName,
    l.qty,
    l.sourceAfter,
    l.targetAfter,
    l.rank,
    l.reason,
  ]);
  const facts: PlanFact[] = [
    { label: t("sm_moved"), value: plan.summary.quantity, kind: "qty" },
    { label: t("sm_products"), value: plan.summary.movedProducts, kind: "count" },
    { label: t("f_lines"), value: plan.lines.length, kind: "count" },
  ];
  if (plan.summary.leftover > 0)
    facts.push({ label: t("sm_leftover"), value: plan.summary.leftover, kind: "qty" });
  const excluded = plan.skipped
    .filter((x) => x.code !== "noRecipients")
    .reduce((n, x) => n + x.count, 0);
  if (excluded) facts.push({ label: t("sm_excluded"), value: excluded, kind: "count" });

  const steps: PlanStep[] = [{ kind: "read", label: t("s_read") }];
  if (!explain) {
    if (!plan.ok) warnings.push(t("sm_blocked"));
    else if (!plan.lines.length) warnings.push(t("sm_empty"));
    else {
      const documents = new Set(plan.lines.map((l) => `${l.from}\u0000${l.to}`)).size;
      const transit = t(spec.execution.receive ? "sm_received" : "sm_transit");
      warnings.push(transit);
      steps.push({
        kind: "write",
        label: t("sm_post"),
        detail: t("sm_postDetail", {
          docs: documents,
          lines: plan.lines.length,
          qty: unitsText(plan.summary.quantity),
          transit,
        }),
        call: {
          action: "smartMovePost",
          input: { id: randomUUID(), spec, hash: plan.hash, origin, confirm: true },
        },
      });
    }
    warnings.push(t("sm_openBuilder"));
  } else warnings.push(t("sm_explainNote"));
  const params = plan.rules.map((line): [string, string] => {
    const at = line.indexOf(": ");
    return at > 0 ? [line.slice(0, at), line.slice(at + 2)] : ["", line];
  });
  return { params, table: { columns, rows }, facts, warnings, steps };
}

export function buildExplain(svc: Service, lang: AsLang): SmartBuilt {
  const t = ask(lang);
  const spec = lastSpec.get(svc);
  if (!spec)
    return { params: [], table: null, facts: [], warnings: [t("sm_noLast")], steps: [] };
  return buildSmartMove(svc, { name: "smartMove", spec }, lang, "text", true);
}

export function buildUndo(svc: Service, lang: AsLang): SmartBuilt {
  const t = ask(lang);
  const run = listSmartMoveRuns(svc, 50).find((r) => r.status === "posted");
  if (!run)
    return { params: [], table: null, facts: [], warnings: [t("sm_noRun")], steps: [] };
  const preview = previewRevert(svc, run.id);
  const columns: PlanColumn[] = [
    { label: t("c_sku"), kind: "text" },
    { label: t("c_name"), kind: "text" },
    { label: t("sm_from"), kind: "text" },
    { label: t("sm_to"), kind: "text" },
    { label: t("sm_qty"), kind: "qty" },
  ];
  const rows: PlanCell[][] = preview.items.map((i) => [i.sku, i.name, i.from, i.to, i.qty]);
  const date = run.created.slice(0, 16).replace("T", " ");
  const warnings = [...preview.problems, ...preview.warnings];
  const steps: PlanStep[] = [{ kind: "read", label: t("s_read") }];
  if (preview.feasible)
    steps.push({
      kind: "write",
      label: t("sm_undo"),
      detail: t("sm_undoDetail", {
        date,
        lines: run.summary.lines,
        qty: unitsText(run.summary.quantity),
      }),
      call: { action: "smartMoveRevert", input: { run: run.id, confirm: true } },
    });
  return {
    params: [[t("sm_run"), `${run.name || run.id.slice(0, 8)} · ${date}`]],
    table: { columns, rows },
    facts: [
      { label: t("f_lines"), value: preview.items.length, kind: "count" },
      { label: t("sm_moved"), value: run.summary.quantity, kind: "qty" },
    ],
    warnings,
    steps,
  };
}

/** Продажи по паре «магазин × товар»: последние N дней против предыдущих N (возвраты вычтены). */
export function buildDecline(
  svc: Service,
  intent: Of<"salesDecline">,
  lang: AsLang,
  now: Date,
): SmartBuilt {
  const t = ask(lang);
  const day = 86_400_000;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (intent.days - 1)).getTime();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
  const prevStart = start - intent.days * day;
  const iso = (ms: number) => new Date(ms).toISOString();
  const rows = svc.db.all<{ store: string; sku: string; name: string; curr: number; prev: number }>(
    `SELECT s.name store,p.sku,p.name,
       SUM(CASE WHEN d.created>=? THEN (CASE d.kind WHEN 'sale' THEN l.qty ELSE -l.qty END) ELSE 0 END) curr,
       SUM(CASE WHEN d.created<? THEN (CASE d.kind WHEN 'sale' THEN l.qty ELSE -l.qty END) ELSE 0 END) prev
     FROM documents d JOIN lines l ON l.document=d.id JOIN stores s ON s.id=d.store JOIN products p ON p.id=l.product
     WHERE d.kind IN ('sale','return') AND d.created>=? AND d.created<=? AND s.active=1 AND (? IS NULL OR d.store=?)
     GROUP BY d.store,l.product
     HAVING prev>0 AND curr<prev
     ORDER BY (prev-curr) DESC,storeflow_sortkey(s.name),storeflow_sortkey(p.name),p.sku LIMIT 500`,
    iso(start),
    iso(start),
    iso(prevStart),
    iso(end),
    intent.store ?? null,
    intent.store ?? null,
  );
  const table = {
    columns: [
      { label: t("c_store"), kind: "text" },
      { label: t("c_sku"), kind: "text" },
      { label: t("c_name"), kind: "text" },
      { label: t("sm_prev"), kind: "qty" },
      { label: t("sm_curr"), kind: "qty" },
      { label: t("sm_drop"), kind: "percent" },
    ] as PlanColumn[],
    rows: rows.map((r): PlanCell[] => [
      r.store,
      r.sku,
      r.name,
      r.prev,
      Math.max(0, r.curr),
      Math.round(((r.prev - Math.max(0, r.curr)) * 10000) / r.prev),
    ]),
  };
  return {
    params: [
      [t("p_days"), String(intent.days)],
      [t("p_store"), intent.store ? (svc.db.one<{ name: string }>("SELECT name FROM stores WHERE id=?", intent.store)?.name ?? "") : t("p_allStores")],
    ],
    table,
    facts: [{ label: t("f_lines"), value: rows.length, kind: "count" }],
    warnings: rows.length ? [t("sm_declineNote", { n: intent.days })] : [t("sm_declineNone")],
    steps: [{ kind: "read", label: t("s_read") }],
  };
}
