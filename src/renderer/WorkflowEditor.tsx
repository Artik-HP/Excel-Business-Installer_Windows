import { HelpButton } from "./HoverHelp";
import { GuidedInput, GuidedTextarea } from "./guidance";
import { useEffect, useRef, useState } from "react";
import { exportReports } from "../shared/primitives";
import { integrationIds } from "../shared/integrations";
import type { SyncProfile } from "../shared/connections";
import {
  compareOps,
  stepKinds,
  workflowDef,
  workflowMetrics,
  type FolderRow,
  type Step,
  type StepKind,
  type Trigger,
  type WorkflowDef,
} from "../shared/workflow";
import type { Key } from "./i18n";
import type {TradeRecipe} from "../shared/trading";
import { Field, Modal, useUI, errorText } from "./ui";

// Редактор сценария: название, когда запускать и список шагов из фиксированного набора.
const weekdayOrder = [1, 2, 3, 4, 5, 6, 0];
function SyncProfileField({
  value,
  onChange,
}: {
  value: string;
  onChange: (id: string) => void;
}) {
  const { t } = useUI();
  const [rows, setRows] = useState<SyncProfile[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void window.storeflow
      .call<SyncProfile[]>("connectionSyncList", {})
      .then((r) => {
        if (live) setRows(r);
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, []);
  return (
    <Field label={t("cxSyncProfile")}>
      <select data-help-id="WorkflowEditor.001" value={value} onChange={(e) => onChange(e.target.value)} required>
        <option value="">—</option>
        {rows.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name} · {r.fileName} ·{" "}
            {r.direction === "download" ? t("cxDownload") : t("cxUpload")}
          </option>
        ))}
      </select>
      <p className="footnote">{t("cxSyncHint")}</p>
      {error && <p role="alert">{error}</p>}
    </Field>
  );
}
type Defaults = { store: string; supplier: string };

const blankStep = (kind: StepKind, d: Defaults): Step => {
  const base = { id: crypto.randomUUID(), retries: 0, retryDelaySec: 60 };
  switch (kind) {
    case "tradePlan":
      return {...base,kind,recipeName:"",recipe:null,sheet:"Stock",headerRow:1,grouped:false,folder:null,name:"Trade-{date}"};
    case "cloudSync":
      return { ...base, kind, profile: "" };
    case "export":
      return {
        ...base,
        kind,
        what: { kind: "report", report: "sales" },
        format: "xlsx",
        days: 30,
        folder: null,
        name: "{what}-{date}",
      };
    case "backup":
      return { ...base, kind, folder: null };
    case "purchaseDrafts":
      return {
        ...base,
        kind,
        store: d.store,
        windowDays: 30,
        coverDays: 14,
        supplierChoice: "primary",
      };
    case "priceListAnalyze":
      return { ...base, kind, supplier: d.supplier };
    case "priceListApply":
      return { ...base, kind };
    case "condition":
      return { ...base, kind, metric: "lowStockCount", op: ">", value: 0 };
    case "notify":
      return { ...base, kind, message: "", level: "info" };
    case "send":
      return { ...base, kind, channel: "telegram", message: "", level: "info" };
  }
};
const blankTrigger = (kind: Trigger["kind"]): Trigger => {
  switch (kind) {
    case "manual":
      return { kind };
    case "interval":
      return { kind, minutes: 60 };
    case "daily":
      return { kind, time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] };
    case "folder":
      return { kind, folder: null, pattern: "*.xlsx" };
  }
};

/** Выбор уже известной папки или добавление новой через системный диалог. */
function TradeRecipeField({step,onChange}:{step:Extract<Step,{kind:"tradePlan"}>;onChange:(patch:Partial<Step>)=>void}){
  const {t}=useUI();const [items,setItems]=useState<{name:string;recipe:TradeRecipe}[]>([]);const [error,setError]=useState("");
  useEffect(()=>{let active=true;void window.storeflow.call<{name:string;recipe:TradeRecipe}[]>("tradeTemplates").then(rows=>{if(active)setItems(rows);}).catch(e=>{if(active)setError(errorText(e));});return()=>{active=false;};},[]);
  const choose=(name:string)=>{const found=items.find(i=>i.name===name);if(found)onChange({recipeName:name,recipe:found.recipe});};
  return <>
    <Field label={t("wfTradeRecipe")}><select data-help-id="WorkflowEditor.002" value={step.recipeName} onChange={e=>choose(e.target.value)}><option value="">—</option>{step.recipeName&&!items.some(i=>i.name===step.recipeName)&&<option value={step.recipeName}>{step.recipeName}</option>}{items.map(i=><option key={i.name} value={i.name}>{i.name}</option>)}</select></Field>
    <HelpButton data-help-disabled-reason={(!items.some(i=>i.name===step.recipeName)) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="WorkflowEditor.003" type="button" disabled={!items.some(i=>i.name===step.recipeName)} onClick={()=>choose(step.recipeName)}>{t("wfTradeRefresh")}</HelpButton>
    <p>{t("wfTradeRules")}: {step.recipe?.rules.length??0}</p><p className="footnote">{t("wfTradeSnapshot")}</p>{error&&<p role="alert">{error}</p>}
  </>;
}
function FolderField({
  label,
  value,
  folders,
  onPicked,
  onChange,
}: {
  label: string;
  value: string | null;
  folders: FolderRow[];
  onPicked: (row: FolderRow) => void;
  onChange: (id: string | null) => void;
}) {
  const { t, act, busy } = useUI();
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const pick = () => {
    const current = ++request.current;
    void act<FolderRow | null>("workflowFolderPick", {})
      .then((row) => {
        if (!row || request.current !== current) return;
        onPicked(row);
        onChange(row.id);
      })
      .catch(() => {});
  };
  return (
    <div className="wf-folder">
      <Field label={label}>
        <select data-help-id="WorkflowEditor.004"
          value={value ?? ""}
          onChange={(e) => {
            request.current++;
            onChange(e.target.value || null);
          }}
        >
          <option value="">{t("wfNoFolder")}</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id} title={f.path}>
              {f.label} — {f.path}
            </option>
          ))}
        </select>
      </Field>
      <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="WorkflowEditor.005"
        type="button"
        disabled={busy}
        aria-label={`${t("wfPickFolder")}: ${label}`}
        onClick={pick}
      >
        {t("wfPickFolder")}
      </HelpButton>
    </div>
  );
}

export function WorkflowEditor({
  id,
  initial,
  close,
  onSaved,
}: {
  id?: string;
  initial: WorkflowDef;
  close: () => void;
  onSaved: () => void;
}) {
  const { t, act, busy, data } = useUI();
  const [def, setDef] = useState<WorkflowDef>(initial);
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [error, setError] = useState("");
  const defaults: Defaults = {
    store: data.stores.find((s) => s.active)?.id ?? "",
    supplier: data.suppliers.find((s) => s.active)?.id ?? "",
  };
  useEffect(() => {
    void window.storeflow
      .call<FolderRow[]>("workflowFolders", {})
      .then(setFolders)
      .catch((e) => {
        // Пустой список папок и сбой чтения — разные вещи: причину показываем в редакторе.
        setFolders([]);
        setError(errorText(e));
      });
  }, []);
  const patchStep = (index: number, patch: Partial<Step>) =>
    setDef((d) => ({
      ...d,
      steps: d.steps.map((s, i) =>
        i === index ? ({ ...s, ...patch } as Step) : s,
      ),
    }));
  const move = (index: number, by: number) =>
    setDef((d) => {
      const steps = [...d.steps];
      const target = index + by;
      if (target < 0 || target >= steps.length) return d;
      [steps[index], steps[target]] = [steps[target], steps[index]];
      return { ...d, steps };
    });
  const addFolder = (row: FolderRow) =>
    setFolders((list) =>
      list.some((f) => f.id === row.id) ? list : [...list, row],
    );

  const save = () => {
    const parsed = workflowDef.safeParse(def);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const code = (issue as { params?: { code?: string } }).params?.code;
      // Без своего кода: называем раздел (название, «Когда» или шаг №), а не внутреннее имя поля.
      const sections: Record<string, Key> = {
        name: "wfName",
        trigger: "wfTrigger",
        steps: "wfSteps",
      };
      const [head, index] = issue.path.map(String);
      const where = [
        sections[head] ? t(sections[head]) : head,
        issue.path[1] !== undefined && /^\d+$/.test(index)
          ? `№ ${Number(index) + 1}`
          : "",
      ]
        .filter(Boolean)
        .join(" › ");
      setError(
        code ? t(`wfErr_${code}` as Key) : `${t("wfErrFields")}: ${where}`,
      );
      return;
    }
    setError("");
    void act("workflowSave", { id, workflow: parsed.data })
      .then(() => {
        onSaved();
        close();
      })
      .catch((e) => setError(errorText(e)));
  };

  const trigger = def.trigger;
  const setTrigger = (next: Trigger) =>
    setDef((d) => ({ ...d, trigger: next }));

  return (
    <Modal title={id ? t("wfEditorEdit") : t("wfEditorNew")} close={close}>
      <div className="wf-editor">
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <Field label={t("wfName")}>
          <GuidedInput data-help-id="WorkflowEditor.006"
            value={def.name}
            maxLength={120}
            onChange={(e) => {
              const name = e.target.value;
              setDef((d) => ({ ...d, name }));
            }}
          />
        </Field>
        <label className="inline-check">
          <GuidedInput data-help-id="WorkflowEditor.007"
            type="checkbox"
            checked={def.enabled}
            onChange={(e) => {
              const enabled = e.target.checked;
              setDef((d) => ({ ...d, enabled }));
            }}
          />
          {t("wfEnabled")}
        </label>

        <fieldset className="wf-block">
          <legend>{t("wfTrigger")}</legend>
          <Field label={t("wfTriggerType")}>
            <select data-help-id="WorkflowEditor.008"
              value={trigger.kind}
              onChange={(e) =>
                setTrigger(blankTrigger(e.target.value as Trigger["kind"]))
              }
            >
              {(["manual", "interval", "daily", "folder"] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`wfTrigger_${k}` as Key)}
                </option>
              ))}
            </select>
          </Field>
          {trigger.kind === "interval" && (
            <Field label={t("wfMinutes")}>
              <GuidedInput data-help-id="WorkflowEditor.009"
                type="number"
                min={5}
                max={10080}
                value={trigger.minutes}
                onChange={(e) =>
                  setTrigger({ ...trigger, minutes: Number(e.target.value) })
                }
              />
            </Field>
          )}
          {trigger.kind === "daily" && (
            <>
              <Field label={t("wfTime")}>
                <GuidedInput data-help-id="WorkflowEditor.010"
                  type="time"
                  value={trigger.time}
                  onChange={(e) =>
                    setTrigger({ ...trigger, time: e.target.value })
                  }
                />
              </Field>
              <fieldset className="checks">
                <legend>{t("wfWeekdays")}</legend>
                {weekdayOrder.map((d) => (
                  <label key={d} className="inline-check">
                    <GuidedInput data-help-id="WorkflowEditor.011"
                      type="checkbox"
                      checked={trigger.weekdays.includes(d)}
                      onChange={(e) =>
                        setTrigger({
                          ...trigger,
                          weekdays: e.target.checked
                            ? [...trigger.weekdays, d]
                            : trigger.weekdays.filter((x) => x !== d),
                        })
                      }
                    />
                    {t(`anWd${d}` as Key)}
                  </label>
                ))}
              </fieldset>
            </>
          )}
          {trigger.kind === "folder" && (
            <>
              <FolderField
                label={t("wfFolder")}
                value={trigger.folder}
                folders={folders}
                onPicked={addFolder}
                onChange={(folder) =>
                  setDef((d) =>
                    d.trigger.kind === "folder"
                      ? { ...d, trigger: { ...d.trigger, folder } }
                      : d,
                  )
                }
              />
              <Field label={t("wfPattern")}>
                <GuidedInput data-help-id="WorkflowEditor.012"
                  value={trigger.pattern}
                  maxLength={60}
                  onChange={(e) => {
                    const pattern = e.target.value;
                    setDef((d) =>
                      d.trigger.kind === "folder"
                        ? { ...d, trigger: { ...d.trigger, pattern } }
                        : d,
                    );
                  }}
                />
              </Field>
              <p className="footnote">
                {t("wfPatternHint")}. {t("wfFolderHint")}
              </p>
            </>
          )}
        </fieldset>

        <h3>{t("wfSteps")}</h3>
        {def.steps.map((s, i) => (
          <StepCard
            key={s.id}
            index={i}
            step={s}
            last={i === def.steps.length - 1}
            folders={folders}
            onPicked={addFolder}
            onChange={(patch) => patchStep(i, patch)}
            onMove={(by) => move(i, by)}
            onRemove={() =>
              setDef((d) => ({
                ...d,
                steps: d.steps.filter((x) => x.id !== s.id),
              }))
            }
          />
        ))}
        <Field label={t("wfStepAdd")}>
          <select data-help-id="WorkflowEditor.013"
            value=""
            onChange={(e) => {
              if (!e.target.value) return;
              const step = blankStep(e.target.value as StepKind, defaults);
              setDef((d) => ({ ...d, steps: [...d.steps, step] }));
            }}
          >
            <option value="">—</option>
            {stepKinds.map((k) => (
              <option key={k} value={k}>
                {t(`wfStep_${k}` as Key)}
              </option>
            ))}
          </select>
        </Field>

        <div className="toolbar">
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="WorkflowEditor.014" className="primary" disabled={busy} onClick={save}>
            {t("wfSave")}
          </HelpButton>
          <button data-help-id="WorkflowEditor.015" type="button" onClick={close}>
            {t("wfCancel")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function StepCard({
  index,
  step,
  last,
  folders,
  onPicked,
  onChange,
  onMove,
  onRemove,
}: {
  index: number;
  step: Step;
  last: boolean;
  folders: FolderRow[];
  onPicked: (row: FolderRow) => void;
  onChange: (patch: Partial<Step>) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
}) {
  const { t, data } = useUI();
  const title = `${index + 1}. ${t(`wfStep_${step.kind}` as Key)}`;
  const retryable = step.kind !== "condition" && step.kind !== "notify";
  return (
    <section className="wf-step" role="group" aria-label={title}>
      <div className="wf-step-head">
        <strong>{title}</strong>
        <span className="row-actions">
          <HelpButton data-help-disabled-reason={(index === 0) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="WorkflowEditor.016"
            type="button"
            disabled={index === 0}
            aria-label={`${t("wfStepUp")}: ${title}`}
            onClick={() => onMove(-1)}
          >
            ↑
          </HelpButton>
          <HelpButton data-help-disabled-reason={(last) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="WorkflowEditor.017"
            type="button"
            disabled={last}
            aria-label={`${t("wfStepDown")}: ${title}`}
            onClick={() => onMove(1)}
          >
            ↓
          </HelpButton>
          <button data-help-id="WorkflowEditor.018"
            type="button"
            aria-label={`${t("wfStepRemove")}: ${title}`}
            onClick={onRemove}
          >
            ×
          </button>
        </span>
      </div>

      {step.kind === "tradePlan" && <>
        <TradeRecipeField step={step} onChange={onChange}/>
        <div className="form-grid"><Field label={t("wfTradeSheet")}><GuidedInput data-help-id="WorkflowEditor.019" value={step.sheet} maxLength={31} onChange={e=>onChange({sheet:e.target.value})}/></Field><Field label={t("wfTradeHeader")}><GuidedInput data-help-id="WorkflowEditor.020" type="number" min={1} max={10000} value={step.headerRow} onChange={e=>onChange({headerRow:Number(e.target.value)})}/></Field></div>
        <label className="check"><GuidedInput data-help-id="WorkflowEditor.021" type="checkbox" checked={step.grouped} onChange={e=>onChange({grouped:e.target.checked})}/>{t("wfTradeGrouped")}</label>
        <FolderField label={t("wfTradeOutput")} value={step.folder} folders={folders} onPicked={onPicked} onChange={folder=>onChange({folder})}/>
        <Field label={t("wfFileName")}><GuidedInput data-help-id="WorkflowEditor.022" value={step.name} maxLength={80} onChange={e=>onChange({name:e.target.value})}/></Field>
        <p className="footnote">{t("wfTradeExample")}</p>
        <Field label={t("wfTradeExampleTable")}><GuidedTextarea data-help-id="WorkflowEditor.023" readOnly rows={3} value={"SKU\tStore\tStock\n001\tA\t20\n001\tB\t0"}/></Field>
      </>}
      {step.kind === "export" && (
        <>
          <div className="form-grid">
            <Field label={t("wfWhat")}>
              <select data-help-id="WorkflowEditor.024"
                value={step.what.kind}
                onChange={(e) => {
                  const k = e.target.value;
                  onChange({
                    what:
                      k === "report"
                        ? { kind: "report", report: "sales" }
                        : k === "management"
                          ? { kind: "management" }
                          : { kind: "priceList", priceKind: "retail" },
                    format:
                      k === "report"
                        ? step.format
                        : step.format === "csv"
                          ? "xlsx"
                          : step.format,
                  });
                }}
              >
                {(["report", "management", "priceList"] as const).map((k) => (
                  <option key={k} value={k}>
                    {t(`wfWhat_${k}` as Key)}
                  </option>
                ))}
              </select>
            </Field>
            {step.what.kind === "report" && (
              <Field label={t("wfReport")}>
                <select data-help-id="WorkflowEditor.025"
                  value={step.what.report}
                  onChange={(e) =>
                    onChange({
                      what: {
                        kind: "report",
                        report: e.target
                          .value as (typeof exportReports)[number],
                      },
                    })
                  }
                >
                  {exportReports.map((r) => (
                    <option key={r} value={r}>
                      {t(r as Key)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {step.what.kind === "priceList" && (
              <Field label={t("wfPriceKind")}>
                <select data-help-id="WorkflowEditor.026"
                  value={step.what.priceKind}
                  onChange={(e) =>
                    onChange({
                      what: {
                        kind: "priceList",
                        priceKind: e.target.value as "retail" | "wholesale",
                      },
                    })
                  }
                >
                  <option value="retail">{t("docRetail")}</option>
                  <option value="wholesale">{t("docWholesale")}</option>
                </select>
              </Field>
            )}
            <Field label={t("wfFormat")}>
              <select data-help-id="WorkflowEditor.027"
                value={step.format}
                onChange={(e) =>
                  onChange({ format: e.target.value as "xlsx" | "csv" | "pdf" })
                }
              >
                <option value="xlsx">XLSX</option>
                {step.what.kind === "report" && (
                  <option value="csv">CSV</option>
                )}
                <option value="pdf">PDF</option>
              </select>
            </Field>
            {step.what.kind !== "priceList" && (
              <Field label={t("wfDays")}>
                <GuidedInput data-help-id="WorkflowEditor.028"
                  type="number"
                  min={0}
                  max={3650}
                  value={step.days}
                  onChange={(e) => onChange({ days: Number(e.target.value) })}
                />
              </Field>
            )}
          </div>
          <FolderField
            label={t("wfFolder")}
            value={step.folder}
            folders={folders}
            onPicked={onPicked}
            onChange={(folder) => onChange({ folder })}
          />
          <Field label={t("wfFileName")}>
            <GuidedInput data-help-id="WorkflowEditor.029"
              value={step.name}
              maxLength={80}
              onChange={(e) => onChange({ name: e.target.value })}
            />
          </Field>
          <p className="footnote">{t("wfFileNameHint")}</p>
        </>
      )}

      {step.kind === "backup" && (
        <FolderField
          label={t("wfFolder")}
          value={step.folder}
          folders={folders}
          onPicked={onPicked}
          onChange={(folder) => onChange({ folder })}
        />
      )}

      {step.kind === "purchaseDrafts" && (
        <>
          <div className="form-grid">
            <Field label={t("wfStore")}>
              <select data-help-id="WorkflowEditor.030"
                value={step.store}
                onChange={(e) => onChange({ store: e.target.value })}
              >
                <option value="">—</option>
                {data.stores
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label={t("wfWindow")}>
              <select data-help-id="WorkflowEditor.031"
                value={step.windowDays}
                onChange={(e) =>
                  onChange({
                    windowDays: Number(e.target.value) as 7 | 30 | 60 | 90,
                  })
                }
              >
                {[7, 30, 60, 90].map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("wfCover")}>
              <GuidedInput data-help-id="WorkflowEditor.032"
                type="number"
                min={0}
                max={365}
                value={step.coverDays}
                onChange={(e) =>
                  onChange({ coverDays: Number(e.target.value) })
                }
              />
            </Field>
            <Field label={t("wfChoice")}>
              <select data-help-id="WorkflowEditor.033"
                value={step.supplierChoice}
                onChange={(e) =>
                  onChange({
                    supplierChoice: e.target.value as "primary" | "cheapest",
                  })
                }
              >
                <option value="primary">{t("wfChoice_primary")}</option>
                <option value="cheapest">{t("wfChoice_cheapest")}</option>
              </select>
            </Field>
          </div>
          <p className="footnote">{t("wfDraftsHint")}</p>
        </>
      )}

      {step.kind === "priceListAnalyze" && (
        <>
          <Field label={t("wfSupplier")}>
            <select data-help-id="WorkflowEditor.034"
              value={step.supplier}
              onChange={(e) => onChange({ supplier: e.target.value })}
            >
              <option value="">—</option>
              {data.suppliers
                .filter((s) => s.active)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </Field>
          <p className="footnote">{t("wfAnalyzeHint")}</p>
        </>
      )}

      {step.kind === "priceListApply" && (
        <p className="notice">{t("wfApplyHint")}</p>
      )}

      {step.kind === "condition" && (
        <>
          <div className="form-grid three">
            <Field label={t("wfMetric")}>
              <select data-help-id="WorkflowEditor.035"
                value={step.metric}
                onChange={(e) =>
                  onChange({
                    metric: e.target.value as (typeof workflowMetrics)[number],
                  })
                }
              >
                {workflowMetrics.map((m) => (
                  <option key={m} value={m}>
                    {t(`wfMetric_${m}` as Key)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("wfCompare")}>
              <select data-help-id="WorkflowEditor.036"
                value={step.op}
                onChange={(e) =>
                  onChange({
                    op: e.target.value as (typeof compareOps)[number],
                  })
                }
              >
                {compareOps.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("wfValue")}>
              <GuidedInput data-help-id="WorkflowEditor.037"
                type="number"
                min={0}
                value={step.value}
                onChange={(e) => onChange({ value: Number(e.target.value) })}
              />
            </Field>
          </div>
          <p className="footnote">{t("wfConditionHint")}</p>
        </>
      )}

      {step.kind === "notify" && (
        <>
          <Field label={t("wfMessage")}>
            <GuidedTextarea data-help-id="WorkflowEditor.038"
              rows={2}
              maxLength={300}
              value={step.message}
              onChange={(e) => onChange({ message: e.target.value })}
            />
          </Field>
          <Field label={t("wfLevel")}>
            <select data-help-id="WorkflowEditor.039"
              value={step.level}
              onChange={(e) =>
                onChange({ level: e.target.value as "info" | "warn" })
              }
            >
              <option value="info">{t("wfLevel_info")}</option>
              <option value="warn">{t("wfLevel_warn")}</option>
            </select>
          </Field>
          <p className="footnote">{t("wfMessageHint")}</p>
        </>
      )}

      {step.kind === "send" && (
        <>
          <div className="form-grid">
            <Field label={t("wfChannel")}>
              <select data-help-id="WorkflowEditor.040"
                value={step.channel}
                onChange={(e) =>
                  onChange({
                    channel: e.target.value as "telegram" | "webhook",
                  })
                }
              >
                {integrationIds.map((c) => (
                  <option key={c} value={c}>
                    {t(`wfChannel_${c}` as Key)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("wfLevel")}>
              <select data-help-id="WorkflowEditor.041"
                value={step.level}
                onChange={(e) =>
                  onChange({
                    level: e.target.value as "info" | "warn" | "error",
                  })
                }
              >
                <option value="info">{t("wfLevel_info")}</option>
                <option value="warn">{t("wfLevel_warn")}</option>
                <option value="error">{t("wfLevel_error")}</option>
              </select>
            </Field>
          </div>
          <Field label={t("wfMessage")}>
            <GuidedTextarea data-help-id="WorkflowEditor.042"
              rows={2}
              maxLength={1000}
              value={step.message}
              onChange={(e) => onChange({ message: e.target.value })}
            />
          </Field>
          <p className="footnote">
            {t("wfMessageHint")}. {t("wfSendHint")}
          </p>
        </>
      )}

      {step.kind === "cloudSync" && (
        <SyncProfileField
          value={step.profile}
          onChange={(profile) => onChange({ profile })}
        />
      )}

      {retryable && step.kind !== "priceListApply" && (
        <div className="form-grid">
          <Field label={t("wfRetries")}>
            <GuidedInput data-help-id="WorkflowEditor.043"
              type="number"
              min={0}
              max={5}
              value={step.retries}
              onChange={(e) => onChange({ retries: Number(e.target.value) })}
            />
          </Field>
          <Field label={t("wfRetryDelay")}>
            <GuidedInput data-help-id="WorkflowEditor.044"
              type="number"
              min={5}
              max={3600}
              value={step.retryDelaySec}
              onChange={(e) =>
                onChange({ retryDelaySec: Number(e.target.value) })
              }
            />
          </Field>
        </div>
      )}
    </section>
  );
}
