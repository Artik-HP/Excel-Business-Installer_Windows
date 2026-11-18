import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CleanOpInput } from "../shared/clean";
import type { GroupNode, RuleNode } from "../shared/rules";
import {
  transferModes,
  sameTransferHeaders,
  type TransferDefInput,
  type TransferFileInfo,
  type TransferMode,
  type TransferPlan,
  type TransferResult,
  type TransferRunRecord,
  type TransferSession,
} from "../shared/transfer";
import { catalogFields, type Suggestion } from "../core/table/matching";
import { HISTORY_LIST } from "../shared/limits";
import type { Key } from "./i18n";
import { OpBuilder } from "./OpBuilder";
import { RuleEditor, emptyGroup } from "./RuleEditor";
import { Modal, MoreRows, Table, useUI, Field, localizedMessage } from "./ui";

// Конструктор переноса данных: мастер из шагов + история + шаблоны. Все пути к файлам выбирает
// только системный диалог; здесь работают с идентификаторами открытых файлов.
type Src = { info: TransferFileInfo; sheet: string };
type RunLog = {
  record: TransferRunRecord;
  plan: TransferPlan;
  backup: { original: string; copy: string } | null;
  error: string | null;
};
type ColRow = {
  target: string;
  kind: "source" | "expression" | "constant";
  value: string;
  type: "text" | "number" | "date";
  decimals: string;
  dateFormat: string;
};
const steps: Key[] = [
  "tfStepSource",
  "tfStepMode",
  "tfStepColumns",
  "tfStepRules",
  "tfStepClean",
  "tfStepCheck",
  "tfStepRun",
  "tfStepHistory",
];
const modeKey: Record<TransferMode, [Key, Key]> = {
  copy: ["tfModeCopy", "tfHintCopy"],
  move: ["tfModeMove", "tfHintMove"],
  merge: ["tfModeMerge", "tfHintMerge"],
  update: ["tfModeUpdate", "tfHintUpdate"],
  appendNew: ["tfModeAppendNew", "tfHintAppendNew"],
  replace: ["tfModeReplace", "tfHintReplace"],
};
const keyedModes: TransferMode[] = ["merge", "update", "appendNew"];
const headersOf = (s: Src | null | undefined) =>
  s?.info.sheets.find((x) => x.name === s.sheet)?.headers ?? [];

/** Столбцы, которые появятся после шагов очистки (для выбора в сопоставлении). */
function derivedHeaders(base: string[], ops: CleanOpInput[]): string[] {
  let h = base.slice();
  for (const op of ops as unknown as Record<string, unknown>[]) {
    if (
      op.op === "compute" &&
      typeof op.name === "string" &&
      !h.includes(op.name)
    )
      h = [...h, op.name];
    if (op.op === "merge" && typeof op.name === "string") h = [...h, op.name];
    if (op.op === "split" && Array.isArray(op.names))
      h = [...h, ...(op.names as string[])];
    if (
      op.op === "renameColumn" &&
      typeof op.from === "string" &&
      typeof op.to === "string"
    )
      h = h.map((x) => (x === op.from ? (op.to as string) : x));
    if (op.op === "deleteColumns" && Array.isArray(op.columns))
      h = h.filter((x) => !(op.columns as string[]).includes(x));
  }
  return h;
}
const identityRows = (headers: string[]): ColRow[] =>
  headers.map((h) => ({
    target: h,
    kind: "source",
    value: h,
    type: "text",
    decimals: "",
    dateFormat: "",
  }));

export function TransferPage() {
  const { t, act, busy, confirm, data } = useUI();
  const [step, setStep] = useState(0);
  const [session, setSession] = useState("");
  const [sources, setSources] = useState<Src[]>([]);
  const [target, setTarget] = useState<Src | null>(null);
  const [mode, setMode] = useState<TransferMode>("copy");
  const [rows, setRows] = useState<ColRow[]>([]);
  const [suggestions, setSuggestions] = useState<Record<string, Suggestion>>(
    {},
  );
  const [keys, setKeys] = useState<{ source: string; target: string }[]>([]);
  const [conflict, setConflict] = useState<
    "keepTarget" | "useSource" | "skipRow" | "fail"
  >("useSource");
  const [skipEmpty, setSkipEmpty] = useState(true);
  const [provenance, setProvenance] = useState("");
  const [splitBy, setSplitBy] = useState("");
  const [onRowError, setOnRowError] = useState<"skip" | "fail">("skip");
  const [filter, setFilter] = useState<GroupNode>(emptyGroup());
  const [preClean, setPreClean] = useState<CleanOpInput[]>([]);
  const [plan, setPlan] = useState<TransferPlan | null>(null);
  const [result, setResult] = useState<TransferResult | null>(null);
  const [planTab, setPlanTab] = useState<"changes" | "errors" | "skipped">(
    "changes",
  );
  const [confirmWord, setConfirmWord] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [runs, setRuns] = useState<TransferRunRecord[]>([]);
  // Журнал отдаёт самые новые запуски не больше `runsLimit`; «ровно столько, сколько запрошено» значит «возможно, есть ещё».
  const [runsLimit, setRunsLimit] = useState<number>(HISTORY_LIST.transferRuns.page);
  const [log, setLog] = useState<RunLog | null>(null);
  const [templates, setTemplates] = useState<
    { name: string; def: TransferDefInput }[]
  >([]);
  const [templateName, setTemplateName] = useState("");
  const [picked, setPicked] = useState("");
  const [expectedHeaders, setExpectedHeaders] = useState<TransferDefInput["expectedHeaders"]>();
  const sessionRef = useRef("");
  sessionRef.current = session;
  const sourceHeaders = useMemo(
    () => derivedHeaders(headersOf(sources[0]), preClean),
    [sources, preClean],
  );
  const targetHeaders = headersOf(target);
  const currentHeaders = { sources: sources.map(headersOf), target: target ? targetHeaders : undefined };
  const changedHeaders = expectedHeaders && sources.length > 0 && (
    currentHeaders.sources.some((headers) => !expectedHeaders.sources.some((saved) => sameTransferHeaders(headers, saved))) ||
    ((expectedHeaders.target || target) && !sameTransferHeaders(expectedHeaders.target ?? [], targetHeaders))
  );
  const keyed = keyedModes.includes(mode);

  useEffect(
    () => () => {
      if (sessionRef.current)
        void window.storeflow
          .call("transferClose", { session: sessionRef.current })
          .catch(() => {});
    },
    [],
  );
  // Ошибки действий уже показывает общий баннер приложения (act); здесь их лишь гасим,
  // чтобы они не стали необработанными. Локальный error — только для проверок заполнения.
  const guard = (fn: () => Promise<unknown>) => {
    void fn().catch(() => {});
  };
  const refreshRuns = async () =>
    setRuns(
      await act<TransferRunRecord[]>("transferRuns", { limit: runsLimit }),
    );
  const refreshTemplates = async () =>
    setTemplates(
      await act<{ name: string; def: TransferDefInput }[]>(
        "transferTemplates",
        {},
      ),
    );
  useEffect(() => {
    void refreshRuns().catch(() => {});
    void refreshTemplates().catch(() => {});
  }, [data.demo, runsLimit]);

  const invalidate = () => {
    setPlan(null);
    setResult(null);
    setError("");
    setMessage("");
  };
  const buildDef = (): TransferDefInput => ({
    mode,
    columns: rows
      .filter(
        (r) => r.target.trim() && (r.kind === "constant" || r.value.trim()),
      )
      .map((r) => ({
        target: r.target.trim(),
        [r.kind]: r.value,
        type: r.type,
        decimals:
          r.type === "number" && r.decimals !== ""
            ? Number(r.decimals)
            : undefined,
        dateFormat:
          r.type === "date" && r.dateFormat ? r.dateFormat : undefined,
      })) as TransferDefInput["columns"],
    filter: filter.rules.length ? (filter as RuleNode) : undefined,
    preClean,
    key: keys.filter((k) => k.source && k.target),
    conflict,
    skipEmptySource: skipEmpty,
    provenanceColumn: provenance.trim() || undefined,
    splitBy: splitBy || undefined,
    onRowError,
    expectedHeaders,
  });
  const refs = () => ({
    session,
    sources: sources.map((s) => ({ id: s.info.id, sheet: s.sheet })),
    target: target ? { id: target.info.id, sheet: target.sheet } : undefined,
  });
  /** Проверка заполнения до обращения к ядру: понятные сообщения вместо ошибок схемы. */
  const problem = (): string => {
    const def = buildDef();
    if (!sources.length) return t("tfNeedSource");
    if (keyed && !target) return t("tfNeedTarget");
    if (keyed && !def.key?.length) return t("tfNeedKey");
    if (!def.columns.length) return t("tfNeedColumns");
    if (changedHeaders) return t("tfHeadersChanged");
    return "";
  };

  async function addFiles(role: "source" | "target") {
    const s = await act<TransferSession | null>("transferOpen", {
      role,
      session: session || undefined,
    });
    if (!s) return;
    setSession(s.session);
    invalidate();
    const wrap = (info: TransferFileInfo): Src => ({
      info,
      sheet: info.sheets[0].name,
    });
    if (role === "source") {
      const added = s.files
        .filter((f) => !sources.some((x) => x.info.id === f.id))
        .map(wrap);
      const all = [...sources, ...added];
      setSources(all);
      if (!rows.length && all[0]) setRows(identityRows(headersOf(all[0])));
    } else {
      const wrapped = wrap(s.files[0]);
      setTarget(wrapped);
      setRows([]);
      setSuggestions({});
      // Сразу предлагаем сопоставление: столбцы целевой таблицы ← столбцы источника.
      if (sources[0]) await suggest(wrapped, s.session);
    }
  }
  async function reread(
    src: Src,
    encoding: string,
    delimiter: string,
    isTarget: boolean,
  ) {
    const info = await act<TransferFileInfo>("transferReopen", {
      session,
      id: src.info.id,
      encoding,
      delimiter,
    });
    const next = {
      info,
      sheet:
        info.sheets.find((s) => s.name === src.sheet)?.name ??
        info.sheets[0].name,
    };
    if (isTarget) setTarget(next);
    else setSources(sources.map((s) => (s.info.id === src.info.id ? next : s)));
    invalidate();
  }
  /**
   * Подсказки сопоставления. С целевой таблицей — к её столбцам; без неё — к стандартным полям
   * каталога (Артикул, Название, Цена…), остальные столбцы источника остаются как есть.
   * Уверенность «низкая» никогда не подставляется автоматически, только показывается.
   */
  async function suggest(into: Src | null = target, sessionId = session) {
    const first = sources[0];
    if (!first) return;
    const list = await act<Suggestion[]>("transferSuggest", {
      session: sessionId,
      sourceId: first.info.id,
      sheet: first.sheet,
      toTarget: into ? { id: into.info.id, sheet: into.sheet } : undefined,
      toCatalog: !into,
    });
    const map: Record<string, Suggestion> = {};
    for (const s of list) map[s.target] = s;
    setSuggestions(map);
    const usable = (s?: Suggestion) =>
      s && s.source && s.confidence !== "low" ? s.source : "";
    const blank = { type: "text" as const, decimals: "", dateFormat: "" };
    if (into) {
      setRows(
        headersOf(into).map((h) => ({
          target: h,
          kind: "source" as const,
          value: usable(map[h]),
          ...blank,
        })),
      );
    } else {
      const used = new Set<string>();
      const named = catalogFields.flatMap((f) => {
        const source = usable(map[f.key]);
        if (!source) return [];
        used.add(source);
        return [
          { target: f.label, kind: "source" as const, value: source, ...blank },
        ];
      });
      const rest = sourceHeaders
        .filter((h) => !used.has(h))
        .map((h) => ({
          target: h,
          kind: "source" as const,
          value: h,
          ...blank,
        }));
      setRows([...named, ...rest]);
      // Подсказки показываем под именем строки результата.
      const byLabel: Record<string, Suggestion> = {};
      for (const f of catalogFields)
        if (map[f.key]) byLabel[f.label] = map[f.key];
      setSuggestions(byLabel);
    }
    invalidate();
  }
  async function dryRun() {
    const p = problem();
    if (p) return setError(p);
    setError("");
    setPlan(
      await act<TransferPlan>("transferPlan", { ...refs(), def: buildDef() }),
    );
    setPlanTab("changes");
    setStep(5);
  }
  async function saveTemplate() {
    const p = problem();
    if (p) return setError(p);
    const name = templateName.trim();
    await act("transferTemplateSave", { name, def: { ...buildDef(), expectedHeaders: currentHeaders } });
    setMessage(t("tfTemplateSaved"));
    setPicked(name);
    await refreshTemplates();
  }
  async function run() {
    const p = problem();
    if (p) return setError(p);
    if (!(await confirm(t("tfRunConfirm")))) return;
    setError("");
    const r = await act<TransferResult | null>("transferRun", {
      ...refs(),
      def: buildDef(),
      confirm: confirmWord,
    });
    if (r) {
      setResult(r);
      setPlan(r.plan);
      setMessage(t("tfDone"));
      await refreshRuns();
    }
  }
  const loadDef = (def: TransferDefInput) => {
    setMode(def.mode);
    setRows(
      def.columns.map((c) => ({
        target: c.target,
        kind:
          c.source !== undefined
            ? "source"
            : c.expression !== undefined
              ? "expression"
              : "constant",
        value: c.source ?? c.expression ?? c.constant ?? "",
        type: c.type ?? "text",
        decimals: c.decimals === undefined ? "" : String(c.decimals),
        dateFormat: c.dateFormat ?? "",
      })),
    );
    setKeys(def.key ?? []);
    setConflict(def.conflict ?? "useSource");
    setSkipEmpty(def.skipEmptySource ?? true);
    setProvenance(def.provenanceColumn ?? "");
    setSplitBy(def.splitBy ?? "");
    setOnRowError(def.onRowError ?? "skip");
    setExpectedHeaders(def.expectedHeaders);
    // Тип входа у рекурсивной схемы правил — unknown, поэтому уточняем вручную.
    const saved = def.filter as RuleNode | undefined;
    setFilter(
      !saved
        ? emptyGroup()
        : saved.type === "group"
          ? saved
          : { ...emptyGroup(), rules: [saved] },
    );
    setPreClean((def.preClean ?? []) as CleanOpInput[]);
    invalidate();
  };
  const counts: [Key, number][] = plan
    ? [
        ["tfSourceRows", plan.sourceRows],
        ["tfSelected", plan.selected],
        ["tfInserted", plan.inserted],
        ["tfUpdated", plan.updated],
        ["tfUnchanged", plan.unchanged],
        ["tfConflicts", plan.conflicts],
        ["tfSkipped", plan.skipped],
        ["tfErrors", plan.errors],
        ...(plan.mode === "move"
          ? ([["tfRemainder", plan.remainder]] as [Key, number][])
          : []),
      ]
    : [];
  const confidenceKey = (c: Suggestion["confidence"]): Key =>
    c === "high" ? "tfConfHigh" : c === "medium" ? "tfConfMedium" : "tfConfLow";

  return (
    <div className="transfer-page">
      <p className="footnote">{t("tfIntro")}</p>
      <div className="tabs" role="tablist">
        {steps.map((k, i) => (
          <button data-help-key={k} data-help-id="Transfer.001"
            key={k}
            role="tab"
            aria-selected={step === i}
            className={step === i ? "active" : ""}
            onClick={() => setStep(i)}
          >
            {t(k)}
          </button>
        ))}
      </div>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}

      <section className="panel templates-bar" aria-label={t("tfTemplates")}>
        <strong>{t("tfTemplates")}</strong>
        <select data-help-id="Transfer.002"
          aria-label={t("tfPickTemplate")}
          value={picked}
          onChange={(e) => setPicked(e.target.value)}
        >
          <option value="">— {t("tfPickTemplate")} —</option>
          {templates.map((tpl) => (
            <option key={tpl.name}>{tpl.name}</option>
          ))}
        </select>
        <HelpButton data-help-disabled-reason={(!picked) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="Transfer.003"
          disabled={!picked}
          onClick={() => {
            const tpl = templates.find((x) => x.name === picked);
            if (!tpl) return;
            loadDef(tpl.def);
            setTemplateName(tpl.name);
          }}
        >
          {t("tfLoadTemplate")}
        </HelpButton>
        <HelpButton data-help-disabled-reason={(!picked) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : (busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Transfer.004"
          disabled={!picked || busy}
          onClick={() =>
            guard(async () => {
              if (!(await confirm(`${t("tfDeleteTemplate")}: ${picked}?`)))
                return;
              await act("transferTemplateDelete", { name: picked });
              setPicked("");
              await refreshTemplates();
            })
          }
        >
          {t("tfDeleteTemplate")}
        </HelpButton>
        <GuidedInput data-help-id="Transfer.005"
          aria-label={t("tfTemplateName")}
          placeholder={t("tfTemplateName")}
          value={templateName}
          onChange={(e) => setTemplateName(e.target.value)}
        />
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!templateName.trim()) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="Transfer.006"
          disabled={busy || !templateName.trim()}
          onClick={() => guard(saveTemplate)}
        >
          {t("tfSaveTemplate")}
        </HelpButton>
      </section>
      {changedHeaders && (
        <div className="notice" role="status">
          <p>{t("tfHeadersChanged")}</p>
          <button type="button" data-help-topic="transfer" onClick={() => guard(async () => {
            if (!(await confirm(t("tfConfirmHeaders")))) return;
            setExpectedHeaders(currentHeaders);
            invalidate();
          })}>{t("tfConfirmHeadersButton")}</button>
        </div>
      )}

      {step === 0 && (
        <section className="panel">
          <div className="toolbar">
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Transfer.007"
              className="primary"
              disabled={busy}
              onClick={() => guard(() => addFiles("source"))}
            >
              {t("tfChooseSources")}
            </HelpButton>
            {!!sources.length && (
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Transfer.008"
                disabled={busy}
                onClick={() => {
                  if (session)
                    void window.storeflow.call("transferClose", { session });
                  setSession("");
                  setSources([]);
                  setTarget(null);
                  setRows([]);
                  invalidate();
                }}
              >
                {t("tfClose")}
              </HelpButton>
            )}
          </div>
          {sources.map((s) => (
            <FileCard
              key={s.info.id}
              src={s}
              onSheet={(sheet) => {
                setSources(
                  sources.map((x) =>
                    x.info.id === s.info.id ? { ...x, sheet } : x,
                  ),
                );
                invalidate();
              }}
              onReread={(e, d) => guard(() => reread(s, e, d, false))}
              onRemove={() => {
                setSources(sources.filter((x) => x.info.id !== s.info.id));
                invalidate();
              }}
            />
          ))}
        </section>
      )}

      {step === 1 && (
        <section className="panel">
          <div
            className="mode-grid"
            role="radiogroup"
            aria-label={t("tfStepMode")}
          >
            {transferModes.map((m) => (
              <label
                key={m}
                className={
                  "mode-card" +
                  (mode === m ? " active" : "") +
                  (m === "replace" ? " danger" : "")
                }
              >
                <GuidedInput data-help-id="Transfer.009"
                  type="radio"
                  name="mode"
                  checked={mode === m}
                  onChange={() => {
                    setMode(m);
                    invalidate();
                  }}
                />
                <strong>{t(modeKey[m][0])}</strong>
                <span>{t(modeKey[m][1])}</span>
              </label>
            ))}
          </div>
          <div className="toolbar">
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Transfer.010"
              disabled={busy}
              onClick={() => guard(() => addFiles("target"))}
            >
              {t("tfChooseTarget")}
            </HelpButton>
            {target ? (
              <button data-help-id="Transfer.011"
                onClick={() => {
                  setTarget(null);
                  invalidate();
                }}
              >
                {t("tfRemoveFile")}
              </button>
            ) : (
              <span className="footnote">{t("tfNoTarget")}</span>
            )}
          </div>
          {target && (
            <FileCard
              src={target}
              onSheet={(sheet) => {
                setTarget({ ...target, sheet });
                invalidate();
              }}
              onReread={(e, d) => guard(() => reread(target, e, d, true))}
            />
          )}
          {keyed && (
            <>
              <h3>{t("tfKeys")}</h3>
              {keys.map((k, i) => (
                <div className="toolbar" key={i}>
                  <Field label={t("tfKeySource")}>
                    <select data-help-id="Transfer.012"
                      value={k.source}
                      onChange={(e) =>
                        setKeys(
                          keys.map((x, j) =>
                            j === i ? { ...x, source: e.target.value } : x,
                          ),
                        )
                      }
                    >
                      <option value="">—</option>
                      {sourceHeaders.map((h) => (
                        <option key={h}>{h}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label={t("tfKeyTarget")}>
                    <select data-help-id="Transfer.013"
                      value={k.target}
                      onChange={(e) =>
                        setKeys(
                          keys.map((x, j) =>
                            j === i ? { ...x, target: e.target.value } : x,
                          ),
                        )
                      }
                    >
                      <option value="">—</option>
                      {targetHeaders.map((h) => (
                        <option key={h}>{h}</option>
                      ))}
                    </select>
                  </Field>
                  <button data-help-id="Transfer.014"
                    onClick={() => setKeys(keys.filter((_, j) => j !== i))}
                  >
                    {t("ruleRemove")}
                  </button>
                </div>
              ))}
              <button data-help-id="Transfer.015"
                onClick={() =>
                  setKeys([
                    ...keys,
                    {
                      source: sourceHeaders[0] ?? "",
                      target: targetHeaders[0] ?? "",
                    },
                  ])
                }
              >
                {t("tfAddKey")}
              </button>
              <div className="form-grid">
                <Field label={t("tfConflict")}>
                  <select data-help-id="Transfer.016"
                    value={conflict}
                    onChange={(e) =>
                      setConflict(e.target.value as typeof conflict)
                    }
                  >
                    <option value="useSource">
                      {t("tfConflictUseSource")}
                    </option>
                    <option value="keepTarget">
                      {t("tfConflictKeepTarget")}
                    </option>
                    <option value="skipRow">{t("tfConflictSkipRow")}</option>
                    <option value="fail">{t("tfConflictFail")}</option>
                  </select>
                </Field>
                <label className="inline-check">
                  <GuidedInput data-help-id="Transfer.017"
                    type="checkbox"
                    checked={skipEmpty}
                    onChange={(e) => setSkipEmpty(e.target.checked)}
                  />
                  {t("tfSkipEmpty")}
                </label>
              </div>
            </>
          )}
          <div className="form-grid">
            <Field label={t("tfProvenanceName")}>
              <GuidedInput data-help-id="Transfer.018"
                placeholder={t("tfProvenance")}
                value={provenance}
                onChange={(e) => setProvenance(e.target.value)}
              />
            </Field>
            {(mode === "copy" || mode === "replace") && (
              <Field label={t("tfSplit")}>
                <select data-help-id="Transfer.019"
                  value={splitBy}
                  onChange={(e) => setSplitBy(e.target.value)}
                >
                  <option value="">—</option>
                  {rows.map((r) => (
                    <option key={r.target}>{r.target}</option>
                  ))}
                </select>
              </Field>
            )}
            <Field label={t("tfOnRowError")}>
              <select data-help-id="Transfer.020"
                value={onRowError}
                onChange={(e) =>
                  setOnRowError(e.target.value as typeof onRowError)
                }
              >
                <option value="skip">{t("tfRowErrorSkip")}</option>
                <option value="fail">{t("tfRowErrorFail")}</option>
              </select>
            </Field>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="panel">
          <div className="toolbar">
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!sources.length) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="Transfer.021"
              disabled={busy || !sources.length}
              onClick={() => guard(suggest)}
            >
              {t("tfSuggest")}
            </HelpButton>
            <button data-help-id="Transfer.022"
              onClick={() =>
                setRows([
                  ...rows,
                  {
                    target: "",
                    kind: "source",
                    value: sourceHeaders[0] ?? "",
                    type: "text",
                    decimals: "",
                    dateFormat: "",
                  },
                ])
              }
            >
              {t("tfAddColumn")}
            </button>
          </div>
          {!rows.length && <p className="footnote">{t("tfMappingEmpty")}</p>}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("tfTargetColumn")}</th>
                  <th>{t("tfSourceKind")}</th>
                  <th>{t("f_value")}</th>
                  <th>{t("tfType")}</th>
                  <th>{t("tfConfidence")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const set = (patch: Partial<ColRow>) => {
                    setRows(
                      rows.map((x, j) => (j === i ? { ...x, ...patch } : x)),
                    );
                    invalidate();
                  };
                  const s = suggestions[r.target];
                  return (
                    <tr key={i}>
                      <td>
                        <GuidedInput data-help-id="Transfer.023"
                          aria-label={t("tfTargetColumn")}
                          value={r.target}
                          onChange={(e) => set({ target: e.target.value })}
                        />
                      </td>
                      <td>
                        <select data-help-id="Transfer.024"
                          aria-label={t("tfSourceKind")}
                          value={r.kind}
                          onChange={(e) =>
                            set({
                              kind: e.target.value as ColRow["kind"],
                              value:
                                e.target.value === "source"
                                  ? (sourceHeaders[0] ?? "")
                                  : "",
                            })
                          }
                        >
                          <option value="source">{t("tfFromColumn")}</option>
                          <option value="expression">
                            {t("tfFromExpression")}
                          </option>
                          <option value="constant">
                            {t("tfFromConstant")}
                          </option>
                        </select>
                      </td>
                      <td>
                        {r.kind === "source" ? (
                          <select data-help-id="Transfer.025"
                            aria-label={t("tfFromColumn")}
                            value={r.value}
                            onChange={(e) => set({ value: e.target.value })}
                          >
                            <option value="">—</option>
                            {sourceHeaders.map((h) => (
                              <option key={h}>{h}</option>
                            ))}
                          </select>
                        ) : (
                          <GuidedInput data-help-id="Transfer.026"
                            aria-label={t(
                              r.kind === "expression"
                                ? "tfFromExpression"
                                : "tfFromConstant",
                            )}
                            placeholder={
                              r.kind === "expression"
                                ? "ROUND([Закупка] * 1.15, 2)"
                                : ""
                            }
                            value={r.value}
                            onChange={(e) => set({ value: e.target.value })}
                          />
                        )}
                      </td>
                      <td>
                        <select data-help-id="Transfer.027"
                          aria-label={t("tfType")}
                          value={r.type}
                          onChange={(e) =>
                            set({ type: e.target.value as ColRow["type"] })
                          }
                        >
                          <option value="text">{t("o_text")}</option>
                          <option value="number">{t("o_number")}</option>
                          <option value="date">{t("o_date")}</option>
                        </select>
                        {r.type === "number" && (
                          <GuidedInput data-help-id="Transfer.028"
                            aria-label={t("f_decimals")}
                            className="narrow"
                            type="number"
                            min={0}
                            max={8}
                            placeholder={t("f_decimals")}
                            value={r.decimals}
                            onChange={(e) => set({ decimals: e.target.value })}
                          />
                        )}
                        {r.type === "date" && (
                          <GuidedInput data-help-id="Transfer.029"
                            aria-label={t("f_format")}
                            className="narrow"
                            placeholder="DD.MM.YYYY"
                            value={r.dateFormat}
                            onChange={(e) =>
                              set({ dateFormat: e.target.value })
                            }
                          />
                        )}
                      </td>
                      <td>
                        {s && s.source ? (
                          <span
                            className={
                              "badge " +
                              (s.confidence === "high"
                                ? "green"
                                : s.confidence === "medium"
                                  ? ""
                                  : "amber")
                            }
                            title={s.method}
                          >
                            {s.source} · {Math.round(s.score * 100)}% ·{" "}
                            {t(confidenceKey(s.confidence))}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        <button data-help-id="Transfer.030"
                          onClick={() => {
                            setRows(rows.filter((_, j) => j !== i));
                            invalidate();
                          }}
                        >
                          {t("ruleRemove")}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="footnote">{t("dtExprHint")}</p>
        </section>
      )}

      {step === 3 && (
        <section className="panel">
          <h2>{t("tfFilterTitle")}</h2>
          <RuleEditor
            rule={filter}
            headers={sourceHeaders}
            otherHeaders={targetHeaders}
            onChange={(g) => {
              setFilter(g);
              invalidate();
            }}
          />
        </section>
      )}

      {step === 4 && (
        <section className="panel">
          <h2>{t("tfCleanTitle")}</h2>
          <OpBuilder
            headers={headersOf(sources[0])}
            ops={preClean}
            onChange={(ops) => {
              setPreClean(ops);
              invalidate();
            }}
          />
        </section>
      )}

      {step === 5 && (
        <section className="panel">
          <div className="toolbar">
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Transfer.031"
              className="primary"
              disabled={busy}
              onClick={() => guard(dryRun)}
            >
              {t("tfRunPlan")}
            </HelpButton>
          </div>
          {!plan && <p className="footnote">{t("tfPlanHint")}</p>}
          {plan && (
            <>
              <h2>{t("tfPlanTitle")}</h2>
              <Chips counts={counts} label={t("tfPlanTitle")} />
              {!!plan.warnings.length && (
                <details open className="notice">
                  <summary data-help-id="Transfer.032">{t("tfWarnings")}</summary>
                  <ul>
                    {plan.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </details>
              )}
              <div className="tabs">
                {(["changes", "errors", "skipped"] as const).map((k) => (
                  <button data-help-id="Transfer.033"
                    key={k}
                    className={planTab === k ? "active" : ""}
                    onClick={() => setPlanTab(k)}
                  >
                    {t(
                      k === "changes"
                        ? "tfChanges"
                        : k === "errors"
                          ? "tfErrorsTab"
                          : "tfSkippedTab",
                    )}
                  </button>
                ))}
              </div>
              {planTab === "changes" && <DiffTable plan={plan} />}
              {planTab === "errors" && (
                <Table
                  headers={[t("tfFile"), t("dtRow"), t("dtMessage")]}
                  rows={plan.errorRows.map((r) => [r.source, r.row, r.message])}
                />
              )}
              {planTab === "skipped" && (
                <Table
                  headers={[t("tfFile"), t("dtRow"), t("dtMessage")]}
                  rows={plan.skippedRows.map((r) => [
                    r.source,
                    r.row,
                    r.message,
                  ])}
                />
              )}
            </>
          )}
        </section>
      )}

      {step === 6 && (
        <section className="panel">
          {!plan ? (
            <p className="footnote">{t("tfNeedPlan")}</p>
          ) : (
            <>
              <Chips counts={counts} label={t("tfPlanTitle")} />
              <p className="footnote">{t("tfRunNote")}</p>
              <div className="run-box">
                {mode === "replace" && (
                  <Field label={t("tfConfirmWord")}>
                    <GuidedInput data-help-id="Transfer.034"
                      value={confirmWord}
                      onChange={(e) => setConfirmWord(e.target.value)}
                    />
                  </Field>
                )}
                <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (plan.dryRun === false) ? "Сначала получите актуальный предпросмотр без ошибок и выберите результат." : ""} data-help-id="Transfer.035"
                  className="primary"
                  disabled={busy || plan.dryRun === false}
                  onClick={() => guard(run)}
                >
                  {t("tfRun")}
                </HelpButton>
              </div>
            </>
          )}
          {result && (
            <ResultPanel result={result} onDone={() => guard(refreshRuns)} />
          )}
        </section>
      )}
      {step === 7 && (
        <section className="panel no-padding">
          <h2 className="pad">{t("tfHistoryTitle")}</h2>
          <Table
            headers={[
              t("date"),
              t("operation"),
              t("tfFile"),
              t("status"),
              t("tfInserted"),
              t("tfUpdated"),
              t("tfErrors"),
              t("actions"),
            ]}
            rows={runs.map((r) => [
              new Date(r.created).toLocaleString(),
              t(modeKey[r.mode][0]) + (r.template ? ` · ${r.template}` : ""),
              r.sources.join(", "),
              <span
                className={
                  "badge " +
                  (r.status === "done"
                    ? "green"
                    : r.status === "failed"
                      ? "amber"
                      : "")
                }
                key="s"
              >
                {t(`tfStatus_${r.status}` as Key)}
              </span>,
              r.summary.inserted ?? 0,
              r.summary.updated ?? 0,
              r.summary.errors ?? 0,
              <div className="row-actions" key="a">
                <button data-help-id="Transfer.036"
                  onClick={() =>
                    guard(async () => {
                      setLog(await act<RunLog>("transferRunLog", { id: r.id }));
                    })
                  }
                >
                  {t("tfLog")}
                </button>
                {(r.status === "done" || r.recoveryPending) && (
                  <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Transfer.037"
                    disabled={busy}
                    onClick={() =>
                      guard(async () => {
                        if (!(await confirm(t("tfRollbackConfirm")))) return;
                        await act("transferRollback", { id: r.id });
                        setMessage(t("tfRolledBack"));
                        await refreshRuns();
                      })
                    }
                  >
                    {t("tfRollback")}
                  </HelpButton>
                )}
                <ReportButtons id={r.id} />
              </div>,
            ])}
          />
          <MoreRows
            shown={runs.length}
            limit={runsLimit}
            max={HISTORY_LIST.transferRuns.max}
            onMore={() =>
              setRunsLimit((n) =>
                Math.min(
                  n + HISTORY_LIST.transferRuns.page,
                  HISTORY_LIST.transferRuns.max,
                ),
              )
            }
          />
        </section>
      )}
      {step < 7 && (
        <div className="wizard-nav">
          <HelpButton data-help-disabled-reason={(step === 0) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="Transfer.038" disabled={step === 0} onClick={() => setStep(step - 1)}>
            {t("previous")}
          </HelpButton>
          <HelpButton data-help-disabled-reason={(step >= 6) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="Transfer.039"
            className="primary"
            disabled={step >= 6}
            onClick={() => setStep(step + 1)}
          >
            {t("next")}
          </HelpButton>
        </div>
      )}
      {log && (
        <Modal title={t("tfLog")} close={() => setLog(null)}>
          <p>
            {t(modeKey[log.record.mode][0])} ·{" "}
            {t(`tfStatus_${log.record.status}` as Key)} ·{" "}
            {new Date(log.record.created).toLocaleString()}
          </p>
          {log.error && <p className="error-text">{localizedMessage(log.error)}</p>}
          {log.backup && (
            <p className="footnote">
              {t("tfBackup")}: {log.backup.copy}
            </p>
          )}
          {log.plan.diffs ? (
            <DiffTable plan={log.plan} />
          ) : (
            <p>{t("tfNoChanges")}</p>
          )}
          <div className="modal-actions">
            <button data-help-id="Transfer.040" className="primary" onClick={() => setLog(null)}>
              {t("close")}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function FileCard({
  src,
  onSheet,
  onReread,
  onRemove,
}: {
  src: Src;
  onSheet: (sheet: string) => void;
  onReread: (encoding: string, delimiter: string) => void;
  onRemove?: () => void;
}) {
  const { t, busy } = useUI();
  const [encoding, setEncoding] = useState("auto");
  const [delimiter, setDelimiter] = useState("auto");
  const sheet =
    src.info.sheets.find((s) => s.name === src.sheet) ?? src.info.sheets[0];
  const textual = ["csv", "tsv", "txt", "json", "xml", "html", "sql"].includes(
    src.info.format,
  );
  return (
    <article className="panel file-card">
      <div className="panel-heading">
        <h3>{src.info.name}</h3>
        <span>
          {src.info.format.toUpperCase()}
          {src.info.encoding ? ` · ${src.info.encoding}` : ""}
          {src.info.delimiter
            ? ` · ${src.info.delimiter === "\t" ? t("tabChar") : src.info.delimiter}`
            : ""}
          {" · "}
          {sheet.count === null
            ? t("tfUnknownCount")
            : `${sheet.count} ${t("tfRowsCount")}`}
        </span>
      </div>
      <div className="toolbar">
        {src.info.sheets.length > 1 && (
          <Field label={t("tfSheet")}>
            <select data-help-id="Transfer.041" value={src.sheet} onChange={(e) => onSheet(e.target.value)}>
              {src.info.sheets.map((s) => (
                <option key={s.name}>{s.name}</option>
              ))}
            </select>
          </Field>
        )}
        {textual && (
          <>
            <Field label={t("tfEncoding")}>
              <select data-help-id="Transfer.042"
                value={encoding}
                onChange={(e) => setEncoding(e.target.value)}
              >
                <option value="auto">{t("autoDetect")}</option>
                {[
                  "utf-8",
                  "windows-1251",
                  "utf-16le",
                  "utf-16be",
                  "ibm866",
                  "koi8-u",
                ].map((e) => (
                  <option key={e}>{e}</option>
                ))}
              </select>
            </Field>
            {["csv", "tsv", "txt"].includes(src.info.format) && (
              <Field label={t("fileDelimiter")}>
                <select data-help-id="Transfer.043"
                  value={delimiter}
                  onChange={(e) => setDelimiter(e.target.value)}
                >
                  <option value="auto">{t("autoDetect")}</option>
                  <option value=";">{t("semicolon")}</option>
                  <option value=",">{t("comma")}</option>
                  <option value={"\t"}>{t("tabChar")}</option>
                  <option value="|">{t("pipe")}</option>
                </select>
              </Field>
            )}
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Transfer.044"
              disabled={busy}
              onClick={() => onReread(encoding, delimiter)}
            >
              {t("tfReread")}
            </HelpButton>
          </>
        )}
        {onRemove && <button data-help-id="Transfer.045" onClick={onRemove}>{t("tfRemoveFile")}</button>}
      </div>
      {!!src.info.warnings.length && (
        <details className="notice">
          <summary data-help-id="Transfer.046">
            {t("previewWarnings")} ({src.info.warnings.length})
          </summary>
          <ul>
            {src.info.warnings.slice(0, 10).map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </details>
      )}
      <Table headers={sheet.headers} rows={sheet.sample.slice(0, 5)} />
    </article>
  );
}

function Chips({ counts, label }: { counts: [Key, number][]; label: string }) {
  const { t } = useUI();
  return (
    <div className="chips" role="group" aria-label={label}>
      {counts.map(([k, n]) => (
        <div className="chip" key={k}>
          <b>{n}</b>
          <span>{t(k)}</span>
        </div>
      ))}
    </div>
  );
}

function DiffTable({ plan }: { plan: TransferPlan }) {
  const { t } = useUI();
  if (!plan.diffs.length) return <p>{t("tfNoChanges")}</p>;
  return (
    <Table
      headers={[
        t("operation"),
        t("tfFile"),
        t("dtRow"),
        t("tfTargetRow"),
        t("tfKeys"),
        t("tfChanges"),
      ]}
      rows={plan.diffs.map((d) => [
        <span className={"badge kind-" + d.kind} key="k">
          {t(`tfKind_${d.kind}` as Key)}
        </span>,
        d.source,
        d.row,
        d.targetRow ?? "",
        d.key ?? "",
        d.changes?.length ? (
          <ul className="changes" key="c">
            {d.changes.map((c) => (
              <li key={c.column}>
                <b>{c.column}</b>: <del>{c.before || "∅"}</del> →{" "}
                <ins>{c.after || "∅"}</ins>
              </li>
            ))}
          </ul>
        ) : d.values ? (
          Object.entries(d.values)
            .slice(0, 6)
            .map(([k, v]) => `${k}: ${v}`)
            .join(" · ")
        ) : (
          (d.note ?? "")
        ),
      ])}
    />
  );
}

function ReportButtons({ id }: { id: string }) {
  const { t, act, busy } = useUI();
  const kinds = [
    ["errors", "tfReportErrors"],
    ["skipped", "tfReportSkipped"],
    ["diff", "tfReportDiff"],
  ] as const;
  return (
    <details className="report-menu">
      <summary data-help-id="Transfer.047">{t("tfSaveReport")}</summary>
      {kinds.map(([kind, label]) => (
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-key={label} data-help-id="Transfer.048"
          key={kind}
          disabled={busy}
          onClick={() =>
            void act("transferReport", { id, kind }).catch(() => {})
          }
        >
          {t(label)}
        </HelpButton>
      ))}
    </details>
  );
}

function ResultPanel({
  result,
  onDone,
}: {
  result: TransferResult;
  onDone: () => void;
}) {
  const { t, act, busy, confirm } = useUI();
  const [rolled, setRolled] = useState(false);
  return (
    <section className="panel" aria-label={t("tfOutputs")}>
      <h3>{t("tfOutputs")}</h3>
      <Table
        headers={[t("tfFile"), t("tfRowsCount"), t("tfBytes")]}
        rows={result.outputs.map((o) => [
          o.file,
          o.rows,
          `${Math.round(o.bytes / 1024)} KB`,
        ])}
      />
      {result.backup && (
        <p className="footnote">
          {t("tfBackup")}: {result.backup.copy}
        </p>
      )}
      {result.runId && !rolled && (
        <div className="toolbar">
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Transfer.049"
            disabled={busy}
            onClick={() =>
              void (async () => {
                if (!(await confirm(t("tfRollbackConfirm")))) return;
                await act("transferRollback", { id: result.runId });
                setRolled(true);
                onDone();
              })().catch(() => {})
            }
          >
            {t("tfRollback")}
          </HelpButton>
          <ReportButtons id={result.runId} />
        </div>
      )}
      {rolled && <p className="notice">{t("tfRolledBack")}</p>}
    </section>
  );
}
