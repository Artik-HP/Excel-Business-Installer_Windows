import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { createContext, useContext, useEffect, useState } from "react";
import type { Action } from "../shared/contracts";
import type {
  FolderRow,
  NotificationRow,
  RunDetail,
  RunStatus,
  RunSummary,
  WorkflowDef,
  WorkflowRow,
} from "../shared/workflow";
import { HISTORY_LIST } from "../shared/limits";
import type { Key } from "./i18n";
import { Modal, MoreRows, Table, useUI, errorText, localizedMessage } from "./ui";
import { WorkflowEditor } from "./WorkflowEditor";

// Раздел «Автоматизация»: сценарии, очередь и история запусков, подтверждения и уведомления.
type Tab = "scenarios" | "runs" | "approvals" | "notices";
const weekdayOrder = [1, 2, 3, 4, 5, 6, 0];
const everyDay = [0, 1, 2, 3, 4, 5, 6];
const fill = (text: string, params: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (whole, key: string) =>
    Object.hasOwn(params, key) ? String(params[key]) : whole,
  );
const message = (e: unknown) => (errorText(e));
/** Куда вкладки сообщают, что список не загрузился: пустой список и сбой чтения — разные вещи. */
const LoadErrorContext = createContext<(error: string) => void>(() => {});

/**
 * Данные вкладки. Фоновые обновления идут «тихо», мимо общего индикатора занятости,
 * и перечитываются при каждом событии автоматизации (счётчик `automationTick`).
 */
function useLive<T>(
  action: Action,
  input: object,
  deps: unknown[] = [],
): T | null {
  const { automationTick, data } = useUI();
  const report = useContext(LoadErrorContext);
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    let live = true;
    void window.storeflow
      .call<T>(action, input)
      .then((v) => {
        if (!live) return;
        setValue(v);
        report("");
      })
      .catch((e) => {
        if (live) report(message(e));
      });
    return () => {
      live = false;
    };
    // data.demo: при переключении демонстрационной базы списки относятся уже к другой базе.
  }, [automationTick, data.demo, ...deps]);
  return value;
}

/** Серый — завершено без действий, зелёный — успех, янтарный — в работе или ждёт, красный — ошибка. */
const statusBadge = (s: RunStatus) =>
  s === "done"
    ? "green"
    : s === "failed"
      ? "red"
      : s === "queued" || s === "running" || s === "awaiting"
        ? "amber"
        : "";

export function AutomationPage() {
  const { t, data, automation, automationChanged } = useUI();
  const [tab, setTab] = useState<Tab>("scenarios");
  const [loadError, setLoadError] = useState("");
  const tabs: [Tab, Key][] = [
    ["scenarios", "wfTabScenarios"],
    ["runs", "wfTabRuns"],
    ["approvals", "wfTabApprovals"],
    ["notices", "wfTabNotices"],
  ];
  const count = (k: Tab) =>
    k === "approvals"
      ? (automation?.pending ?? 0)
      : k === "notices"
        ? (automation?.unread ?? 0)
        : 0;
  return (
    <div className="automation-page">
      <p className="footnote">{t("wfIntro")}</p>
      {data.demo && <p className="notice">{t("wfDemoNote")}</p>}
      {loadError && (
        <p className="error-text" role="alert">
          {t("wfLoadFailed")}: {loadError}{" "}
          <button data-help-id="Automation.001" type="button" onClick={automationChanged}>
            {t("wfRetry")}
          </button>
        </p>
      )}
      <div className="tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button data-help-key={label} data-help-id="Automation.002"
            key={k}
            role="tab"
            aria-selected={tab === k}
            className={tab === k ? "active" : ""}
            onClick={() => setTab(k)}
          >
            {t(label)}
            {count(k) > 0 && <span className="tab-count">{count(k)}</span>}
          </button>
        ))}
      </div>
      <LoadErrorContext.Provider value={setLoadError}>
        {tab === "scenarios" && <Scenarios showRuns={() => setTab("runs")} />}
        {tab === "runs" && <Runs />}
        {tab === "approvals" && <Approvals />}
        {tab === "notices" && <Notices />}
      </LoadErrorContext.Provider>
    </div>
  );
}

function Scenarios({ showRuns }: { showRuns: () => void }) {
  const { t, act, busy, data, confirm, automationChanged } = useUI();
  const workflows = useLive<WorkflowRow[]>("workflowList", {});
  const folders = useLive<FolderRow[]>("workflowFolders", {});
  const [editor, setEditor] = useState<{
    id?: string;
    def: WorkflowDef;
  } | null>(null);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const fail = (e: unknown) => setError(message(e));
  const done = () => {
    setError("");
    automationChanged();
  };

  const triggerText = (def: WorkflowDef) => {
    const tr = def.trigger;
    switch (tr.kind) {
      case "manual":
        return t("wfTriggerManual");
      case "interval":
        return fill(t("wfTriggerEvery"), { n: tr.minutes });
      case "daily":
        return fill(t("wfTriggerDaily"), {
          time: tr.time,
          days:
            tr.weekdays.length === 7
              ? t("wfAllDays")
              : weekdayOrder
                  .filter((d) => tr.weekdays.includes(d))
                  .map((d) => t(`anWd${d}` as Key))
                  .join(", "),
        });
      case "folder":
        return fill(t("wfTriggerFolder"), {
          pattern: tr.pattern,
          folder: folders?.find((f) => f.id === tr.folder)?.label ?? "—",
        });
    }
  };

  // Шаблоны подставляют первую действующую точку и поставщика; всё остальное правится в окне.
  const store = data.stores.find((s) => s.active)?.id ?? "";
  const supplier = data.suppliers.find((s) => s.active)?.id ?? "";
  const step = (extra: Record<string, unknown>) =>
    ({
      id: crypto.randomUUID(),
      retries: 0,
      retryDelaySec: 60,
      ...extra,
    }) as WorkflowDef["steps"][number];
  const templates: { id: string; make: () => WorkflowDef }[] = [
    {
      id: "backup",
      make: () => ({
        name: t("wfTemplate_backup"),
        enabled: false,
        trigger: { kind: "daily", time: "22:00", weekdays: everyDay },
        steps: [step({ kind: "backup", folder: null, retries: 2 })],
      }),
    },
    {
      id: "management",
      make: () => ({
        name: t("wfTemplate_management"),
        enabled: false,
        trigger: { kind: "daily", time: "09:00", weekdays: [1] },
        steps: [
          step({
            kind: "export",
            what: { kind: "management" },
            format: "pdf",
            days: 7,
            folder: null,
            name: "{what}-{date}",
          }),
        ],
      }),
    },
    {
      id: "lowStock",
      make: () => ({
        name: t("wfTemplate_lowStock"),
        enabled: false,
        trigger: { kind: "daily", time: "09:00", weekdays: everyDay },
        steps: [
          step({ kind: "condition", metric: "lowStockCount", op: ">", value: 0 }),
          step({
            kind: "purchaseDrafts",
            store,
            windowDays: 30,
            coverDays: 14,
            supplierChoice: "primary",
          }),
          step({ kind: "condition", metric: "draftCount", op: ">", value: 0 }),
          step({
            kind: "notify",
            message: t("wfTemplateMsg_lowStock"),
            level: "warn",
          }),
        ],
      }),
    },
    {
      id: "pricelist",
      make: () => ({
        name: t("wfTemplate_pricelist"),
        enabled: false,
        trigger: { kind: "folder", folder: null, pattern: "*.xlsx" },
        steps: [
          step({ kind: "priceListAnalyze", supplier, retries: 2 }),
          step({ kind: "condition", metric: "changes", op: ">", value: 0 }),
          step({ kind: "priceListApply" }),
          step({
            kind: "notify",
            message: t("wfTemplateMsg_pricelist"),
            level: "info",
          }),
        ],
      }),
    },
  ];

  return (
    <section className="panel">
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {info && <p className="notice">{info}</p>}
      <div className="toolbar">
        <button data-help-id="Automation.003"
          className="primary"
          onClick={() =>
            setEditor({
              def: {
                name: "",
                enabled: false,
                trigger: { kind: "manual" },
                steps: [],
              },
            })
          }
        >
          {t("wfCreate")}
        </button>
        <label className="inline-check">
          {t("wfFromTemplate")}
          <select data-help-id="Automation.004"
            aria-label={t("wfFromTemplate")}
            value=""
            onChange={(e) => {
              const found = templates.find((x) => x.id === e.target.value);
              if (found) setEditor({ def: found.make() });
            }}
          >
            <option value="">—</option>
            {templates.map((x) => (
              <option key={x.id} value={x.id}>
                {t(`wfTemplate_${x.id}` as Key)}
              </option>
            ))}
          </select>
        </label>
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Automation.005"
          disabled={busy}
          onClick={() =>
            void act<WorkflowRow | null>("workflowImport", {})
              .then((row) => {
                if (!row) return;
                setInfo(t("wfImported"));
                done();
              })
              .catch(fail)
          }
        >
          {t("wfImport")}
        </HelpButton>
      </div>
      {!workflows || workflows.length === 0 ? (
        <p>{t("wfNone")}</p>
      ) : (
        <Table
          headers={[
            t("wfEnabled"),
            t("wfName"),
            t("wfTrigger"),
            t("wfSteps"),
            t("wfLastRun"),
            t("wfScheduleNext"),
            "",
          ]}
          rows={workflows.map((w) => [
            <GuidedInput data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Automation.006"
              key="e"
              type="checkbox"
              checked={w.enabled}
              disabled={busy}
              aria-label={`${t("wfEnabled")}: ${w.name}`}
              onChange={(e) =>
                void act("workflowToggle", {
                  id: w.id,
                  enabled: e.target.checked,
                })
                  .then(done)
                  .catch(fail)
              }
            />,
            <strong key="n">{w.name}</strong>,
            triggerText(w.def),
            String(w.def.steps.length),
            w.lastRun ? (
              <span key="l" data-help-status={w.lastRun.status} tabIndex={0} className={"badge " + statusBadge(w.lastRun.status)}>
                {t(`wfRunStatus_${w.lastRun.status}` as Key)}
              </span>
            ) : (
              t("wfNever")
            ),
            w.schedule ? (
              w.schedule.state === "scheduled" && w.schedule.at
                ? new Date(w.schedule.at).toLocaleString()
                : t(`wfSchedule_${w.schedule.state}`)
            ) : "—",
            <span key="a" className="row-actions">
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Automation.007"
                disabled={busy}
                aria-label={`${t(w.def.steps.some(s=>s.kind==="tradePlan")?"wfTradeTest":"wfRun")}: ${w.name}`}
                onClick={() =>
                  void act(w.def.steps.some(s=>s.kind==="tradePlan")?"workflowRunFile":"workflowRun", { id: w.id })
                    .then((result) => {
                      if(result===null)return;
                      done();
                      showRuns();
                    })
                    .catch(fail)
                }
              >
                {t(w.def.steps.some(s=>s.kind==="tradePlan")?"wfTradeTest":"wfRun")}
              </HelpButton>
              <button data-help-id="Automation.008"
                aria-label={`${t("wfEdit")}: ${w.name}`}
                onClick={() => setEditor({ id: w.id, def: w.def })}
              >
                {t("wfEdit")}
              </button>
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Automation.009"
                disabled={busy}
                aria-label={`${t("wfExport")}: ${w.name}`}
                onClick={() =>
                  void act("workflowExport", { id: w.id })
                    .then(done)
                    .catch(fail)
                }
              >
                {t("wfExport")}
              </HelpButton>
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Automation.010"
                disabled={busy}
                aria-label={`${t("wfDelete")}: ${w.name}`}
                onClick={() =>
                  void confirm(t("wfDeleteConfirm")).then((yes) => {
                    if (yes)
                      void act("workflowDelete", { id: w.id })
                        .then(done)
                        .catch(fail);
                  })
                }
              >
                {t("wfDelete")}
              </HelpButton>
            </span>,
          ])}
        />
      )}
      {editor && (
        <WorkflowEditor
          id={editor.id}
          initial={editor.def}
          close={() => setEditor(null)}
          onSaved={() => {
            setInfo("");
            done();
          }}
        />
      )}
    </section>
  );
}

/** «5 с» или «2:05» (минуты:секунды) для долгих запусков. */
const duration = (run: RunSummary, seconds: string) => {
  if (!run.started || !run.finished) return "—";
  const s = Math.max(
    0,
    Math.round((Date.parse(run.finished) - Date.parse(run.started)) / 1000),
  );
  return s < 60
    ? `${s} ${seconds}`
    : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function Runs() {
  const { t, act, busy, automationChanged } = useUI();
  const [filter, setFilter] = useState<"" | "active" | "failed">("");
  // История отдаёт самые новые запуски не больше `limit`; «ровно столько, сколько запрошено» значит «возможно, есть ещё».
  const [limit, setLimit] = useState<number>(HISTORY_LIST.workflowRuns.page);
  const runs = useLive<RunSummary[]>(
    "workflowRuns",
    { status: filter || undefined, limit },
    [filter, limit],
  );
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState("");
  const fail = (e: unknown) => setError(message(e));
  return (
    <section className="panel">
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="toolbar">
        <label className="inline-check">
          {t("wfFilter")}
          <select data-help-id="Automation.011"
            aria-label={t("wfFilter")}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value as typeof filter);
              setLimit(HISTORY_LIST.workflowRuns.page);
            }}
          >
            <option value="">{t("wfFilterAll")}</option>
            <option value="active">{t("wfFilterActive")}</option>
            <option value="failed">{t("wfFilterFailed")}</option>
          </select>
        </label>
      </div>
      {!runs || runs.length === 0 ? (
        <p>{t("wfNoRuns")}</p>
      ) : (
        <Table
          headers={[
            t("wfStarted"),
            t("wfName"),
            t("wfRunFile"),
            t("wfLogStatus"),
            t("wfDuration"),
            "",
          ]}
          rows={runs.map((r) => [
            new Date(r.created).toLocaleString(),
            <strong key="n">{r.name}</strong>,
            r.file || "—",
            <span key="s" data-help-status={r.status} tabIndex={0} className={"badge " + statusBadge(r.status)}>
              {t(`wfRunStatus_${r.status}` as Key)}
            </span>,
            duration(r, t("wfSeconds")),
            <span key="a" className="row-actions">
              <button data-help-id="Automation.012"
                aria-label={`${t("wfDetails")}: ${r.name}`}
                onClick={() =>
                  void window.storeflow
                    .call<RunDetail>("workflowRunDetail", { id: r.id })
                    .then(setDetail)
                    .catch(fail)
                }
              >
                {t("wfDetails")}
              </button>
              {r.trade&&r.status==="failed"&&<HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Automation.013" disabled={busy} onClick={()=>void act("workflowRetryTrade",{id:r.id,confirm:true}).then(automationChanged).catch(fail)}>{t("wfTradeRetry")}</HelpButton>}
              {(r.status === "queued" || r.status === "awaiting" || (r.trade&&r.status==="running")) && (
                <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Automation.014"
                  disabled={busy}
                  aria-label={`${t("wfCancelRun")}: ${r.name}`}
                  onClick={() =>
                    void act("workflowCancel", { id: r.id })
                      .then(automationChanged)
                      .catch(fail)
                  }
                >
                  {t("wfCancelRun")}
                </HelpButton>
              )}
            </span>,
          ])}
        />
      )}
      <MoreRows
        shown={runs?.length ?? 0}
        limit={limit}
        max={HISTORY_LIST.workflowRuns.max}
        onMore={() =>
          setLimit((n) =>
            Math.min(
              n + HISTORY_LIST.workflowRuns.page,
              HISTORY_LIST.workflowRuns.max,
            ),
          )
        }
      />
      {detail && (
        <Modal title={detail.name} close={() => setDetail(null)}>
          <p>
            <span data-help-status={detail.status} tabIndex={0} className={"badge " + statusBadge(detail.status)}>
              {t(`wfRunStatus_${detail.status}` as Key)}
            </span>{" "}
            {detail.file && <code>{detail.file}</code>}
          </p>
          {detail.error && (
            <p className="error-text" role="alert">
              {localizedMessage(detail.error)}
            </p>
          )}
          {detail.tradeResult&&<section aria-label={t("wfTradeResult")}>
            <h3>{t("wfTradeResult")}</h3>
            <p>{detail.tradeResult.recipeName} · {detail.tradeResult.input} · {detail.tradeResult.sheet}</p>
            <p>{detail.tradeResult.output}</p>
            <dl><dt>{t("wfTradeRows")}</dt><dd>{detail.tradeResult.rows}</dd><dt>{t("wfTradeLines")}</dt><dd>{detail.tradeResult.lines}</dd><dt>{t("wfTradeQuantity")}</dt><dd>{detail.tradeResult.quantity}</dd></dl>
            <details><summary data-help-id="Automation.015">SHA-256</summary><p>{t("wfRunFile")}: {detail.tradeResult.inputHash}</p><p>{t("wfTradeRecipe")}: {detail.tradeResult.recipeHash}</p><p>{t("wfTradeResult")}: {detail.tradeResult.outputHash}</p></details>
            {detail.tradeResult.warnings.map((warning,i)=><p key={i}>{warning}</p>)}
          </section>}
          <Table
            headers={[
              t("wfLogTime"),
              t("wfLogStep"),
              t("wfLogStatus"),
              t("wfLogMessage"),
            ]}
            rows={detail.log.map((e) => [
              new Date(e.at).toLocaleTimeString(),
              `${e.step + 1}. ${t(`wfStep_${e.kind}` as Key)}`,
              <span
                key="s"
                className={
                  "badge " +
                  (e.status === "ok" || e.status === "approved"
                    ? "green"
                    : e.status === "failed" || e.status === "rejected"
                      ? "red"
                      : e.status === "retry" || e.status === "awaiting"
                        ? "amber"
                        : "")
                }
              >
                {t(`wfLog_${e.status}` as Key)}
              </span>,
              e.message,
            ])}
          />
        </Modal>
      )}
    </section>
  );
}

function Approvals() {
  const { t, act, busy, confirm, automationChanged } = useUI();
  const runs = useLive<RunSummary[]>("workflowRuns", {
    status: "awaiting",
    limit: HISTORY_LIST.workflowRuns.page,
  });
  const [error, setError] = useState("");
  const fail = (e: unknown) => setError(message(e));
  if (!runs || runs.length === 0)
    return (
      <section className="panel">
        <p>{t("wfNoApprovals")}</p>
      </section>
    );
  return (
    <section className="panel">
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {runs.map((r) => (
        <article key={r.id} className="wf-approval" aria-label={r.name}>
          <h3>{r.name}</h3>
          {r.approval && (
            <>
              <p>
                <strong>{r.approval.title}</strong>
              </p>
              <ul>
                {r.approval.lines.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
              <small>
                {t("wfWaitingSince")}{" "}
                {new Date(r.approval.since).toLocaleString()}
              </small>
            </>
          )}
          <div className="toolbar">
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Automation.016"
              className="primary"
              disabled={busy}
              aria-label={`${t("wfApprove")}: ${r.name}`}
              onClick={() =>
                void confirm(t("wfApproveConfirm")).then((yes) => {
                  if (yes)
                    void act("workflowApprove", { id: r.id, confirm: true })
                      .then(automationChanged)
                      .catch(fail);
                })
              }
            >
              {t("wfApprove")}
            </HelpButton>
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Automation.017"
              disabled={busy}
              aria-label={`${t("wfReject")}: ${r.name}`}
              onClick={() =>
                void act("workflowReject", { id: r.id })
                  .then(automationChanged)
                  .catch(fail)
              }
            >
              {t("wfReject")}
            </HelpButton>
          </div>
        </article>
      ))}
      <MoreRows shown={runs.length} limit={HISTORY_LIST.workflowRuns.page} />
    </section>
  );
}

function Notices() {
  const { t, act, busy, automationChanged } = useUI();
  const list = useLive<NotificationRow[]>("notifications", { limit: 100 });
  const [error, setError] = useState("");
  return (
    <section className="panel">
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="toolbar">
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!list?.some((n) => !n.read)) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Automation.018"
          disabled={busy || !list?.some((n) => !n.read)}
          onClick={() =>
            void act("notificationsRead", {})
              .then(automationChanged)
              .catch((e) => setError(message(e)))
          }
        >
          {t("wfMarkAllRead")}
        </HelpButton>
      </div>
      {!list || list.length === 0 ? (
        <p>{t("wfNoNotices")}</p>
      ) : (
        <ul className="wf-notices">
          {list.map((n) => (
            <li key={n.id} className={n.read ? "read" : "unread"}>
              <span
                className={
                  "badge " +
                  (n.level === "error"
                    ? "red"
                    : n.level === "warn"
                      ? "amber"
                      : "green")
                }
              >
                {new Date(n.created).toLocaleString()}
              </span>
              <strong>{n.title}</strong>
              <span>{n.body}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
