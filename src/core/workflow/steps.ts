import { randomUUID } from "node:crypto";
import path from "node:path";
import type { DocSource } from "../../shared/documents.js";
import type { Step, WorkflowMetric } from "../../shared/workflow.js";
import { composePage } from "../documents/render.js";
import { writeModelXlsx } from "../documents/xlsx.js";
import type { Service } from "../service.js";
import { readTableFile } from "../table/formats.js";
import { fillTemplate, uniqueFile } from "./schedule.js";
import { wfText, type WfKey, type WfLang } from "./strings.js";

// Шаги сценариев. Набор фиксирован: каждый шаг вызывает уже существующие операции программы с
// заранее проверенными параметрами; произвольных команд и путей здесь нет.
export type RunVars = Record<string, string | number>;
export type StepEnv = {
  svc: Service;
  lang: WfLang;
  /** Выполнить в общей очереди worker: шаги не перемежаются с действиями пользователя. */
  exec<T>(fn: () => Promise<T> | T): Promise<T>;
  now: Date;
  workflow: string;
  vars: RunVars;
  /** Полный путь файла, запустившего сценарий; null — запуск не по файлу. */
  file: string | null;
  /** Путь выбранной папки; ошибка, если папка не выбрана или недоступна. */
  folderPath(id: string | null): string;
  notify(level: "info" | "warn", title: string, body: string): void;
};
export type StepResult = {
  message: string;
  /** Значения для следующих шагов и подстановок {имя}. */
  vars?: RunVars;
  /** Условие не выполнено: остальные шаги пропускаются. */
  stop?: boolean;
};

const LOW_STOCK_SQL =
  "SELECT COUNT(*) n FROM products p CROSS JOIN stores s LEFT JOIN balances b ON b.product=p.id AND b.store=s.id WHERE p.active=1 AND s.active=1 AND COALESCE(b.qty,0)<=p.minimum";
const pad = (n: number) => String(n).padStart(2, "0");
export const ymd = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hm = (d: Date) => `${pad(d.getHours())}${pad(d.getMinutes())}`;
const hms = (d: Date) => hm(d) + pad(d.getSeconds());

/** Значение показателя для условия: низкие остатки считаются сейчас, остальное берётся из шагов. */
export function metricValue(env: StepEnv, metric: WorkflowMetric): number {
  if (metric === "lowStockCount")
    return env.svc.db.one<{ n: number }>(LOW_STOCK_SQL)!.n;
  return Number(env.vars[metric] ?? 0);
}
function compare(a: number, op: string, b: number): boolean {
  switch (op) {
    case ">":
      return a > b;
    case ">=":
      return a >= b;
    case "<":
      return a < b;
    case "<=":
      return a <= b;
    case "==":
      return a === b;
    default:
      return a !== b;
  }
}
/** Подстановки {имя} из значений запуска; незнакомые остаются как есть. */
const template = (text: string, env: StepEnv) =>
  fillTemplate(text, {
    date: ymd(env.now),
    time: hm(env.now),
    workflow: env.workflow,
    ...env.vars,
  });

type Of<K extends Step["kind"]> = Extract<Step, { kind: K }>;

async function exportStep(
  step: Of<"export">,
  env: StepEnv,
): Promise<StepResult> {
  const { svc } = env;
  const dir = env.folderPath(step.folder);
  const what = step.what;
  const id =
    what.kind === "report"
      ? what.report
      : what.kind === "management"
        ? "management"
        : "pricelist";
  const stem = fillTemplate(step.name, {
    what: id,
    date: ymd(env.now),
    time: hm(env.now),
    workflow: env.workflow,
  });
  const file = uniqueFile(dir, stem, step.format);
  const from =
    step.days > 0
      ? new Date(env.now.getTime() - step.days * 86_400_000).toISOString()
      : undefined;
  if (what.kind === "report" && step.format !== "pdf") {
    const table = await env.exec(() =>
      svc.analytics.report(what.report, from ? { from } : {}),
    );
    await env.exec(() => svc.excel.write(file, table.headers, table.rows));
  } else {
    const source: DocSource =
      what.kind === "report"
        ? { kind: "report", report: what.report, from }
        : what.kind === "management"
          ? { kind: "management", from }
          : {
              kind: "priceList",
              priceKind: what.priceKind,
              inStockOnly: false,
              barcode: true,
            };
    const built = await env.exec(() =>
      svc.documents.build(source, env.lang, { final: true }),
    );
    if (step.format === "pdf") {
      if (!svc.host.pdf) throw new Error("Печать в PDF сейчас недоступна");
      await svc.host.pdf(
        composePage({
          title: built.title,
          lang: built.model.lang,
          css: built.css,
          pageCss: built.pageCss,
          body: built.body,
        }),
        file,
      );
    } else {
      await svc.excel.assertWritable(file);
      await writeModelXlsx(built.model, file);
    }
  }
  const name = path.basename(file);
  return {
    message: wfText(env.lang, "export_done", { file: name }),
    vars: { exported: name },
  };
}

async function backupStep(
  step: Of<"backup">,
  env: StepEnv,
): Promise<StepResult> {
  const dir = env.folderPath(step.folder);
  const file = uniqueFile(
    dir,
    `StoreFlow-backup-${ymd(env.now)}-${hms(env.now)}`,
    "sqlite",
  );
  await env.exec(() => env.svc.db.backupTo(file));
  const name = path.basename(file);
  return {
    message: wfText(env.lang, "backup_done", { file: name }),
    vars: { backup: name },
  };
}

/** Черновики заказов по плану закупки. Поставщикам, у которых уже есть открытый черновик или утверждённый заказ, новый не создаётся. */
async function draftsStep(
  step: Of<"purchaseDrafts">,
  env: StepEnv,
): Promise<StepResult> {
  const { svc } = env;
  const plan = await env.exec(() =>
    svc.purchasing.plan({
      store: step.store,
      windowDays: step.windowDays,
      coverDays: step.coverDays,
      defaultLeadDays: 7,
      supplierChoice: step.supplierChoice,
    }),
  );
  const created: string[] = [];
  let skipped = 0;
  for (const group of plan.groups) {
    const lines = group.lines
      .filter((l) => l.qty > 0)
      .map((l) => ({ product: l.product, qty: l.qty, price: l.price }));
    if (!lines.length) continue;
    const open = svc.db.one<{ number: string }>(
      "SELECT number FROM purchase_orders WHERE supplier=? AND store=? AND status IN ('draft','approved') LIMIT 1",
      group.supplier,
      step.store,
    );
    if (open) {
      skipped++;
      continue;
    }
    const detail = await env.exec(() =>
      svc.purchasing.save({
        supplier: group.supplier,
        store: step.store,
        note: wfText(env.lang, "draft_note", { name: env.workflow }).slice(
          0,
          300,
        ),
        lines,
      }),
    );
    created.push(detail.order.number);
  }
  const parts = [
    created.length
      ? wfText(env.lang, "drafts_done", {
          count: created.length,
          numbers: created.join(", "),
        })
      : wfText(env.lang, "drafts_none"),
    skipped ? wfText(env.lang, "drafts_skipped", { skipped }) : "",
  ].filter(Boolean);
  return {
    message: parts.join(". "),
    vars: { draftCount: created.length, draftNumbers: created.join(", ") },
  };
}

/**
 * Разбор файла прайс-листа по сохранённому сопоставлению столбцов поставщика. Файл читается напрямую,
 * не попадая в открытые книги окна; новые товары автоматически не создаются.
 */
async function analyzeStep(
  step: Of<"priceListAnalyze">,
  env: StepEnv,
): Promise<StepResult> {
  const { svc } = env;
  if (!env.file)
    throw new Error("Нет файла: сценарий должен запускаться по файлу из папки");
  const profile = svc.pricelists.profile(step.supplier);
  if (!profile)
    throw new Error(
      "У поставщика нет сохранённого сопоставления столбцов: один раз выполните импорт его прайса вручную",
    );
  const read = await readTableFile(env.file, {});
  const sheet = read.sheets.find((s) => s.rows.length) ?? read.sheets[0];
  if (!sheet) throw new Error("В файле нет таблицы");
  const fileName = path.basename(env.file);
  const page = await env.exec(() =>
    svc.pricelists.analyze(
      {
        supplier: step.supplier,
        token: randomUUID(),
        sheet: sheet.name,
        mapping: profile.mapping,
        options: { ...profile.options, createNew: false },
      },
      sheet,
      fileName,
    ),
  );
  const t = page.summary.totals;
  return {
    message: wfText(env.lang, "analyzed", {
      file: fileName,
      changes: t.changed,
      review: t.review,
      newItems: t.new,
      errors: t.errors,
      suspicious: t.suspicious,
    }),
    vars: {
      priceListId: page.summary.id,
      supplierName: page.summary.supplierName,
      changes: t.changed,
      review: t.review,
      newItems: t.new,
      errors: t.errors,
      suspicious: t.suspicious,
    },
  };
}

async function applyStep(env: StepEnv): Promise<StepResult> {
  const id = String(env.vars.priceListId ?? "");
  if (!id) throw new Error("Нет разобранного прайс-листа для применения");
  const run = await env.exec(() => env.svc.pricelists.apply(id, false));
  try {
    env.svc.pricelists.close(id);
  } catch {
    /* сеанс уже закрыт */
  }
  return {
    message: wfText(env.lang, "applied", {
      prices: run.summary.supplierPrices,
    }),
    vars: { appliedPrices: run.summary.supplierPrices },
  };
}

function conditionStep(step: Of<"condition">, env: StepEnv): StepResult {
  const actual = metricValue(env, step.metric);
  const params = {
    metric: wfText(env.lang, `metric_${step.metric}` as WfKey),
    op: step.op,
    value: step.value,
    actual,
  };
  return compare(actual, step.op, step.value)
    ? { message: wfText(env.lang, "cond_true", params) }
    : { message: wfText(env.lang, "cond_false", params), stop: true };
}

function notifyStep(step: Of<"notify">, env: StepEnv): StepResult {
  env.notify(step.level, env.workflow, template(step.message, env));
  return { message: wfText(env.lang, "notified") };
}

const CHANNEL = { telegram: "Telegram", webhook: "Webhook" } as const;
async function sendStep(step: Of<"send">, env: StepEnv): Promise<StepResult> {
  const host = env.svc.host;
  if (!host.send) throw new Error(wfText(env.lang, "send_unavailable"));
  const result = await host.send(step.channel, {
    level: step.level,
    title: env.workflow,
    body: template(step.message, env),
  });
  if (!result.ok) throw new Error(result.message);
  return {
    message: wfText(env.lang, "sent", { channel: CHANNEL[step.channel] }),
  };
}

/** Выполняет один шаг. Ошибка шага — исключение: повторы и остановку запуска решает движок. */
export async function runStep(step: Step, env: StepEnv): Promise<StepResult> {
  switch (step.kind) {
    case "export":
      return exportStep(step, env);
    case "backup":
      return backupStep(step, env);
    case "purchaseDrafts":
      return draftsStep(step, env);
    case "priceListAnalyze":
      return analyzeStep(step, env);
    case "priceListApply":
      return applyStep(env);
    case "condition":
      return conditionStep(step, env);
    case "notify":
      return notifyStep(step, env);
    case "send":
      return sendStep(step, env);
  }
}

/** Сведения для окна подтверждения: что именно будет сделано после согласия. */
export function approvalOf(
  step: Step,
  vars: RunVars,
  lang: WfLang,
): { title: string; lines: string[] } {
  const p = {
    supplier: String(vars.supplierName ?? ""),
    file: String(vars.fileName ?? ""),
    changes: Number(vars.changes ?? 0),
    review: Number(vars.review ?? 0),
    newItems: Number(vars.newItems ?? 0),
    suspicious: Number(vars.suspicious ?? 0),
  };
  if (step.kind === "priceListApply")
    return {
      title: wfText(lang, "approval_priceListApply"),
      // Нулевые счётчики не показываются: строка нужна, только когда есть о чём предупредить.
      lines: [
        wfText(lang, "approval_supplier", p),
        wfText(lang, "approval_file", p),
        wfText(lang, "approval_changes", p),
        ...(p.review > 0 ? [wfText(lang, "approval_review", p)] : []),
        ...(p.newItems > 0 ? [wfText(lang, "approval_new", p)] : []),
        ...(p.suspicious > 0 ? [wfText(lang, "approval_suspicious", p)] : []),
      ],
    };
  return { title: step.kind, lines: [] };
}
