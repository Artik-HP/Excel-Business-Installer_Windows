import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useEffect, useRef, useState } from "react";
import type { GroupNode } from "../shared/rules";
import {
  presetNames,
  smartTableMappingSchema,
  type PresetName,
  type SmartMoveCatalog,
  type SmartMoveField,
  type SmartMoveParseResult,
  type SmartMovePlan,
  type SmartMoveRevertPreview,
  type SmartMoveRun,
  type SmartMoveSchema,
  type SmartMoveSpecInput,
  type SmartMoveTableCatalog,
  type SmartMoveTablePlan,
  type SmartMoveTableSuggestion,
  type SmartMoveTemplate,
  type SkipCode,
  type SmartTableMapping,
} from "../shared/smart-move";
import { smartRoles, type SmartRole } from "../shared/smart-synonyms";
import { fieldTopics } from "./guidance-data";
import type { TradeView } from "../shared/trading";
import { Field, Table, useUI, errorText } from "./ui";
import { RuleEditor } from "./RuleEditor";
import { HelpTooltip, OperationReminder } from "./guidance";
import { smartPresets, type SmartPreset } from "./smart-presets";
import type { Key } from "./i18n";
import {
  BUILTIN_METRICS,
  emptyDraft,
  fromSpec,
  needsOf,
  toSpec,
  type BlendPart,
  type Draft,
  type DraftErrors,
} from "./smart-draft";

type PlanResult = SmartMovePlan & Partial<Pick<SmartMoveTablePlan, "tradePlan" | "excluded">>;
type Option = { id: string; name: string };

/** Источник данных и выполнение плана: учёт программы или Excel-таблицы торгового сеанса. */
export type SmartRunner = {
  fields: SmartMoveField[];
  stores: Option[];
  preview: (spec: SmartMoveSpecInput) => Promise<PlanResult>;
  /** Выполняет подтверждённый план; возвращает сообщение об итоге. */
  run: (plan: PlanResult, spec: SmartMoveSpecInput, runId: string) => Promise<string>;
  canRun: (plan: PlanResult) => boolean;
  runLabel: string;
  /** Приоритеты и доли магазинов уже есть в столбцах таблицы: вводить их вручную не нужно. */
  fromColumns?: { priority?: boolean; percent?: boolean };
};

const fmt = (text: string, params: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
const NUMERIC = new Set(["qty", "money", "percent", "days", "count"]);

export function SmartMoveBuilder({
  runner,
  draft,
  setDraft,
  autoCalc,
  onDone,
}: {
  runner: SmartRunner;
  draft: Draft;
  setDraft: (draft: Draft) => void;
  autoCalc: number;
  onDone: () => void;
}) {
  const { t, busy, quantity, confirm } = useUI();
  const [step, setStep] = useState(0);
  const [plan, setPlan] = useState<PlanResult | null>(null);
  const [spec, setSpec] = useState<SmartMoveSpecInput | null>(null);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [calculating, setCalculating] = useState(false);
  const token = useRef(0),
    runId = useRef(crypto.randomUUID()),
    running = useRef(false);
  const steps = ["smStep1", "smStep2", "smStep3", "smStep4", "smStep5", "smStep6"] as const;

  const reset = () => {
    token.current++;
    setPlan(null);
    setSpec(null);
    setMessage("");
    setError("");
  };
  const up = (patch: Partial<Draft>) => {
    setDraft({ ...draft, ...patch });
    reset();
  };
  async function calculate() {
    const built = toSpec(draft, runner.fromColumns);
    setErrors(built.errors);
    if (!built.spec) {
      setError(t("smFixErrors"));
      setPlan(null);
      setStep(3);
      return;
    }
    const current = ++token.current;
    setCalculating(true);
    setError("");
    setMessage("");
    try {
      const result = await runner.preview(built.spec);
      if (current !== token.current) return;
      runId.current = crypto.randomUUID();
      setSpec(built.spec);
      setPlan(result);
    } catch (e) {
      if (current === token.current) setError(errorText(e));
    } finally {
      if (current === token.current) setCalculating(false);
    }
  }
  // черновик могли заменить снаружи (сценарий, заготовка): показанный расчёт относится к прежнему заданию.
  // Эффект стоит перед автоматическим расчётом, чтобы сброс не отменял только что начатый расчёт.
  useEffect(() => {
    if (!plan) return;
    const built = toSpec(draft, runner.fromColumns);
    if (!built.spec || JSON.stringify(built.spec) !== JSON.stringify(spec)) reset();
    // сравнение нужно только при смене черновика
  }, [draft]);
  useEffect(() => {
    if (!autoCalc) return;
    setStep(4);
    void calculate();
    // calculate читает актуальный черновик, установленный в том же обновлении
  }, [autoCalc]);
  useEffect(() => () => void token.current++, []);

  async function run() {
    if (!plan || !spec || running.current || !runner.canRun(plan)) return;
    running.current = true;
    const current = token.current;
    try {
      const docs = new Set(plan.lines.map((l) => `${l.from}\u0000${l.to}`)).size;
      const hint = draft.receive ? t("smRunReceivedNow") : t("smRunTransit");
      if (
        !(await confirm(
          fmt(t("smRunConfirm"), { docs, lines: plan.lines.length, qty: quantity(plan.summary.quantity), hint }),
        ))
      )
        return;
      if (current !== token.current) return;
      const done = await runner.run(plan, spec, runId.current);
      if (current !== token.current) return;
      setMessage(done);
      setPlan(null);
      setSpec(null);
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      running.current = false;
    }
  }

  const stores = runner.stores;
  const metricOptions = [
    ...BUILTIN_METRICS.map((m) => ({ value: m as string, label: t(`smMetric_${m}` as Key) })),
    ...runner.fields
      .filter((f) => NUMERIC.has(f.type))
      .map((f) => ({ value: f.name, label: `${f.name}` })),
  ];
  const needs = needsOf(draft);
  const headers = runner.fields.map((f) => f.name);
  const bad = (k: keyof Draft | "strategy") => (errors[k] ? { "aria-invalid": true as const } : {});

  const scopeEditor = (
    title: string,
    hint: string,
    mode: Draft["sourceMode"],
    list: string[],
    onMode: (m: Draft["sourceMode"]) => void,
    onList: (l: string[]) => void,
    invalid: boolean,
  ) => (
    <fieldset className="panel">
      <legend>{title}</legend>
      <p className="footnote">{hint}</p>
      <div className="row-actions" role="radiogroup" aria-label={title}>
        {(["all", "only", "except"] as const).map((m) => (
          <label className="inline-check" key={m}>
            <GuidedInput data-help-id="SmartMove.001" type="radio" name={title} checked={mode === m} onChange={() => onMode(m)} />
            {t(m === "all" ? "smScopeAll" : m === "only" ? "smScopeOnly" : "smScopeExcept")}
          </label>
        ))}
      </div>
      {mode !== "all" &&
        (stores.length ? (
          <div className="sm-stores" role="group" aria-label={t("smPickStores")} aria-invalid={invalid || undefined}>
            {stores.map((s) => (
              <label className="inline-check" key={s.id}>
                <GuidedInput data-help-id="SmartMove.002"
                  type="checkbox"
                  checked={list.includes(s.id)}
                  onChange={(e) => onList(e.target.checked ? [...list, s.id] : list.filter((x) => x !== s.id))}
                />
                {s.name}
              </label>
            ))}
          </div>
        ) : (
          <p className="footnote">{t("smNoStores")}</p>
        ))}
      {invalid && (
        <p role="alert" className="error-text">
          {t("smPickStores")}
        </p>
      )}
    </fieldset>
  );

  const decimal = (key: keyof Draft, label: Key) => (
    <Field label={t(label)} help={fieldTopics[label]}>
      <GuidedInput data-help-key={label} data-help-id="SmartMove.003"
        inputMode="decimal"
        maxLength={20}
        value={draft[key] as string}
        onChange={(e) => up({ [key]: e.target.value } as Partial<Draft>)}
        {...bad(key)}
      />
    </Field>
  );
  const metricSelect = (value: string, label: string, onChange: (v: string) => void) => (
    <Field label={label}>
      <select data-help-id="SmartMove.004" value={value} onChange={(e) => onChange(e.target.value)}>
        {metricOptions.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
        {!metricOptions.some((o) => o.value === value) && <option value={value}>{value}</option>}
      </select>
    </Field>
  );
  const presetSelect = (value: PresetName, label: string, onChange: (v: PresetName) => void) => (
    <Field label={label}>
      <select data-help-id="SmartMove.005" value={value} onChange={(e) => onChange(e.target.value as PresetName)}>
        {presetNames.map((p) => (
          <option key={p} value={p}>
            {t(`smPreset_${p}` as Key)}
          </option>
        ))}
      </select>
    </Field>
  );
  const splitSum = draft.split.reduce((n, p) => n + (Number(p.share) || 0), 0);

  return (
    <div
      className="sm-builder"
      onKeyDown={(e) => {
        // Alt + ← / → : шаги конструктора; поля ввода не перехватываются без Alt
        if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (e.key === "ArrowRight" && step < steps.length - 1) {
          e.preventDefault();
          const next = step + 1;
          setStep(next);
          if (next === 4 && !plan && !calculating) void calculate();
        } else if (e.key === "ArrowLeft" && step > 0) {
          e.preventDefault();
          setStep(step - 1);
        }
      }}
    >
      <div role="group" aria-label={t("smSteps")}>
        <ol className="tabs sm-steps">
          {steps.map((key, i) => (
            <li key={key}>
              <button data-help-key={key} data-help-id="SmartMove.006"
                type="button"
                className={step === i ? "active" : ""}
                aria-current={step === i ? "step" : undefined}
                onClick={() => {
                  setStep(i);
                  if (i === 4 && !plan && !calculating) void calculate();
                }}
              >
                {t(key)}
              </button>
            </li>
          ))}
        </ol>
      </div>
      {message && (
        <p role="status" className="sm-done">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      <fieldset disabled={busy || calculating} className="sm-panel">
        {step === 0 &&
          <><p className="context-help">{t("smSourcesTitle")} <HelpTooltip id="sources" /></p>{scopeEditor(t("smSourcesTitle"), t("smSourcesHint"), draft.sourceMode, draft.sources, (m) => up({ sourceMode: m }), (l) => up({ sources: l }), !!errors.sources)}</>}
        {step === 1 && (
          <section className="panel">
            <h3>{t("smFilterTitle")}</h3>
            <p className="footnote">{t("smFilterHint")}</p>
            {!draft.filter.rules.length && <p className="footnote">{t("smFilterNone")}</p>}
            <RuleEditor extended headers={headers} rule={draft.filter} onChange={(g: GroupNode) => up({ filter: g })} />
          </section>
        )}
        {step === 2 && (
          <>
            <p className="context-help">{t("smTargetsTitle")} <HelpTooltip id="targets" /></p>
            {scopeEditor(t("smTargetsTitle"), t("smTargetsHint"), draft.targetMode, draft.targets, (m) => up({ targetMode: m }), (l) => up({ targets: l }), !!errors.targets)}
            <details className="panel">
              <summary data-help-id="SmartMove.007">{t("smTargetFilterTitle")}</summary>
              <RuleEditor extended headers={headers} rule={draft.targetFilter} onChange={(g: GroupNode) => up({ targetFilter: g })} />
            </details>
          </>
        )}
        {step === 3 && (
          <>
            <section className="panel">
              <h3>{t("smStrategyTitle")}</h3>
              <div className="form-grid">
                <Field label={t("smStrategyKind")}>
                  <select data-help-id="SmartMove.008" value={draft.strategyKind} onChange={(e) => up({ strategyKind: e.target.value as Draft["strategyKind"] })}>
                    <option value="preset">{t("smKindPreset")}</option>
                    <option value="split">{t("smKindSplit")}</option>
                    <option value="ranked">{t("smKindRanked")}</option>
                    <option value="blend">{t("smKindBlend")}</option>
                  </select>
                </Field>
                {draft.strategyKind === "preset" && presetSelect(draft.preset, t("smPresetLabel"), (preset) => up({ preset }))}
              </div>
              {draft.strategyKind === "split" && (
                <div role="group" aria-label={t("smSplitTitle")}>
                  {draft.split.map((part, i) => (
                    <div className="form-grid" key={i}>
                      <Field label={`${t("smSplitShare")} ${i + 1}`}>
                        <GuidedInput data-help-id="SmartMove.009"
                          inputMode="numeric"
                          maxLength={3}
                          value={part.share}
                          onChange={(e) => up({ split: draft.split.map((p, j) => (j === i ? { ...p, share: e.target.value } : p)) })}
                        />
                      </Field>
                      {presetSelect(part.preset, `${t("smSplitRule")} ${i + 1}`, (preset) =>
                        up({ split: draft.split.map((p, j) => (j === i ? { ...p, preset } : p)) }),
                      )}
                      {draft.split.length > 2 && (
                        <button data-help-id="SmartMove.010" type="button" onClick={() => up({ split: draft.split.filter((_, j) => j !== i) })}>
                          {t("smSplitRemove")}
                        </button>
                      )}
                    </div>
                  ))}
                  <p className={splitSum === 100 ? "footnote" : "error-text"} role="status">
                    {fmt(t("smSplitSum"), { n: splitSum })}
                  </p>
                  {draft.split.length < 4 && (
                    <button data-help-id="SmartMove.011" type="button" onClick={() => up({ split: [...draft.split, { share: "", preset: "equal" }] })}>
                      {t("smSplitAdd")}
                    </button>
                  )}
                </div>
              )}
              {(draft.strategyKind === "ranked" || draft.strategyKind === "blend") && (
                <div role="group" aria-label={t("smRankedTitle")}>
                  <p className="footnote">{t("smRankedTitle")}</p>
                  {(draft.strategyKind === "ranked" ? draft.ranked : draft.blend).map((k, i) => {
                    const patch = (p: object) =>
                      draft.strategyKind === "ranked"
                        ? up({ ranked: draft.ranked.map((x, j) => (j === i ? { ...x, ...p } : x)) })
                        : up({ blend: draft.blend.map((x, j) => (j === i ? { ...x, ...p } : x)) });
                    return (
                      <div className="form-grid" key={i}>
                        {metricSelect(k.metric, `${t("smMetric")} ${i + 1}`, (metric) => patch({ metric }))}
                        <Field label={`${t("smDir")} ${i + 1}`}>
                          <select data-help-id="SmartMove.012" value={k.dir} onChange={(e) => patch({ dir: e.target.value })}>
                            <option value="asc">{t("smAsc")}</option>
                            <option value="desc">{t("smDesc")}</option>
                          </select>
                        </Field>
                        {draft.strategyKind === "blend" && (
                          <Field label={`${t("smWeight")} ${i + 1}`}>
                            <GuidedInput data-help-id="SmartMove.013"
                              inputMode="numeric"
                              maxLength={3}
                              value={(k as Partial<BlendPart>).weight ?? ""}
                              onChange={(e) => patch({ weight: e.target.value })}
                            />
                          </Field>
                        )}
                      </div>
                    );
                  })}
                  <div className="row-actions">
                    <HelpButton data-help-disabled-reason={((draft.strategyKind === "ranked" ? draft.ranked : draft.blend).length >= 4) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="SmartMove.014"
                      type="button"
                      disabled={(draft.strategyKind === "ranked" ? draft.ranked : draft.blend).length >= 4}
                      onClick={() =>
                        draft.strategyKind === "ranked"
                          ? up({ ranked: [...draft.ranked, { metric: "stock", dir: "asc" }] })
                          : up({ blend: [...draft.blend, { metric: "stock", dir: "asc", weight: "10" }] })
                      }
                    >
                      {t("smAddKey")}
                    </HelpButton>
                    {(draft.strategyKind === "ranked" ? draft.ranked : draft.blend).length > (draft.strategyKind === "ranked" ? 1 : 2) && (
                      <button data-help-id="SmartMove.015"
                        type="button"
                        onClick={() =>
                          draft.strategyKind === "ranked"
                            ? up({ ranked: draft.ranked.slice(0, -1) })
                            : up({ blend: draft.blend.slice(0, -1) })
                        }
                      >
                        {t("smSplitRemove")}
                      </button>
                    )}
                  </div>
                  <Field label={t("smFill")}>
                    <select data-help-id="SmartMove.016" value={draft.fill} onChange={(e) => up({ fill: e.target.value as Draft["fill"] })}>
                      <option value="auto">{t("smFillAuto")}</option>
                      <option value="sequential">{t("smFillSeq")}</option>
                      <option value="spread">{t("smFillSpread")}</option>
                    </select>
                  </Field>
                </div>
              )}
              {(needs.priority || needs.percent) && (
                <div role="group" aria-label={needs.priority ? t("smPriorities") : t("smPercents")}>
                  <p className={errors.priority || errors.percentByStore ? "error-text" : "footnote"}>{t("smStoreParamNeeded")}</p>
                  {needs.priority && <h4>{t("smPriorities")}</h4>}
                  {needs.priority &&
                    stores.map((s) => (
                      <Field key={"p" + s.id} label={`${t("smPriorities")}: ${s.name}`}>
                        <GuidedInput data-help-id="SmartMove.017"
                          inputMode="numeric"
                          maxLength={4}
                          value={draft.priority[s.id] ?? ""}
                          onChange={(e) => up({ priority: { ...draft.priority, [s.id]: e.target.value } })}
                        />
                      </Field>
                    ))}
                  {needs.percent && <h4>{t("smPercents")}</h4>}
                  {needs.percent &&
                    stores.map((s) => (
                      <Field key={"c" + s.id} label={`${t("smPercents")}: ${s.name}`}>
                        <GuidedInput data-help-id="SmartMove.018"
                          inputMode="numeric"
                          maxLength={3}
                          value={draft.percentByStore[s.id] ?? ""}
                          onChange={(e) => up({ percentByStore: { ...draft.percentByStore, [s.id]: e.target.value } })}
                        />
                      </Field>
                    ))}
                </div>
              )}
            </section>
            <section className="panel">
              <h3>{t("smQuantityTitle")}</h3>
              <div className="form-grid">
                <Field label={t("smQuantityTitle")}>
                  <select data-help-id="SmartMove.019" value={draft.quantityMode} onChange={(e) => up({ quantityMode: e.target.value as Draft["quantityMode"] })}>
                    <option value="all">{t("smQtyAll")}</option>
                    <option value="fixed">{t("smQtyFixed")}</option>
                    <option value="percent">{t("smQtyPercent")}</option>
                  </select>
                </Field>
                {draft.quantityMode === "fixed" && decimal("fixedQty", "smQtyFixedValue")}
                {draft.quantityMode === "percent" && decimal("percent", "smQtyPercentValue")}
                {draft.quantityMode === "fixed" && (
                  <Field label={t("smShortage")}>
                    <select data-help-id="SmartMove.020" value={draft.shortage} onChange={(e) => up({ shortage: e.target.value as Draft["shortage"] })}>
                      <option value="clamp">{t("smShortageClamp")}</option>
                      <option value="skip">{t("smShortageSkip")}</option>
                    </select>
                  </Field>
                )}
              </div>
            </section>
            <section className="panel">
              <h3>{t("smConstraints")}</h3>
              <div className="form-grid">
                {decimal("keepMin", "smKeepMin")}
                {decimal("targetStock", "smTargetStock")}
                {decimal("maxAtTarget", "smMaxAtTarget")}
                {decimal("minBatch", "smMinBatch")}
                {decimal("pack", "smPack")}
                <Field label={t("smMaxRecipients")}>
                  <GuidedInput data-help-id="SmartMove.021" inputMode="numeric" maxLength={3} value={draft.maxRecipients} onChange={(e) => up({ maxRecipients: e.target.value })} {...bad("maxRecipients")} />
                </Field>
                <Field label={t("smPeriod")}>
                  <GuidedInput data-help-id="SmartMove.022" inputMode="numeric" maxLength={4} value={draft.periodDays} onChange={(e) => up({ periodDays: e.target.value })} {...bad("periodDays")} />
                </Field>
                <Field label={t("smCover")}>
                  <GuidedInput data-help-id="SmartMove.023" inputMode="numeric" maxLength={4} value={draft.coverDays} onChange={(e) => up({ coverDays: e.target.value })} {...bad("coverDays")} />
                </Field>
                <Field label={t("smMissing")}>
                  <select data-help-id="SmartMove.024" value={draft.missingData} onChange={(e) => up({ missingData: e.target.value as Draft["missingData"] })}>
                    {(["deprioritize", "exclude", "reject", "zero"] as const).map((m) => (
                      <option key={m} value={m}>
                        {t(`smMissing_${m}` as Key)}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <p className="footnote">{t("smMissingHint")}</p>
              <label className="inline-check">
                <GuidedInput data-help-id="SmartMove.025" type="checkbox" checked={draft.respectMin} onChange={(e) => up({ respectMin: e.target.checked })} />
                {t("smRespectMin")}
              </label>
              <HelpTooltip id="keepMin" />
              <label className="inline-check">
                <GuidedInput data-help-id="SmartMove.026" type="checkbox" checked={draft.respectMax} onChange={(e) => up({ respectMax: e.target.checked })} />
                {t("smRespectMax")}
              </label>
              <HelpTooltip id="maxAtTarget" />
              <label className="inline-check">
                <GuidedInput data-help-id="SmartMove.027" type="checkbox" checked={draft.respectPack} onChange={(e) => up({ respectPack: e.target.checked })} />
                {t("smRespectPack")}
              </label>
              <HelpTooltip id="pack" />
            </section>
            <section className="panel">
              <h3>{t("smExecution")}</h3>
              <div className="form-grid">
                <Field label={t("smName")}>
                  <GuidedInput data-help-id="SmartMove.028" maxLength={200} value={draft.name} onChange={(e) => up({ name: e.target.value })} />
                </Field>
                <Field label={t("smNote")}>
                  <GuidedInput data-help-id="SmartMove.029" maxLength={500} value={draft.note} onChange={(e) => up({ note: e.target.value })} />
                </Field>
                <Field label={t("lotPolicy")}>
                  <select data-help-id="SmartMove.030" value={draft.lotPolicy} onChange={(e) => up({ lotPolicy: e.target.value as Draft["lotPolicy"] })}>
                    <option value="fefo">{t("lotFEFO")}</option>
                    <option value="fifo">{t("lotFIFO")}</option>
                  </select>
                </Field>
              </div>
              <label className="inline-check">
                <GuidedInput data-help-id="SmartMove.031" type="checkbox" checked={draft.receive} onChange={(e) => up({ receive: e.target.checked })} />
                {t("smReceive")}
              </label>
              <HelpTooltip id="receive" />
              <p className="footnote">{t("smReceiveHint")}</p>
            </section>
          </>
        )}
        {step === 4 && (
          <PreviewPanel
            plan={plan}
            calculating={calculating}
            onCalculate={() => void calculate()}
            quantity={quantity}
          />
        )}
        {step === 5 && (
          <section className="panel">
            <h3>{t("smRunTitle")}</h3>
            {plan && plan.ok && plan.lines.length ? (
              <>
                <p>
                  {fmt(t("smRunConfirm"), {
                    docs: new Set(plan.lines.map((l) => `${l.from}\u0000${l.to}`)).size,
                    lines: plan.lines.length,
                    qty: quantity(plan.summary.quantity),
                    hint: draft.receive ? t("smRunReceivedNow") : t("smRunTransit"),
                  })}
                </p>
                <p className="footnote">{t("smRunUndoHint")}</p>
              </>
            ) : (
              <p className="footnote">{t("smRunNothing")}</p>
            )}
            <HelpButton data-help-disabled-reason={(!plan) ? "Сначала получите актуальный предпросмотр без ошибок и выберите результат." : (!runner.canRun(plan)) ? "Сначала получите актуальный предпросмотр без ошибок и выберите результат." : ""} data-help-id="SmartMove.032" className="primary" disabled={!plan || !runner.canRun(plan)} onClick={() => void run()}>
              {runner.runLabel}
            </HelpButton>
          </section>
        )}
      </fieldset>
      <div className="row-actions">
        <HelpButton data-help-disabled-reason={(step === 0) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="SmartMove.033" type="button" disabled={step === 0} onClick={() => setStep(step - 1)}>
          {t("smBack")}
        </HelpButton>
        <HelpButton data-help-disabled-reason={(step === steps.length - 1) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="SmartMove.034"
          type="button"
          disabled={step === steps.length - 1}
          onClick={() => {
            const next = step + 1;
            setStep(next);
            if (next === 4 && !plan && !calculating) void calculate();
          }}
        >
          {t("smNext")}
        </HelpButton>
      </div>
      <p className="footnote">{t("smKeys")}</p>
    </div>
  );
}

function PreviewPanel({
  plan,
  calculating,
  onCalculate,
  quantity,
}: {
  plan: PlanResult | null;
  calculating: boolean;
  onCalculate: () => void;
  quantity: (v: number) => string;
}) {
  const { t } = useUI();
  return (
    <section className="panel" aria-label={t("smStep5")}>
      <OperationReminder />
      <p className="context-help">{t("smStep5")} <HelpTooltip id="preview" /></p>
      <HelpButton data-help-disabled-reason={(calculating) ? "Дождитесь завершения текущей операции." : ""} data-help-id="SmartMove.035" className="primary" disabled={calculating} onClick={onCalculate}>
        {calculating ? t("smCalculating") : t("smCalculate")}
      </HelpButton>
      {!plan && !calculating && <p className="footnote">{t("smPreviewEmpty")}</p>}
      {plan && (
        <>
          {plan.problems.length > 0 && (
            <div role="alert" className="sm-problems">
              <h3>{t("smProblems")}</h3>
              <ul>
                {plan.problems.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            </div>
          )}
          {plan.warnings.length > 0 && (
            <div role="status" className="sm-warnings">
              <h3>{t("smWarnings")}</h3>
              <ul>
                {plan.warnings.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            </div>
          )}
          <h3>{t("smRules")}</h3>
          <ul className="sm-rules">
            {plan.rules.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
          <h3>{t("smFacts")}</h3>
          <dl className="sm-facts">
            <dt>{t("smFactSelected")}</dt>
            <dd>{plan.summary.selectedRows}</dd>
            <dt>{t("smFactProducts")}</dt>
            <dd>{plan.summary.movedProducts}</dd>
            <dt>{t("smFactLines")}</dt>
            <dd>{plan.summary.lines}</dd>
            <dt>{t("smFactMoved")}</dt>
            <dd>{quantity(plan.summary.quantity)}</dd>
            <dt>{t("smFactLeftover")}</dt>
            <dd>{quantity(plan.summary.leftover)}</dd>
          </dl>
          {plan.lines.length > 0 && (
            <>
              <h3>{t("smLines")}</h3>
              <Table
                headers={[t("sku"), t("name"), t("smFrom"), t("smTo"), t("smQty"), t("smSenderAfter"), t("smTargetAfter"), t("smRank"), t("smWhy"), "Подробности"]}
                rows={plan.lines.map((l) => [
                  l.sku,
                  l.name,
                  l.fromName,
                  l.toName,
                  quantity(l.qty),
                  quantity(l.sourceAfter),
                  quantity(l.targetAfter),
                  l.rank ? `${l.rank}/${l.of}` : "—",
                  l.reason,
                  <details key={`${l.sku}-${l.from}-${l.to}`} className="plan-line-details"><summary data-help-id="SmartMove.036">Расчёт: {l.sku}</summary>
                    <p>{l.fromName}: {quantity(l.sourceBefore)} → {quantity(l.sourceAfter)}. {l.toName}: {quantity(l.targetBefore)} → {quantity(l.targetAfter)}.</p>
                    <p>{l.reason}</p>
                    <dl>{l.factors.map((factor, i) => <div key={i}><dt>{factor.key === "sales" ? "Продажи" : factor.key === "stock" ? "Доступно с ожидаемым приходом" : factor.key === "cap" ? "Вместимость" : factor.key}</dt><dd>{factor.value === null ? "Нет данных" : String(factor.value)}</dd></div>)}</dl>
                  </details>,
                ])}
              />
            </>
          )}
          {plan.summary.stores.length > 0 && (
            <>
              <h3>{t("smStores")}</h3>
              <Table
                headers={[t("store"), t("smStoreBefore"), t("smSent"), t("smReceived"), t("smStoreAfter")]}
                rows={plan.summary.stores.map((s) => [s.name, quantity(s.before), quantity(s.sent), quantity(s.received), quantity(s.after)])}
              />
            </>
          )}
          {plan.leftovers.length > 0 && (
            <>
              <h3>{t("smLeftovers")}</h3>
              <Table
                headers={[t("sku"), t("name"), t("smQty"), t("smSkipReason")]}
                rows={plan.leftovers.map((l) => [l.sku, l.name, quantity(l.qty), l.reason])}
              />
            </>
          )}
          {plan.skipped.length > 0 && (
            <>
              <h3>{t("smSkipped")}</h3>
              <Table
                headers={[t("smSkipReason"), t("smSkipCount"), t("smSkipExample")]}
                rows={plan.skipped.map((s) => [
                  t(`smSkip_${s.code as SkipCode}` as Key),
                  s.count,
                  s.examples
                    .slice(0, 3)
                    .map((e) => [e.sku, e.store, e.detail].filter(Boolean).join(" · "))
                    .join("; "),
                ])}
              />
            </>
          )}
          {plan.excluded && plan.excluded.length > 0 && (
            <>
              <h3>{t("smExcludedTitle")}</h3>
              <Table
                headers={[t("smSkipReason"), t("smSkipCount"), t("smSkipExample")]}
                rows={plan.excluded.map((e) => [e.reason, e.count, e.examples.slice(0, 3).join("; ")])}
              />
            </>
          )}
        </>
      )}
    </section>
  );
}

// ---------- история и откат ----------
function History({ tick, onRepeat }: { tick: number; onRepeat: (spec: SmartMoveRun["spec"]) => void }) {
  const { t, act, confirm, data, quantity } = useUI();
  const [runs, setRuns] = useState<SmartMoveRun[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    let valid = true;
    void window.storeflow
      .call<SmartMoveRun[]>("smartMoveRuns", { limit: 50 })
      .then((v) => valid && setRuns(v))
      .catch((e) => valid && setError(errorText(e)));
    return () => {
      valid = false;
    };
  }, [tick, data]);
  async function revert(run: SmartMoveRun) {
    setError("");
    setMessage("");
    try {
      const preview = await act<SmartMoveRevertPreview>("smartMoveRevertPreview", { run: run.id });
      if (!preview.feasible) {
        setError(`${t("smRevertBlocked")}: ${preview.problems.join("; ")}`);
        return;
      }
      if (!(await confirm(`${t("smRevertConfirm")} ${preview.warnings.join(" ")}`.trim()))) return;
      await act("smartMoveRevert", { run: run.id, confirm: true });
      setMessage(t("smRevertDone"));
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <section className="panel" aria-label={t("smHistory")}>
      <h3>{t("smHistory")}</h3>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {runs.length === 0 ? (
        <p className="footnote">{t("smHistoryEmpty")}</p>
      ) : (
        <Table
          headers={[t("smColDate"), t("smColName"), t("smColOrigin"), t("smColLines"), t("smColQty"), t("smColStatus"), t("actions")]}
          rows={runs.map((r) => [
            r.created.slice(0, 16).replace("T", " "),
            r.name || r.id.slice(0, 8),
            t(`smOrigin_${r.origin}` as Key),
            r.summary.lines,
            quantity(r.summary.quantity),
            t(`smStatus_${r.status}` as Key),
            <span className="row-actions" key="actions">
              <button data-help-topic="strategy" onClick={() => onRepeat(r.spec)}>{t("smRepeatSettings")}</button>
              {r.status === "posted" && (
                <button data-help-id="SmartMove.037" onClick={() => void revert(r)}>{t("smRevert")}</button>
              )}
            </span>,
          ])}
        />
      )}
    </section>
  );
}

// ---------- сценарии и текст ----------
function Scenarios({ draft, setDraft, presets }: { draft: Draft; setDraft: (d: Draft) => void; presets: SmartPreset[] }) {
  const { t, act } = useUI();
  const [list, setList] = useState<SmartMoveTemplate[]>([]);
  const [pick, setPick] = useState("");
  const [preset, setPreset] = useState("");
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let valid = true;
    void window.storeflow
      .call<SmartMoveTemplate[]>("smartMoveTemplates", {})
      .then((v) => valid && setList(v))
      .catch((e) => valid && setError(errorText(e)));
    return () => {
      valid = false;
    };
  }, []);
  const safe = (job: () => Promise<void>) => {
    setError("");
    setMessage("");
    void job().catch((e) => setError(errorText(e)));
  };
  return (
    <details className="panel">
      <summary data-help-id="SmartMove.038">{t("smScenarios")}</summary>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <div className="form-grid">
        <Field label={t("smPresetPick")}>
          <select data-help-id="SmartMove.039" value={preset} onChange={(e) => setPreset(e.target.value)}>
            <option value="">—</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {t(p.label)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("smScenarioPick")}>
          <select data-help-id="SmartMove.040" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{list.length ? "—" : t("smScenarioNone")}</option>
            {list.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
          </select>
        </Field>
        <Field label={t("smScenarioName")}>
          <GuidedInput data-help-id="SmartMove.041" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      </div>
      {preset && <p className="footnote">{t(presets.find((p) => p.id === preset)?.hint ?? "smPresets")}</p>}
      <div className="row-actions">
        <HelpButton data-help-disabled-reason={(!preset) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="SmartMove.042"
          disabled={!preset}
          onClick={() => {
            const found = presets.find((p) => p.id === preset);
            if (found) setDraft(found.draft);
          }}
        >
          {t("smPresetLoad")}
        </HelpButton>
        <HelpButton data-help-disabled-reason={(!pick) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="SmartMove.043"
          disabled={!pick}
          onClick={() => {
            const found = list.find((s) => s.name === pick);
            if (found) {
              setDraft(fromSpec(found.spec));
              setName(found.name);
            }
          }}
        >
          {t("smScenarioLoad")}
        </HelpButton>
        <HelpButton data-help-disabled-reason={(!name.trim()) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="SmartMove.044"
          disabled={!name.trim()}
          onClick={() =>
            safe(async () => {
              const built = toSpec(draft);
              if (!built.spec) throw new Error(t("smFixErrors"));
              setList(await act<SmartMoveTemplate[]>("smartMoveTemplateSave", { name: name.trim(), spec: built.spec }));
              setPick(name.trim());
              setMessage(t("smScenarioSaved"));
            })
          }
        >
          {t("smScenarioSave")}
        </HelpButton>
        <HelpButton data-help-disabled-reason={(!pick) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="SmartMove.045"
          disabled={!pick}
          onClick={() =>
            safe(async () => {
              setList(await act<SmartMoveTemplate[]>("smartMoveTemplateDelete", { name: pick }));
              setPick("");
            })
          }
        >
          {t("smScenarioDelete")}
        </HelpButton>
      </div>
    </details>
  );
}

function TextCommand({ onParsed }: { onParsed: (spec: SmartMoveSpecInput) => void }) {
  const { t, act } = useUI();
  const [text, setText] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  const [ok, setOk] = useState(false);
  const [error, setError] = useState("");
  return (
    <section className="panel">
      <h3>{t("smTextTitle")}</h3>
      <p className="footnote">{t("smTextHint")}</p>
      <div className="row-actions">
        <Field label={t("smTextTitle")}>
          <GuidedInput data-help-id="SmartMove.046" maxLength={1000} placeholder={t("smTextPlaceholder")} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <HelpButton data-help-disabled-reason={(!text.trim()) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="SmartMove.047"
          disabled={!text.trim()}
          onClick={() => {
            setError("");
            void act<SmartMoveParseResult>("smartMoveParseText", { text })
              .then((r) => {
                setNotes(r.notes);
                setOk(r.recognized);
                if (r.recognized && r.spec) onParsed(r.spec);
              })
              .catch((e) => setError(errorText(e)));
          }}
        >
          {t("smTextParse")}
        </HelpButton>
      </div>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {ok && <p role="status">{t("smTextOk")}</p>}
      {notes.length > 0 && (
        <ul role="status" className="sm-warnings">
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- раздел «Умные перемещения» (учёт программы) ----------
export function SmartMovePage() {
  const { t, act, data } = useUI();
  const [catalog, setCatalog] = useState<SmartMoveCatalog | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [autoCalc, setAutoCalc] = useState(0);
  const builder = useRef<HTMLDivElement>(null);
  const [tick, setTick] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    let valid = true;
    void window.storeflow
      .call<SmartMoveCatalog>("smartMoveCatalog", {})
      .then((v) => valid && setCatalog(v))
      .catch((e) => valid && setError(errorText(e)));
    return () => {
      valid = false;
    };
  }, [data]);
  if (!catalog)
    return error ? (
      <p role="alert" className="error-text">
        {error}
      </p>
    ) : null;
  const runner: SmartRunner = {
    fields: catalog.fields,
    stores: catalog.stores.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name })),
    preview: (spec) => act<SmartMovePlan>("smartMovePreview", { spec }),
    run: async (plan, spec, id) => {
      const run = await act<SmartMoveRun>("smartMovePost", { id, spec, hash: plan.hash, origin: "manual", confirm: true });
      return fmt(t("smRunDone"), { id: run.id.slice(0, 8), docs: run.summary.documents });
    },
    canRun: (plan) => plan.ok && plan.lines.length > 0,
    runLabel: t("smRun"),
  };
  return (
    <div className="smart-move">
      <h2>{t("smTitle")}</h2>
      <p className="footnote">{t("smIntro")}</p>
      <TextCommand
        onParsed={(spec) => {
          setDraft(fromSpec(spec));
          setAutoCalc((n) => n + 1);
        }}
      />
      <Scenarios draft={draft} setDraft={setDraft} presets={smartPresets(catalog.stores.filter((st) => st.active))} />
      <div ref={builder} tabIndex={-1}>
        <SmartMoveBuilder runner={runner} draft={draft} setDraft={setDraft} autoCalc={autoCalc} onDone={() => setTick((n) => n + 1)} />
      </div>
      <History tick={tick} onRepeat={(spec) => {
        setDraft(fromSpec(spec));
        setAutoCalc((n) => n + 1);
        builder.current?.focus();
      }} />
    </div>
  );
}

// ---------- Excel-таблицы торгового сеанса ----------
type TableMapping = Partial<Record<SmartRole, string>> & { storeFrom: SmartTableMapping["storeFrom"] };
export function SmartTablePanel({
  view,
  selected,
  onApplied,
}: {
  view: TradeView;
  selected: string[];
  onApplied: (view: TradeView) => void;
}) {
  const { t, act } = useUI();
  const [mapping, setMapping] = useState<TableMapping>({ storeFrom: "column" });
  const [blank, setBlank] = useState(false);
  const [catalog, setCatalog] = useState<SmartMoveTableCatalog | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");
  const [schemaName, setSchemaName] = useState("");
  const first = view.tables.find((x) => selected.includes(x.id));
  const headers = (first?.headers ?? []).filter(Boolean);
  const parsed = smartTableMappingSchema.safeParse(
    Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)),
  );
  const ready = parsed.success && selected.length > 0;
  // подсказка по первой выбранной таблице: сохранённая схема файла или совпадения по названиям
  useEffect(() => {
    if (!first) return;
    let valid = true;
    void window.storeflow
      .call<SmartMoveTableSuggestion>("smartMoveTableSuggest", { session: view.session, table: first.id })
      .then((s) => {
        if (!valid) return;
        setMapping({ storeFrom: "column", ...(s.mapping as Partial<Record<SmartRole, string>>), ...(s.mapping.storeFrom ? { storeFrom: s.mapping.storeFrom } : {}) });
        setInfo(s.source === "schema" ? fmt(t("smTblSchemaSaved"), { name: s.schema ?? "" }) : t("smTblSchemaGuess"));
      })
      .catch((e) => valid && setError(errorText(e)));
    return () => {
      valid = false;
    };
    // подсказка запрашивается при смене первой таблицы
  }, [first?.id, view.session]);
  const blankNumbers = blank ? ("zero" as const) : ("reject" as const);
  const body = ready ? { session: view.session, tables: selected, mapping: parsed.data, blankNumbers } : null;
  const bodyKey = body ? JSON.stringify(body) : "";
  useEffect(() => {
    if (!body) {
      setCatalog(null);
      return;
    }
    let valid = true;
    void window.storeflow
      .call<SmartMoveTableCatalog>("smartMoveTableCatalog", body)
      .then((v) => valid && setCatalog(v))
      .catch((e) => valid && setError(errorText(e)));
    return () => {
      valid = false;
    };
    // каталог пересчитывается при изменении выбора, сопоставления и режима пустых чисел
  }, [bodyKey, view.revision]);
  const runner: SmartRunner | null =
    body && catalog
      ? {
          fields: catalog.fields,
          stores: catalog.stores.map((s) => ({ id: s.id, name: s.name })),
          fromColumns: { priority: Boolean(mapping.priority), percent: Boolean(mapping.weight) },
          preview: (spec) => act<SmartMoveTablePlan>("smartMoveTablePlan", { ...body, spec }),
          run: async (plan) => {
            const next = await act<TradeView>("tradeApply", { session: view.session, plan: plan.tradePlan, confirm: true });
            onApplied(next);
            return t("smTblApplied");
          },
          canRun: (plan) => plan.ok && plan.lines.length > 0 && Boolean(plan.tradePlan),
          runLabel: t("smTblApply"),
        }
      : null;
  const roleSelect = (role: SmartRole, required: boolean) => (
    <Field key={role} label={t(`smRole_${role}` as Key)}>
      <select data-help-id="SmartMove.048"
        value={mapping[role] ?? ""}
        onChange={(e) => setMapping({ ...mapping, [role]: e.target.value || undefined })}
        aria-invalid={required && !mapping[role] ? true : undefined}
      >
        <option value="">{t("smTblNone")}</option>
        {headers.map((h) => (
          <option key={h}>{h}</option>
        ))}
      </select>
    </Field>
  );
  return (
    <section className="smart-move" aria-label={t("smTblTitle")}>
      <h3>{t("smTblTitle")}</h3>
      <p className="footnote">{t("smTblHint")}</p>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {!selected.length && <p className="footnote">{t("smTblNoSelection")}</p>}
      <fieldset className="panel">
        <legend>{t("smTblMapping")}</legend>
        {info && <p role="status" className="footnote">{info}</p>}
        <div className="form-grid">
          <Field label={t("smTblStoreFrom")}>
            <select data-help-id="SmartMove.049" value={mapping.storeFrom} onChange={(e) => setMapping({ ...mapping, storeFrom: e.target.value as TableMapping["storeFrom"] })}>
              <option value="column">{t("smTblFromColumn")}</option>
              <option value="sheet">{t("smTblFromSheet")}</option>
              <option value="file">{t("smTblFromFile")}</option>
            </select>
          </Field>
          {smartRoles
            .filter((r) => r !== "store" || mapping.storeFrom === "column")
            .map((r) => roleSelect(r, r === "sku" || r === "stock" || (r === "store" && mapping.storeFrom === "column")))}
        </div>
        {!ready && selected.length > 0 && <p className="footnote">{t("smTblNeedMapping")}</p>}
        <label className="inline-check">
          <GuidedInput data-help-id="SmartMove.050" type="checkbox" checked={blank} onChange={(e) => setBlank(e.target.checked)} />
          {t("smBlankZero")}
        </label>
        <div className="row-actions">
          <Field label={t("smSchemaName")}>
            <GuidedInput data-help-id="SmartMove.051" maxLength={200} value={schemaName} onChange={(e) => setSchemaName(e.target.value)} />
          </Field>
          <HelpButton data-help-disabled-reason={(!ready) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (!schemaName.trim()) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="SmartMove.052"
            disabled={!ready || !schemaName.trim()}
            onClick={() =>
              void act<SmartMoveSchema[]>("smartMoveSchemaSave", { name: schemaName.trim(), headers: first?.headers ?? [], mapping: parsed.success ? parsed.data : undefined })
                .then(() => setInfo(t("smSchemaDone")))
                .catch((e) => setError(errorText(e)))
            }
          >
            {t("smSchemaSave")}
          </HelpButton>
        </div>
      </fieldset>
      {catalog && (
        <section className="panel" aria-label={t("smTblQuality")}>
          <h4>{t("smTblQuality")}</h4>
          <p>{fmt(t("smTblRows"), { n: catalog.quality.rows })}</p>
          {catalog.quality.problems.length > 0 && (
            <ul role="alert" className="sm-problems">
              {catalog.quality.problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
          {catalog.quality.warnings.length > 0 && (
            <ul role="status" className="sm-warnings">
              {catalog.quality.warnings.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
        </section>
      )}
      {runner && <SmartMoveBuilder runner={runner} draft={draft} setDraft={setDraft} autoCalc={0} onDone={() => undefined} />}
    </section>
  );
}
