import { HelpSelect } from "./HoverHelp";
import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useEffect, useState, useRef, useMemo } from "react";
import {
  allocationModes,
  allocationRuleSchema,
  type TradeView,
  type TradeMapping,
  type TradePlan,
  type TradeAnalysis,
  type TradeRecipe,
  type AllocationRule,
  type TradeQuality,
  type TradeDraft,
  type TradeSessionDocument,
  type TradeSessionOpened,
  type TradeSessionComparison,
  type TradeRecoveryItem,
  type TradeRecoveryOpened,
  type MonthHistory,
  type TradeDemandResult,
} from "../shared/trading";
import { suggestTradeMapping, assertRecipeColumns } from "../shared/trade-mapping";
import { RuleEditor, emptyGroup } from "./RuleEditor";
import { SmartTablePanel } from "./SmartMove";
import { BarChart } from "./Charts";
import { Field, Modal, Table, useUI, errorText } from "./ui";
import type { Key } from "./i18n";
import { excelVersions, excelProfiles, sinceLabel, type ExcelVersion, type WorkbookCompatibility } from "../shared/excel-compatibility";
import { matchesSearch } from "../shared/search-fold";
import { compareTradePlans } from "../shared/trade-variants";
import { TradeAutosave } from "./trade-autosave";
import { setTradingGuard } from "./trade-lifecycle";
import {TradeLedger} from "./TradeLedger";
import {TradeHistory} from "./TradeHistory";

const fields = [
  "sku",
  "store",
  "stock",
  "name",
  "sales",
  "reserve",
  "incoming",
  "incomingReceived",
  "incomingDate",
  "minimum",
  "maximum",
  "pack",
  "priority",
  "weight",
] as const;
const operations = [
  "add",
  "rename",
  "delete",
  "move",
  "hide",
  "copy",
  "fill",
  "calculate",
] as const;
const makeRule = (name: string): AllocationRule =>
  allocationRuleSchema.parse({ name });
type Template = { name: string; recipe: TradeRecipe };

export function TradeWorkspace({ close }: { close: () => void }) {
  const { t, act, busy, confirm } = useUI();
  const [view, setView] = useState<TradeView | null>(null);
  const [excelVersion, setExcelVersion] = useState<ExcelVersion>("2007");
  const [compatibility, setCompatibility] = useState<WorkbookCompatibility | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [tableId, setTableId] = useState("");
  const [mapping, setMapping] = useState<Partial<TradeMapping>>({});
  const [rules, setRules] = useState<AllocationRule[]>([makeRule("1")]);
  const [ruleIndex, setRuleIndex] = useState(0);
  const [blank, setBlank] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [plan, setPlan] = useState<TradePlan | null>(null);
  const [previousPlan, setPreviousPlan] = useState<TradePlan | null>(null);
  const lastPlan = useRef<TradePlan | null>(null);
  const operationInFlight = useRef(false);
  const generation = useRef(0);
  const variantRows = useMemo(() => previousPlan && plan && previousPlan.revision === plan.revision ? compareTradePlans(previousPlan, plan) : [], [previousPlan, plan]);
  // Одни и те же подписи на экране и в выгруженном файле, на языке интерфейса (как в таблице плана).
  const variantHeaders = [t("tf_sku"), t("tradeFrom"), t("tradeTo"), t("tradeVariantBefore"), t("tradeVariantAfter")];
  const [analysis, setAnalysis] = useState<TradeAnalysis | null>(null);
  const [analysisScope, setAnalysisScope] = useState<TradeAnalysis["scope"]>("network");
  const [analysisDate,setAnalysisDate]=useState("");
  const [history,setHistory]=useState<MonthHistory>([]);
  const [demand,setDemand]=useState<TradeDemandResult|null>(null);
  const [onlyPurchase, setOnlyPurchase] = useState(false);
  const [tab, setTab] = useState<
    "structure" | "quality" | "planning" | "analysis" | "smart"
  >("structure");
  const [quality, setQuality] = useState<TradeQuality | null>(null);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [header, setHeader] = useState(1);
  const [grouped, setGrouped] = useState(false);
  const [column, setColumn] = useState("");
  const [operation, setOperation] =
    useState<(typeof operations)[number]>("add");
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [valueType, setValueType] = useState("text");
  const [position, setPosition] = useState(1);
  const [expression, setExpression] = useState("");
  const [templates, setTemplates] = useState<Template[]>([]);
  const [template, setTemplate] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [columnPage, setColumnPage] = useState(0);
  const [operating, setOperating] = useState(false);
  const [document, setDocument] = useState<TradeSessionDocument | null>(null);
  const [comparison, setComparison] = useState<TradeSessionComparison | null>(null);
  const [savedFingerprint, setSavedFingerprint] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<{ resolve: (choice: "save" | "discard" | "cancel") => void; recovery?:boolean } | null>(null);
  const leavingRef=useRef(leaving);
  leavingRef.current=leaving;
  const [autosave,setAutosave]=useState(true);
  const [recoveryError,setRecoveryError]=useState("");
  const [recoverySaved,setRecoverySaved]=useState<{id:string;savedAt:string;key:string}|null>(null);
  const [recoveryItems,setRecoveryItems]=useState<TradeRecoveryItem[]>([]);
  const [recoveryOpen,setRecoveryOpen]=useState(false);
  const [closing,setClosing]=useState(false);
  const recoveryRef=useRef<typeof recoverySaved>(null);
  const live=useRef<{session:string;fingerprint:string}|null>(null);
  const mounted=useRef(true);
  const discardPending=useRef(false);
  const [autosaver]=useState(()=>new TradeAutosave<{id:string;savedAt:string}>(
    (key,result)=>{
      if(mounted.current && key.startsWith(`${live.current?.session}|`)) {
        recoveryRef.current={...result,key};setRecoverySaved({...result,key});setRecoveryError("");
        setRecoveryItems(items=>[{id:result.id,savedAt:result.savedAt,generations:Math.min(2,(items.find(i=>i.id===result.id)?.generations??0)+1)},...items.filter(i=>i.id!==result.id)]);
      }
    },
    e=>{if(mounted.current) setRecoveryError(errorText(e));},
  ));
  const table = view?.tables.find((s) => s.id === tableId);
  const rule = rules[ruleIndex] ?? rules[0];
  const headers = table?.headers ?? [];
  const workspaceDraft: TradeDraft = {
    selected, table: tableId, mapping, rules, blankNumbers: blank ? "zero" : "reject",
    scope: analysisScope, excelVersion, search, onlyPurchase,
    ...(analysisDate?{analysisDate}:{}),...(history.length?{history}:{}),
  };
  const fingerprintFor = (current: TradeView, draft: TradeDraft) => JSON.stringify({
    revision: current.revision,
    structure: current.tables.map(({ id, headerRow, grouped }) => ({ id, headerRow, grouped })),
    draft,
  });
  const fingerprint = view ? fingerprintFor(view, workspaceDraft) : "";
  const dirty = Boolean(view && fingerprint !== savedFingerprint);
  live.current=view?{session:view.session,fingerprint}:null;
  const recoveryTask=()=>view?{key:`${view.session}|${fingerprint}`,save:()=>window.storeflow.call<{id:string;savedAt:string}>("tradeRecoveryWrite",{session:view.session,revision:view.revision,draft:workspaceDraft})}:null;
  const expirySave = useRef(recoveryTask); expirySave.current = recoveryTask;
  useEffect(() => {
    const preserve = () => { const task = expirySave.current(); if (task) void task.save().catch(e => setMessage(errorText(e))); };
    window.document.addEventListener("storeflow:license-expired", preserve);
    return () => window.document.removeEventListener("storeflow:license-expired", preserve);
  }, []);
  useEffect(()=>{
    autosaver.change(autosave && dirty && !busy && !operating?recoveryTask():null);
  },[autosave,dirty,fingerprint,busy,operating,autosaver]);
  const lifecycle=useRef<(reason:"quit"|"navigate")=>Promise<boolean>>(async()=>true);
  lifecycle.current=async(reason)=>{
    if(!mounted.current) return false;
    // Let an accepted UI mutation settle before capturing its resulting view/draft.
    if(operationInFlight.current) {
      const deadline=Date.now()+12000;
      while(operationInFlight.current && Date.now()<deadline) await new Promise(r=>setTimeout(r,25));
      return operationInFlight.current?false:lifecycle.current(reason);
    }
    if(reason==="quit" && autosave && dirty) {
      setClosing(true);
      try {for(;;) {
        try {autosaver.change(recoveryTask());await autosaver.flush();return mounted.current;}
        catch {if(!mounted.current)return false;const choice=await new Promise<"save"|"discard"|"cancel">(resolve=>setLeaving({resolve,recovery:true}));if(choice==="save")continue;return choice==="discard";}
      }} finally {if(mounted.current)setClosing(false);}
    }
    const allowed=await mayLeave();
    if(allowed) await finishDiscard();
    if(!mounted.current) return false;
    if(allowed && reason==="navigate" && view) await window.storeflow.call("tradeClose",{session:view.session});
    return allowed;
  };
  useEffect(()=>{
    mounted.current=true;
    autosaver.resume();
    const clear=setTradingGuard(reason=>lifecycle.current(reason));
    void window.storeflow.call<TradeRecoveryItem[]>("tradeRecoveryList").then(items=>{if(mounted.current)setRecoveryItems(items);}).catch(e=>{if(mounted.current)setRecoveryError(errorText(e));});
    return ()=>{mounted.current=false;leavingRef.current?.resolve("cancel");clear();autosaver.dispose();};
  },[autosaver]);
  const invalidate = () => {
    generation.current++;
    setCompatibility(null);
    setPlan(null);
    setAnalysis(null);
    setDemand(null);
    setQuality(null);
    setExcluded([]);
    setMessage("");
    setPage(0);
  };
  const run = (fn: () => Promise<unknown>) => {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    setOperating(true);
    setError("");
    void Promise.resolve().then(fn).catch((e) => setError(errorText(e))).finally(() => { operationInFlight.current = false; setOperating(false); });
  };
  const updateView = (next: TradeView) => {
    lastPlan.current = null;
    setPreviousPlan(null);
    setView(next);
    setColumnPage(0);
    invalidate();
    const current = next.tables.find((t) => t.id === tableId);
    if (current)
      setColumn((previous) =>
        current.headers.includes(previous)
          ? previous
          : (current.headers[0] ?? ""),
      );
  };
  const patch = (next: Partial<AllocationRule>) => {
    setRules(rules.map((r, i) => (i === ruleIndex ? { ...r, ...next } : r)));
    invalidate();
  };
  const recipe = (): TradeRecipe => ({
    version: 1,
    mapping: mapping as TradeMapping,
    blankNumbers: blank ? "zero" : "reject",
    sourceColumns: table?.columns.filter((c) => Object.values(mapping).includes(c.name)).map((c) => ({ name: c.name, type: c.type })),
    rules: rules.map((r) => ({
      ...r,
      sources: r.sources.map((v) => v.trim()).filter(Boolean),
      targets: r.targets.map((v) => v.trim()).filter(Boolean),
    })),
  });
  const loadTemplates = () =>
    act<Template[]>("tradeTemplates").then(setTemplates);
  useEffect(() => {
    void window.storeflow
      .call<Template[]>("tradeTemplates")
      .then(setTemplates)
      .catch((e) => setError(errorText(e)));
  }, []);
  const loadRecipe = (r: TradeRecipe) => {
    try { if (view) assertRecipeColumns(r, view.tables.filter((t) => selected.includes(t.id))); }
    catch (e) { setError(errorText(e)); return; }
    setMapping(r.mapping);
    setRules(r.rules);
    setRuleIndex(0);
    setBlank(r.blankNumbers === "zero");
    invalidate();
  };
  async function saveWorkspace(saveAs = false) {
    if (!view) return false;
    const captured = fingerprint;
    const saved = await act<TradeSessionDocument | null>("tradeSessionSave", {
      session: view.session, revision: view.revision, draft: workspaceDraft, saveAs: saveAs || !document,
    });
    if(!mounted.current) return false;
    if (!saved) return false;
    setDocument(saved);
    setSavedFingerprint(captured);
    if(live.current?.fingerprint===captured) {
      autosaver.change(null);await autosaver.settle();
      if(!mounted.current) return false;
      if(recoveryRef.current && live.current?.fingerprint===captured) {
        try {const id=recoveryRef.current.id;await window.storeflow.call("tradeRecoveryDelete",{id});setRecoveryItems(items=>items.filter(i=>i.id!==id));recoveryRef.current=null;setRecoverySaved(null);autosaver.forget();}
        catch(e) {setRecoveryError(errorText(e));}
      }
    }
    return true;
  }
  async function finishDiscard(preserveRecovery?: string) {
    if(!mounted.current) return;
    if(!discardPending.current) return;
    autosaver.change(null);await autosaver.settle();
    if(!mounted.current) return;
    if(recoveryRef.current && recoveryRef.current.id!==preserveRecovery) {const id=recoveryRef.current.id;await window.storeflow.call("tradeRecoveryDelete",{id});setRecoveryItems(items=>items.filter(i=>i.id!==id));}
    recoveryRef.current=null;setRecoverySaved(null);autosaver.forget();discardPending.current=false;
  }
  async function mayLeave() {
    if(!mounted.current) return false;
    discardPending.current=false;
    if (!dirty) return true;
    const choice = await new Promise<"save" | "discard" | "cancel">(resolve => setLeaving({ resolve }));
    if(choice==="discard") discardPending.current=true;
    return choice === "discard" || (choice === "save" && await saveWorkspace());
  }
  function answerLeaving(choice: "save" | "discard" | "cancel") {
    leaving?.resolve(choice);
    setLeaving(null);
  }
  async function restoreWorkspace() {
    if (!(await mayLeave())) return;
    const opened = await act<TradeSessionOpened | null>("tradeSessionOpen", view ? { replace: view.session, revision: view.revision } : {});
    if (!opened || !mounted.current) return;
    await finishDiscard();
    if(!mounted.current) return;
    recoveryRef.current=null;setRecoverySaved(null);autosaver.forget();
    const { view: next, draft } = opened;
    updateView(next);
    setSelected(draft.selected); setTableId(draft.table); setMapping(draft.mapping);
    setRules(draft.rules); setRuleIndex(0); setBlank(draft.blankNumbers === "zero");
    setAnalysisScope(draft.scope); setExcelVersion(draft.excelVersion);
    setSearch(draft.search); setOnlyPurchase(draft.onlyPurchase);
    setAnalysisDate(draft.analysisDate??"");setHistory(draft.history??[]);
    const active = next.tables.find(t => t.id === draft.table)!;
    setColumn(active.headers[0] ?? ""); setHeader(active.headerRow); setGrouped(active.grouped);
    setDocument(opened.document); setSavedFingerprint(fingerprintFor(next, draft));
    setMessage(t("tradeSessionRestored"));
  }
  async function open() {
    if (!(await mayLeave())) return;
    const next = await act<TradeView | null>("tradeOpen");
    if (!next || !mounted.current) return;
    await finishDiscard();
    if(!mounted.current) return;
    if (view) await act("tradeClose", { session: view.session });
    updateView(next);
    setSelected([next.tables[0].id]);
    setTableId(next.tables[0].id);
    setColumn(next.tables[0].headers[0] ?? "");
    setMapping(suggestTradeMapping(next.tables[0].headers));
    setAnalysisDate("");setHistory([]);
    setHeader(next.tables[0].headerRow);
    setGrouped(next.tables[0].grouped);
    setDocument(null); setSavedFingerprint(null);
    setAutosave(true);
    recoveryRef.current=null;setRecoverySaved(null);autosaver.forget();
  }
  async function restoreRecovery(id:string) {
    if(!(await mayLeave())) return;
    const opened=await act<TradeRecoveryOpened>("tradeRecoveryRestore",{id,...(view?{replace:view.session,revision:view.revision}:{})});
    if(!mounted.current) return;
    await finishDiscard(opened.id);
    const {view:next,draft}=opened;
    updateView(next);setSelected(draft.selected);setTableId(draft.table);setMapping(draft.mapping);
    setRules(draft.rules);setRuleIndex(0);setBlank(draft.blankNumbers==="zero");setAnalysisScope(draft.scope);setExcelVersion(draft.excelVersion);setSearch(draft.search);setOnlyPurchase(draft.onlyPurchase);
    setAnalysisDate(draft.analysisDate??"");setHistory(draft.history??[]);
    const active=next.tables.find(t=>t.id===draft.table)!;setColumn(active.headers[0]??"");setHeader(active.headerRow);setGrouped(active.grouped);
    setDocument(null);setSavedFingerprint(null);autosaver.forget();
    recoveryRef.current={id:opened.id,savedAt:opened.savedAt,key:""};setRecoverySaved(recoveryRef.current);
    setRecoveryOpen(false);setMessage(t(opened.fallback?"tradeRecoveryFallback":"tradeRecoveryRestored")+" "+new Date(opened.savedAt).toLocaleString());
  }
  async function exportFile(
    kind: "tables" | "plan" | "analysis" | "original" | "quality" | "demand",
    id?: string,
  ) {
    if (view)
      await act("tradeExport", { session: view.session, kind, table: id, version: excelVersion });
  }
  async function calculatePlan(checkQuality = false) {
    if (!view) return;
    const captured = generation.current, prepared = recipe();
    assertRecipeColumns(prepared, view.tables.filter((t) => selected.includes(t.id)));
    setPlan(null);
    if (checkQuality) {
      const result = await act<TradeQuality>("tradeQuality", { session: view.session, tables: selected, mapping: prepared.mapping, blankNumbers: prepared.blankNumbers });
      if (captured !== generation.current) return;
      setQuality(result);
      if (result.issueCount) { setTab("quality"); return; }
    }
    const result = await act<TradePlan>("tradePlan", { session: view.session, tables: selected, recipe: prepared });
    if (captured !== generation.current) return;
    setPreviousPlan(lastPlan.current);
    lastPlan.current = result;
    setPlan(result); setPage(0); setTab("planning");
  }
  const selectTable = (id: string) => {
    setCompatibility(null);
    setTableId(id);
    setColumnPage(0);
    const table = view?.tables.find((t) => t.id === id);
    setColumn(table?.headers[0] ?? "");
    setHeader(table?.headerRow ?? 1);
    setGrouped(table?.grouped ?? false);
  };
  const numeric = (key: keyof AllocationRule, title: Key, optional = false) => (
    <Field label={t(title)}>
      <GuidedInput data-help-key={title} data-help-id="TradeWorkspace.001"
        type="number"
        min={0}
        step={["priority", "periodDays", "coverDays"].includes(key) ? 1 : 0.001}
        value={(rule[key] as number | undefined) ?? ""}
        onChange={(e) =>
          patch({
            [key]:
              optional && e.target.value === ""
                ? undefined
                : Number(e.target.value),
          })
        }
      />
    </Field>
  );
  const allVisible =
    table?.columns.map((c, i) => ({ ...c, i })).filter((c) => !c.hidden) ?? [];
  const visible = allVisible.slice(columnPage * 40, (columnPage + 1) * 40);
  const products = useMemo(() => (analysis?.products ?? []).filter(
    (p) =>
      (!onlyPurchase || (p.purchase ?? 0) > 0 || (p.uncovered ?? 0) > 0) &&
      (!search || matchesSearch(p.sku + " " + p.name + " " + (p.store ?? ""), search)),
  ), [analysis, onlyPurchase, search]);
  return (
    <Modal
      title={t("tradeTitle")}
      closeDisabled={busy || operating || closing}
      close={() => {
        if (!busy && !operating)
          run(async () => {
            if (!(await mayLeave())) return;
            await finishDiscard();
            if (view) await act("tradeClose", { session: view.session });
            close();
          });
      }}
    >
      <fieldset className="trade-workspace" disabled={busy || operating || closing}>
        <p className="notice">{t("tradeHint")}</p>
        <p className="footnote">{t("tradeSessionHint")}</p>
        <label className="check"><GuidedInput data-help-id="TradeWorkspace.002" type="checkbox" checked={autosave} onChange={e=>{setAutosave(e.target.checked);if(!e.target.checked)autosaver.change(null);}} />{t("tradeAutosave")}</label>
        <p className="footnote">{t("tradeRecoveryHint")}</p>
        <p data-testid="trade-recovery-status" aria-live="polite">{t(!autosave?"tradeAutosaveOff":recoverySaved?"tradeRecoverySaved":view && dirty?"tradeRecoveryPending":"tradeAutosaveReady")}{recoverySaved && <> · {new Date(recoverySaved.savedAt).toLocaleString()}{recoverySaved.key!==`${view?.session}|${fingerprint}` && <> · {t("tradeRecoveryPending")}</>}</>}</p>
        {recoveryError && <p role="alert" className="error-text">{recoveryError} <button data-help-id="TradeWorkspace.003" onClick={()=>{autosaver.change(recoveryTask());autosaver.retry();}}>{t("tradeRecoveryRetry")}</button></p>}
        <button data-help-id="TradeWorkspace.004" onClick={()=>run(async()=>{setRecoveryItems(await window.storeflow.call<TradeRecoveryItem[]>("tradeRecoveryList"));setRecoveryOpen(true);})}>{t("tradeRecoveryList")} ({recoveryItems.length})</button>
        {recoveryItems.length>0 && <p className="notice">{t("tradeRecoveryAvailable")}</p>}
        <TradeLedger view={view} plan={tab==="planning"?plan:null} run={run} disabled={busy||operating||closing}/>
        {view && <p data-testid="trade-session-status" aria-live="polite">
          <strong>{document?.name ?? t("tradeSessionNew")}</strong>{" · "}
          {t(dirty ? "tradeSessionUnsaved" : "tradeSessionSaved")}
          {document && <> · {t("tradeSessionLastSaved")}: {new Date(document.savedAt).toLocaleString()}</>}
        </p>}
        {error && !recoveryOpen && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="notice">
            {message}
          </p>
        )}
        <div className="toolbar">
          <button data-help-id="TradeWorkspace.005" onClick={() => run(restoreWorkspace)}>{t("tradeSessionOpen")}</button>
          {view && <button data-help-topic="workspace" onClick={() => run(async () => {
            const result = await act<TradeSessionComparison | null>("tradeSessionCompare", {
              session: view.session, revision: view.revision, draft: workspaceDraft,
            });
            if (result) setComparison(result);
          })}>{t("tradeSessionCompare")}</button>}
          <HelpButton data-help-disabled-reason={(!view) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.006" disabled={!view} onClick={() => run(() => saveWorkspace())}>{t("tradeSessionSave")}</HelpButton>
          <HelpButton data-help-disabled-reason={(!view) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.007" disabled={!view} onClick={() => run(() => saveWorkspace(true))}>{t("tradeSessionSaveAs")}</HelpButton>
          <HelpButton data-help-disabled-reason={(!view) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : (!tableId) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.008" disabled={!view || !tableId} onClick={() => run(async () => {
            if (await act("tradeSessionSource", { session: view!.session, table: tableId })) {
              setSavedFingerprint(null); setMessage(t("tradeSessionSourceVerified"));
            }
          })}>{t("tradeSessionSource")}</HelpButton>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="TradeWorkspace.009" className="primary" disabled={busy} onClick={() => run(open)}>
            {t("tradeOpen")}
          </HelpButton>
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!view?.canUndo) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.010"
            disabled={busy || !view?.canUndo}
            onClick={() =>
              run(async () =>
                updateView(
                  await act<TradeView>("tradeUndo", { session: view!.session }),
                ),
              )
            }
          >
            {t("tradeUndo")}
          </HelpButton>
        </div>
        {view && table && (
          <>
            <Field label={t("sheet")}>
              <select data-help-id="TradeWorkspace.011"
                value={tableId}
                onChange={(e) => selectTable(e.target.value)}
              >
                {view.tables.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.file} · {s.sheet} ({s.count})
                  </option>
                ))}
              </select>
            </Field>
            <div className="tabs" role="tablist">
              {(["structure", "quality", "planning", "analysis", "smart"] as const).map(
                (k) => (
                  <button data-help-id="TradeWorkspace.012"
                    key={k}
                    role="tab"
                    className={tab === k ? "active" : ""}
                    aria-selected={tab === k}
                    onClick={() => {
                      setTab(k);
                      setPage(0);
                    }}
                  >
                    {t(
                      k === "structure"
                        ? "tradeStructure"
                        : k === "quality"
                          ? "tradeQuality"
                          : k === "planning"
                            ? "tradePlanning"
                            : k === "smart"
                              ? "smTradeTab"
                              : "tradeAnalysis",
                    )}
                  </button>
                ),
              )}
            </div>
            {tab === "structure" && (
              <>
                <div className="trade-grid">
                  <Field label={t("tradeHeader")}>
                    <GuidedInput data-help-id="TradeWorkspace.013"
                      type="number"
                      min={1}
                      max={100}
                      value={header}
                      onChange={(e) => setHeader(Number(e.target.value))}
                    />
                  </Field>
                  <label className="inline-check">
                    <GuidedInput data-help-id="TradeWorkspace.014"
                      type="checkbox"
                      checked={grouped}
                      onChange={(e) => setGrouped(e.target.checked)}
                    />
                    {t("tradeGrouped")}
                  </label>
                  <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (view.revision > 0) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.015"
                    disabled={busy || view.revision > 0}
                    onClick={() =>
                      run(async () => {
                        const v = await act<TradeView>("tradeConfigure", {
                          session: view.session,
                          table: tableId,
                          headerRow: header,
                          grouped,
                        });
                        updateView(v);
                        setMapping(
                          suggestTradeMapping(
                            v.tables.find((t) => t.id === tableId)!.headers,
                          ),
                        );
                      })
                    }
                  >
                    {t("tradeRead")}
                  </HelpButton>
                </div>
                {table.warnings.map((w) => (
                  <p className="notice" key={w}>
                    {w}
                  </p>
                ))}
                <h3>
                  {t("tradePreview")} · {table.count}
                </h3>
                {allVisible.length > 40 && (
                  <div className="pagination">
                    <HelpButton data-help-disabled-reason={(!columnPage) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="TradeWorkspace.016"
                      disabled={!columnPage}
                      onClick={() => setColumnPage(columnPage - 1)}
                    >
                      {t("previous")}
                    </HelpButton>
                    <span>
                      {t("tradeColumn")}: {columnPage * 40 + 1}–
                      {Math.min((columnPage + 1) * 40, allVisible.length)} /{" "}
                      {allVisible.length}
                    </span>
                    <HelpButton data-help-disabled-reason={((columnPage + 1) * 40 >= allVisible.length) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="TradeWorkspace.017"
                      disabled={(columnPage + 1) * 40 >= allVisible.length}
                      onClick={() => setColumnPage(columnPage + 1)}
                    >
                      {t("next")}
                    </HelpButton>
                  </div>
                )}
                <div className="table-wrap trade-preview">
                  <table>
                    <thead>
                      <tr>
                        <th>#</th>
                        {visible.map((c) => (
                          <th key={c.name}>
                            {c.name}
                            <small> · {c.type}</small>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {table.sample.map((r, i) => (
                        <tr key={i}>
                          <td>{table.rowNumbers[i]}</td>
                          {visible.map((c) => (
                            <td key={c.name}>
                              {r[c.i] === null
                                ? "∅"
                                : r[c.i] === undefined
                                  ? "—"
                                  : String(r[c.i])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="trade-grid">
                  <Field label={t("tradeOp")}>
                    <select data-help-id="TradeWorkspace.018"
                      value={operation}
                      onChange={(e) =>
                        setOperation(e.target.value as typeof operation)
                      }
                    >
                      {operations.map((op) => (
                        <option key={op} value={op}>
                          {t(("tc_" + op) as Key)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={t("tradeColumn")}>
                    <select data-help-id="TradeWorkspace.019"
                      value={column}
                      onChange={(e) => setColumn(e.target.value)}
                    >
                      {headers.map((h) => (
                        <option key={h}>{h}</option>
                      ))}
                    </select>
                  </Field>
                  {["add", "rename", "copy", "calculate"].includes(
                    operation,
                  ) && (
                    <Field label={t("tradeName")}>
                      <GuidedInput data-help-id="TradeWorkspace.020"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </Field>
                  )}
                  {["add", "fill"].includes(operation) && (
                    <>
                      <Field label={t("tradeFillType")}>
                        <select data-help-id="TradeWorkspace.021"
                          value={valueType}
                          onChange={(e) => setValueType(e.target.value)}
                        >
                          <option value="text">{t("tradeTypeText")}</option>
                          <option value="number">{t("tradeTypeNumber")}</option>
                          <option value="blank">{t("tradeTypeBlank")}</option>
                        </select>
                      </Field>
                      {valueType !== "blank" && (
                        <Field label={t("tradeValue")}>
                          <GuidedInput data-help-id="TradeWorkspace.022"
                            value={value}
                            onChange={(e) => setValue(e.target.value)}
                          />
                        </Field>
                      )}
                    </>
                  )}
                  {operation === "move" && (
                    <Field label={t("tradePosition")}>
                      <GuidedInput data-help-id="TradeWorkspace.023"
                        type="number"
                        min={1}
                        max={headers.length}
                        value={position}
                        onChange={(e) => setPosition(Number(e.target.value))}
                      />
                    </Field>
                  )}
                  {operation === "calculate" && (
                    <Field label={t("tradeExpression")}>
                      <GuidedInput data-help-id="TradeWorkspace.024"
                        placeholder="ROUND([Цена] * [Остаток], 2)"
                        value={expression}
                        onChange={(e) => setExpression(e.target.value)}
                      />
                    </Field>
                  )}
                </div>
                <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="TradeWorkspace.025"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      if (
                        ["delete", "fill"].includes(operation) &&
                        !(await confirm(t("tradeConfirmText")))
                      )
                        return;
                      if (
                        ["fill", "add"].includes(operation) &&
                        valueType === "number" &&
                        (!value.trim() ||
                          !Number.isFinite(Number(value.replace(",", "."))))
                      )
                        throw new Error(t("tradeTypeNumber"));
                      updateView(
                        await act<TradeView>("tradeColumn", {
                          session: view.session,
                          table: tableId,
                          operation,
                          column,
                          name: name || undefined,
                          position: position - 1,
                          expression,
                          value:
                            valueType === "blank"
                              ? null
                              : valueType === "number"
                                ? Number(value.replace(",", "."))
                                : value,
                        }),
                      );
                    })
                  }
                >
                  {t("tradeColumnApply")}
                </HelpButton>
                <p className="footnote">{t("tradeExportHint")}</p>
                <Field label={t("fxVersion")}>
                  <HelpSelect data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="TradeWorkspace.026" disabled={busy} value={excelVersion} onChange={e => { setExcelVersion(e.target.value as ExcelVersion); setCompatibility(null); }}>
                    {excelVersions.map(v => <option key={v} value={v}>{excelProfiles[v].label} · {excelProfiles[v].applicationVersion}</option>)}
                  </HelpSelect>
                </Field>
                <p className="footnote">{t("fxProfileHint")}</p>
                <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="TradeWorkspace.027" disabled={busy} onClick={() => run(async () => setCompatibility(await act<WorkbookCompatibility>("tradeCompatibility", { session: view!.session, table: tableId, version: excelVersion })))}>{t("fxCompatibility")}</HelpButton>
                {compatibility && <section className="notice" data-testid="excel-compatibility" aria-live="polite">
                  <p>{compatibility.unsupported.length ? t("fxBlocked") : t("fxCompatible")}</p>
                  <ul>{compatibility.unsupported.slice(0, 20).map((f, i) => <li key={i}>{f.sheet}!{f.cell}: {f.name} · {sinceLabel(f.since)}</li>)}</ul>
                  {!!compatibility.unknown.length && <p>{t("fxUnknown")}: {compatibility.unknown.join(", ")}</p>}
                </section>}
                <div className="toolbar">
                  <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="TradeWorkspace.028"
                    disabled={busy}
                    onClick={() => run(() => exportFile("tables"))}
                  >
                    {t("tradeExport")}
                  </HelpButton>
                  <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="TradeWorkspace.029"
                    disabled={busy}
                    onClick={() => run(() => exportFile("tables", tableId))}
                  >
                    {t("tradeTableExport")}
                  </HelpButton>
                  <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!table.file.toLowerCase().endsWith(".xlsx")) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.030"
                    disabled={
                      busy || !table.file.toLowerCase().endsWith(".xlsx")
                    }
                    onClick={() => run(() => exportFile("original", tableId))}
                  >
                    {t("tradeOriginal")}
                  </HelpButton>
                </div>
              </>
            )}
            {tab !== "structure" && (
              <>
                <fieldset>
                  <legend>{t("tradeSelect")}</legend>
                  {view.tables.map((s) => (
                    <label className="inline-check" key={s.id}>
                      <GuidedInput data-help-id="TradeWorkspace.031"
                        type="checkbox"
                        checked={selected.includes(s.id)}
                        onChange={(e) => {
                          setSelected(
                            e.target.checked
                              ? [...selected, s.id]
                              : selected.filter((id) => id !== s.id),
                          );
                          invalidate();
                        }}
                      />
                      {s.file} · {s.sheet}
                    </label>
                  ))}
                </fieldset>
                <details open>
                  <summary data-help-id="TradeWorkspace.032">{t("tradeMapping")}</summary>
                  <div className="trade-grid">
                    {fields.map((field) => (
                      <Field label={t(("tf_" + field) as Key)} key={field}>
                        <select data-help-id="TradeWorkspace.033"
                          value={mapping[field] ?? ""}
                          onChange={(e) => {
                            setMapping({
                              ...mapping,
                              [field]: e.target.value || undefined,
                            });
                            invalidate();
                          }}
                        >
                          <option value="">—</option>
                          {headers.map((h) => (
                            <option key={h}>{h}</option>
                          ))}
                        </select>
                      </Field>
                    ))}
                  </div>
                </details>
                <label className="inline-check">
                  <GuidedInput data-help-id="TradeWorkspace.034"
                    type="checkbox"
                    checked={blank}
                    onChange={(e) => {
                      setBlank(e.target.checked);
                      invalidate();
                    }}
                  />
                  {t("tradeBlank")}
                </label>
                <p className="footnote">{t("tradeBlankHint")}</p>
              </>
            )}
            {tab === "planning" && (
              <>
                <div className="toolbar">
                  <Field label={t("tradeRule")}>
                    <select data-help-id="TradeWorkspace.035"
                      value={ruleIndex}
                      onChange={(e) => setRuleIndex(Number(e.target.value))}
                    >
                      {rules.map((r, i) => (
                        <option key={i} value={i}>
                          {i + 1}. {r.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <HelpButton data-help-disabled-reason={(rules.length >= 30) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.036"
                    disabled={rules.length >= 30}
                    onClick={() => {
                      setRules([...rules, makeRule(String(rules.length + 1))]);
                      setRuleIndex(rules.length);
                      invalidate();
                    }}
                  >
                    {t("tradeAddRule")}
                  </HelpButton>
                  <HelpButton data-help-disabled-reason={(rules.length >= 30) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.037"
                    disabled={rules.length >= 30}
                    onClick={() => {
                      setRules([
                        ...rules,
                        { ...structuredClone(rule), name: rule.name + " (2)" },
                      ]);
                      setRuleIndex(rules.length);
                      invalidate();
                    }}
                  >
                    {t("tradeCopyRule")}
                  </HelpButton>
                  <HelpButton data-help-disabled-reason={(rules.length <= 1) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.038"
                    disabled={rules.length <= 1}
                    onClick={() => {
                      setRules(rules.filter((_, i) => i !== ruleIndex));
                      setRuleIndex(0);
                      invalidate();
                    }}
                  >
                    {t("tradeRemoveRule")}
                  </HelpButton>
                </div>
                <div className="trade-grid">
                  <Field label={t("tradeRuleName")}>
                    <GuidedInput data-help-id="TradeWorkspace.039"
                      value={rule.name}
                      onChange={(e) => patch({ name: e.target.value })}
                    />
                  </Field>
                  {numeric("priority", "tradePriority")}
                  <Field label={t("tradeSources")}>
                    <GuidedInput data-help-id="TradeWorkspace.040"
                      value={rule.sources.join("|")}
                      onChange={(e) =>
                        patch({ sources: e.target.value.split("|") })
                      }
                    />
                  </Field>
                  <Field label={t("tradeTargets")}>
                    <GuidedInput data-help-id="TradeWorkspace.041"
                      value={rule.targets.join("|")}
                      onChange={(e) =>
                        patch({ targets: e.target.value.split("|") })
                      }
                    />
                  </Field>
                  <Field label={t("tradeMode")} help="legacy">
                    <select data-help-id="TradeWorkspace.042"
                      value={rule.mode}
                      onChange={(e) =>
                        patch({
                          mode: e.target.value as AllocationRule["mode"],
                        })
                      }
                    >
                      {allocationModes.map((m) => (
                        <option key={m} value={m}>
                          {t(("tm_" + m) as Key)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {numeric("minimum", "tradeMinimum")}
                  {numeric("targetStock", "tradeTarget")}
                  {numeric("maximum", "tradeMaximum", true)}
                  {numeric("pack", "tradePack")}
                  {rule.mode === "fixed" && numeric("fixed", "tradeFixed")}
                  {numeric("periodDays", "tradePeriod")}
                  {numeric("coverDays", "tradeCover")}
                </div>
                <label className="inline-check">
                  <GuidedInput data-help-id="TradeWorkspace.043"
                    type="checkbox"
                    checked={rule.useDemand}
                    onChange={(e) => patch({ useDemand: e.target.checked })}
                  />
                  {t("tradeDemand")}
                </label>
                <h3>{t("tradeSourceFilter")}</h3>
                <RuleEditor
                  extended
                  headers={headers}
                  rule={rule.sourceFilter ?? emptyGroup()}
                  onChange={(r) => patch({ sourceFilter: r })}
                />
                <h3>{t("tradeTargetFilter")}</h3>
                <RuleEditor
                  extended
                  headers={headers}
                  rule={rule.targetFilter ?? emptyGroup()}
                  onChange={(r) => patch({ targetFilter: r })}
                />
                <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!selected.length) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.044"
                  className="primary"
                  disabled={busy || !selected.length}
                  onClick={() =>
                    run(() => calculatePlan())
                  }
                >
                  {t("tradeCalculate")}
                </HelpButton>
                {plan && (
                  <section className="panel" data-testid="trade-plan">
                    {previousPlan?.revision === plan.revision && <details data-testid="trade-variants">
                      <summary data-help-id="TradeWorkspace.045">{t("tradeVariantComparison")} ({variantRows.length})</summary>
                      <div className="table-wrap"><table><thead><tr>{variantHeaders.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                        <tbody>{variantRows.slice(0, 100).map((r) => <tr key={JSON.stringify([r.sku, r.from, r.to])}><td>{r.sku}</td><td>{r.from}</td><td>{r.to}</td><td>{r.before}</td><td>{r.after}</td></tr>)}</tbody></table></div>
                      <p className="footnote">{t("tradeVariantHint")}</p>
                      <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (variantRows.length > 50000) ? "Сначала получите актуальный предпросмотр без ошибок и выберите результат." : ""} data-help-id="TradeWorkspace.046" disabled={busy || variantRows.length > 50000} onClick={() => run(() => act("excelSave", { headers: variantHeaders, rows: variantRows.map((r) => [r.sku, r.from, r.to, r.before, r.after]) }))}>{t("export")}</HelpButton>
                    </details>}
                    <p>
                      {t("tradeBefore")}: <strong>{plan.before}</strong> ·{" "}
                      {t("tradeAfter")}: <strong>{plan.after}</strong> ·{" "}
                      {t("tradeQuantity")}: <strong>{plan.quantity}</strong> ·{" "}
                      {plan.lines.length}
                    </p>
                    {plan.warnings.map((w) => (
                      <p key={w} className="notice">
                        {w}
                      </p>
                    ))}
                    {!plan.lines.length && <p>{t("tradeNoLines")}</p>}
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            {[
                              "tf_sku",
                              "tradeFrom",
                              "tradeTo",
                              "tradeQuantity",
                              "tradeBefore",
                              "tradeAfter",
                              "tradeReason",
                            ].map((k) => (
                              <th key={k}>{t(k as Key)}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {plan.lines
                            .slice(page * 100, (page + 1) * 100)
                            .map((l, i) => (
                              <tr key={i}>
                                <td>{l.sku}</td>
                                <td>{l.from}</td>
                                <td>{l.to}</td>
                                <td>{l.quantity}</td>
                                <td>
                                  {l.sourceBefore} / {l.targetBefore}
                                </td>
                                <td>
                                  {l.sourceAfter} / {l.targetAfter}
                                </td>
                                <td>
                                  {l.rule}: {l.reason}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="pagination">
                      <HelpButton data-help-disabled-reason={(!page) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="TradeWorkspace.047"
                        disabled={!page}
                        onClick={() => setPage(page - 1)}
                      >
                        {t("previous")}
                      </HelpButton>
                      <span>
                        {page + 1} /{" "}
                        {Math.max(1, Math.ceil(plan.lines.length / 100))}
                      </span>
                      <HelpButton data-help-disabled-reason={((page + 1) * 100 >= plan.lines.length) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="TradeWorkspace.048"
                        disabled={(page + 1) * 100 >= plan.lines.length}
                        onClick={() => setPage(page + 1)}
                      >
                        {t("next")}
                      </HelpButton>
                    </div>
                    <div className="toolbar">
                      <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="TradeWorkspace.049"
                        disabled={busy}
                        onClick={() => run(() => exportFile("plan"))}
                      >
                        {t("tradePlanExport")}
                      </HelpButton>
                      <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!plan.lines.length) ? "Сначала получите актуальный предпросмотр без ошибок и выберите результат." : ""} data-help-id="TradeWorkspace.050"
                        disabled={busy || !plan.lines.length}
                        onClick={() =>
                          run(async () => {
                            if (await confirm(t("tradeConfirmText"))) {
                              updateView(
                                await act<TradeView>("tradeApply", {
                                  session: view.session,
                                  plan: plan.id,
                                  confirm: true,
                                }),
                              );
                              setMessage(t("tradeApplied"));
                            }
                          })
                        }
                      >
                        {t("tradeConfirm")}
                      </HelpButton>
                    </div>
                  </section>
                )}
                <details>
                  <summary data-help-id="TradeWorkspace.051">{t("tradeTemplate")}</summary>
                  <div className="trade-grid">
                    <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!selected.length) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.052" disabled={busy || !selected.length} onClick={() => run(() => calculatePlan(true))}>{t("tradeReviewAndPlan")}</HelpButton>
                    <Field label={t("tradeTemplate")}>
                      <GuidedInput data-help-id="TradeWorkspace.053"
                        value={templateName}
                        onChange={(e) => setTemplateName(e.target.value)}
                      />
                    </Field>
                    <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!templateName.trim()) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : ""} data-help-id="TradeWorkspace.054"
                      disabled={busy || !templateName.trim()}
                      onClick={() =>
                        run(async () => {
                          await act("tradeTemplateSave", {
                            name: templateName,
                            recipe: recipe(),
                          });
                          await loadTemplates();
                        })
                      }
                    >
                      {t("tradeSaveTemplate")}
                    </HelpButton>
                    <Field label={t("tradeLoadTemplate")}>
                      <select data-help-id="TradeWorkspace.055"
                        value={template}
                        onChange={(e) => setTemplate(e.target.value)}
                      >
                        <option value="">—</option>
                        {templates.map((p) => (
                          <option key={p.name}>{p.name}</option>
                        ))}
                      </select>
                    </Field>
                    <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!template) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="TradeWorkspace.056"
                      disabled={busy || !template}
                      onClick={() => {
                        const item = templates.find((p) => p.name === template);
                        if (item) loadRecipe(item.recipe);
                      }}
                    >
                      {t("tradeLoadTemplate")}
                    </HelpButton>
                    <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!template) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="TradeWorkspace.057"
                      disabled={busy || !template}
                      onClick={() =>
                        run(async () => {
                          if (await confirm(t("tradeDeleteTemplate"))) {
                            await act("tradeTemplateDelete", {
                              name: template,
                            });
                            await loadTemplates();
                            setTemplate("");
                          }
                        })
                      }
                    >
                      {t("tradeDeleteTemplate")}
                    </HelpButton>
                    <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="TradeWorkspace.058"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const r = await act<TradeRecipe | null>(
                            "tradeTemplateImport",
                          );
                          if (r) loadRecipe(r);
                        })
                      }
                    >
                      {t("tradeImportTemplate")}
                    </HelpButton>
                    <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="TradeWorkspace.059"
                      disabled={busy}
                      onClick={() =>
                        run(() =>
                          act("tradeTemplateExport", { recipe: recipe() }),
                        )
                      }
                    >
                      {t("tradeExportTemplate")}
                    </HelpButton>
                  </div>
                </details>
              </>
            )}
            {tab === "smart" && (
              <SmartTablePanel view={view} selected={selected} onApplied={updateView} />
            )}
            {tab === "quality" && (
              <>
                <p className="notice">{t("tradeQualityHint")}</p>
                <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!selected.length) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.060"
                  disabled={busy || !selected.length}
                  onClick={() =>
                    run(async () => {
                      setQuality(null);
                      setExcluded([]);
                      setPage(0);
                      setQuality(
                        await act<TradeQuality>("tradeQuality", {
                          session: view.session,
                          tables: selected,
                          mapping,
                          blankNumbers: blank ? "zero" : "reject",
                        }),
                      );
                    })
                  }
                >
                  {t("tradeQualityRun")}
                </HelpButton>
                {quality && (
                  <section data-testid="trade-quality">
                    <p>
                      {t("tradeQualityRows")}: {quality.records} ·{" "}
                      {t("tradeQualityIssues")}: {quality.issueCount}
                    </p>
                    <p>
                      {(
                        ["duplicate", "negative", "invalid", "missing"] as const
                      )
                        .map(
                          (k) =>
                            t(("tq_" + k) as Key) + ": " + quality.counts[k],
                        )
                        .join(" · ")}
                    </p>
                    {quality.truncated && (
                      <p className="notice">{t("tradeQualityTruncated")}</p>
                    )}
                    <div className="toolbar">
                      <button data-help-id="TradeWorkspace.061"
                        onClick={() =>
                          setExcluded([
                            ...new Set([
                              ...excluded,
                              ...quality.issues
                                .slice(page * 100, (page + 1) * 100)
                                .map((i) => i.table + ":" + i.row),
                            ]),
                          ])
                        }
                      >
                        {t("tradeQualitySelect")}
                      </button>
                      <button data-help-id="TradeWorkspace.062" onClick={() => setExcluded([])}>
                        {t("tradeQualityClear")}
                      </button>
                      <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="TradeWorkspace.063" disabled={busy} onClick={() => run(() => exportFile("quality"))}>{t("tradeQualityExport")}</HelpButton>
                    </div>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            {[
                              "select",
                              "tfFile",
                              "tradeQualityRow",
                              "tf_sku",
                              "tf_store",
                              "tradeColumn",
                              "tradeValue",
                              "tradeReason",
                            ].map((k) => (
                              <th key={k}>{t(k as Key)}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {quality.issues
                            .slice(page * 100, (page + 1) * 100)
                            .map((issue, i) => {
                              const id = issue.table + ":" + issue.row;
                              return (
                                <tr key={i}>
                                  <td>
                                    <GuidedInput data-help-id="TradeWorkspace.064"
                                      type="checkbox"
                                      aria-label={
                                        issue.sheet +
                                        " · " +
                                        issue.row +
                                        " · " +
                                        issue.field
                                      }
                                      checked={excluded.includes(id)}
                                      onChange={(e) =>
                                        setExcluded(
                                          e.target.checked
                                            ? [...new Set([...excluded, id])]
                                            : excluded.filter((v) => v !== id),
                                        )
                                      }
                                    />
                                  </td>
                                  <td>
                                    {issue.file} · {issue.sheet}
                                  </td>
                                  <td>{issue.row}</td>
                                  <td>{issue.sku}</td>
                                  <td>{issue.store}</td>
                                  <td>{issue.field}</td>
                                  <td>
                                    {issue.value === null
                                      ? "∅"
                                      : String(issue.value)}
                                  </td>
                                  <td>
                                    {t(("tq_" + issue.kind) as Key)}:{" "}
                                    {issue.detail}
                                  </td>
                                </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    </div>
                    <div className="pagination">
                      <HelpButton data-help-disabled-reason={(!page) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="TradeWorkspace.065"
                        disabled={!page}
                        onClick={() => setPage(page - 1)}
                      >
                        {t("previous")}
                      </HelpButton>
                      <span>
                        {page + 1} /{" "}
                        {Math.max(1, Math.ceil(quality.issues.length / 100))}
                      </span>
                      <HelpButton data-help-disabled-reason={((page + 1) * 100 >= quality.issues.length) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="TradeWorkspace.066"
                        disabled={(page + 1) * 100 >= quality.issues.length}
                        onClick={() => setPage(page + 1)}
                      >
                        {t("next")}
                      </HelpButton>
                    </div>
                    <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!excluded.length) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.067"
                      disabled={busy || !excluded.length}
                      onClick={() =>
                        run(async () => {
                          if (
                            !(await confirm(
                              t("tradeExcludeConfirm") +
                                " (" +
                                excluded.length +
                                ")",
                            ))
                          )
                            return;
                          const rows = excluded.map((id) => {
                            const issue = quality.issues.find(
                              (i) => i.table + ":" + i.row === id,
                            )!;
                            return { table: issue.table, row: issue.row };
                          });
                          updateView(
                            await act<TradeView>("tradeExcludeRows", {
                              session: view.session,
                              rows,
                              confirm: true,
                            }),
                          );
                          setMessage(t("tradeExcluded"));
                        })
                      }
                    >
                      {t("tradeExclude")} ({excluded.length})
                    </HelpButton>
                  </section>
                )}
              </>
            )}
            {tab === "analysis" && (
              <>
                <div className="trade-grid">
                  {numeric("periodDays", "tradePeriod")}
                  {numeric("coverDays", "tradeCover")}
                  <Field label={t("tradeAnalysisScope")}>
                    <select data-help-id="TradeWorkspace.068" value={analysisScope} onChange={(e) => { setAnalysisScope(e.target.value as TradeAnalysis["scope"]); invalidate(); }}>
                      <option value="network">{t("tradeScopeNetwork")}</option>
                      <option value="store">{t("tradeScopeStore")}</option>
                    </select>
                  </Field>
                </div>
                <p className="footnote">{t(analysisScope === "store" ? "tradeScopeStoreHint" : "tradeScopeNetworkHint")}</p>
                <p className="footnote">{t("tradeIncomingHint")}</p>
                <p className="footnote">{t("tradeDatedHint")}</p>
                {mapping.incomingDate?<Field label={t("tradeAsOf")}><GuidedInput data-help-id="TradeWorkspace.069" type="date" value={analysisDate} onChange={event=>{setAnalysisDate(event.target.value);invalidate();}}/></Field>:null}
                <TradeHistory headers={headers} history={history} change={value=>{setHistory(value);invalidate();}} result={demand} disabled={busy||operating||!selected.length} calculate={()=>run(async()=>{
                  const captured=generation.current;setDemand(null);
                  const result=await act<TradeDemandResult>("tradeDemand",{session:view.session,tables:selected,mapping,history,scope:analysisScope,blankNumbers:blank?"zero":"reject"});
                  if(captured===generation.current)setDemand(result);
                })} exportResult={()=>run(()=>exportFile("demand"))}/>
                <details>
                  <summary data-help-id="TradeWorkspace.070">{t("tradeProcurementExample")}</summary>
                  <pre>{"SKU;Store;Stock;Sales;Reserve;Pack;Incoming\n001;A;8;10;7;5;5"}</pre>
                  <p>{t("tradeProcurementExampleHint")}</p>
                </details>
                <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!selected.length) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeWorkspace.071"
                  disabled={busy || !selected.length}
                  onClick={() =>
                    run(async () => {
                      const captured = generation.current;
                      setAnalysis(null);
                      const result = await act<TradeAnalysis>("tradeAnalyze", {
                          session: view.session,
                          tables: selected,
                          mapping,
                          periodDays: rule.periodDays,
                          coverDays: rule.coverDays,
                          scope: analysisScope,
                          blankNumbers: blank ? "zero" : "reject",
                          ...(analysisDate?{asOf:analysisDate}:{}),
                        });
                      if (captured !== generation.current) return;
                      setAnalysis(result);
                      setPage(0);
                    })
                  }
                >
                  {t("tradeAnalyze")}
                </HelpButton>
                {analysis && (
                  <section data-testid="trade-analysis">
                    <p>{analysis.model}</p>
                    {analysis.warnings.map((w) => (
                      <p key={w} className="notice">
                        {w}
                      </p>
                    ))}
                    <BarChart
                      items={analysis.stores.map((s) => ({
                        label: s.store,
                        value: s.sales ?? s.stock,
                      }))}
                      format={(v) => v.toLocaleString()}
                      label={t(mapping.sales ? "tradeSales" : "tradeStock")}
                    />
                    <Field label={t("tradeAnalysisSearch")}>
                      <GuidedInput data-help-id="TradeWorkspace.072"
                        type="search"
                        value={search}
                        onChange={(e) => {
                          setSearch(e.target.value);
                          setPage(0);
                        }}
                      />
                    </Field>
                    <label className="inline-check">
                      <GuidedInput data-help-id="TradeWorkspace.073" type="checkbox" checked={onlyPurchase} onChange={(e) => { setOnlyPurchase(e.target.checked); setPage(0); }} />
                      {t("tradeOnlyPurchase")}
                    </label>
                    <p className="footnote">{t("tradeAnalysisExportHint")}</p>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            {[
                              "tf_sku",
                              "tf_name",
                              "tf_store",
                              "tradeStock",
                              "tradeSales",
                              "ABC",
                              "tradePurchase",
                              "tf_incoming",
                              "tradeProjectedAvailable",
                              "tradeUncovered",
                              "tradeReceived","tradeOverdue","tradeLater",
                              "tradeCalculation",
                            ].map((k) => (
                              <th key={k}>{k === "ABC" ? k : t(k as Key)}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {products
                            .slice(page * 100, (page + 1) * 100)
                            .map((p) => (
                              <tr key={JSON.stringify([p.sku, p.store])}>
                                <td>{p.sku}</td>
                                <td>{p.name}</td>
                                <td>{p.store ?? t("tradeScopeNetwork")}</td>
                                <td>{p.stock}</td>
                                <td>{p.sales ?? "—"}</td>
                                <td>{p.abc ?? "—"}</td>
                                <td>{p.purchase ?? "—"}</td>
                                <td>{p.incoming ?? 0}</td>
                                <td>{p.projectedAvailable ?? "—"}</td>
                                <td>{p.uncovered ?? "—"}</td>
                                <td>{p.incomingReceived??0}</td><td>{p.incomingOverdue??0}</td><td>{p.incomingLater??0}</td>
                                <td>
                                  <details>
                                    <summary data-help-id="TradeWorkspace.074">{t("tradeCalculation")}</summary>
                                    <p>{p.explanation ?? "—"}</p>
                                  </details>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                    {!products.length && <p role="status">{t("tradeNoAnalysisRows")}</p>}
                    <div className="pagination">
                      <HelpButton data-help-disabled-reason={(!page) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="TradeWorkspace.075"
                        disabled={!page}
                        onClick={() => setPage(page - 1)}
                      >
                        {t("previous")}
                      </HelpButton>
                      <span>
                        {page + 1} /{" "}
                        {Math.max(1, Math.ceil(products.length / 100))}
                      </span>
                      <HelpButton data-help-disabled-reason={((page + 1) * 100 >= products.length) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="TradeWorkspace.076"
                        disabled={(page + 1) * 100 >= products.length}
                        onClick={() => setPage(page + 1)}
                      >
                        {t("next")}
                      </HelpButton>
                    </div>
                    <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="TradeWorkspace.077"
                      disabled={busy}
                      onClick={() => run(() => exportFile("analysis"))}
                    >
                      {t("tradeAnalysisExport")}
                    </HelpButton>
                  </section>
                )}
              </>
            )}
          </>
        )}
      </fieldset>
      {recoveryOpen && <Modal title={t("tradeRecoveryList")} closeDisabled={busy || operating || closing} close={()=>setRecoveryOpen(false)}>
        <p>{t("tradeRecoveryHint")}</p>
        {error && <p role="alert" className="error-text">{error}</p>}
        {!recoveryItems.length && <p>{t("tradeRecoveryEmpty")}</p>}
        {recoveryItems.map(item=><div key={item.id} className="panel">
          <p>{t("tradeRecoveryWork")} · {new Date(item.savedAt).toLocaleString()} · {item.id.slice(0,8)}</p>
          <button data-help-id="TradeWorkspace.078" onClick={()=>run(()=>restoreRecovery(item.id))}>{t("tradeRecoveryRestore")}</button>{" "}
          <button data-help-id="TradeWorkspace.079" onClick={()=>run(async()=>{if(await confirm(t("tradeRecoveryDeleteConfirm"))){await window.storeflow.call("tradeRecoveryDelete",{id:item.id});setRecoveryItems(await window.storeflow.call<TradeRecoveryItem[]>("tradeRecoveryList"));if(recoveryRef.current?.id===item.id){recoveryRef.current=null;setRecoverySaved(null);autosaver.forget();setAutosave(false);}}})}>{t("tradeRecoveryDelete")}</button>
        </div>)}
        <button data-help-id="TradeWorkspace.080" onClick={()=>setRecoveryOpen(false)}>{t("tradeRecoveryLater")}</button>
      </Modal>}
      {comparison && <Modal title={t("tradeSessionCompare")} close={() => setComparison(null)}>
        <p>{comparison.document.name} · {new Date(comparison.document.savedAt).toLocaleString()}</p>
        <p>{t(comparison.settingsChanged ? "tradeCompareSettingsChanged" : "tradeCompareSettingsSame")}</p>
        <p className="footnote">{t("tradeCompareRowsHint")}</p>
        <Table headers={[t("tradeCompareFile"), t("sheet"), t("status"), t("tradeCompareSavedRows"), t("tradeCompareCurrentRows"), t("tradeCompareChangedRows")]}
          rows={comparison.tables.map((row) => [
            row.file, row.sheet,
            [t(`tradeCompare_${row.status}`), row.headersChanged && t("tradeCompareHeaders"), row.sourceChanged && t("tradeCompareSource")].filter(Boolean).join(" · "),
            row.savedRows ?? "—", row.currentRows ?? "—", row.changedRows ?? "—",
          ])} />
      </Modal>}
      {leaving && <Modal title={t("tradeSessionLeaveTitle")} close={() => answerLeaving("cancel")}>
        <p>{t(leaving.recovery?"tradeRecoveryQuitFailed":"tradeSessionLeaveMessage")}</p>
        <div className="toolbar">
          <button data-help-id="TradeWorkspace.081" className="primary" onClick={() => answerLeaving("save")}>{t(leaving.recovery?"tradeRecoveryRetry":"tradeSessionSave")}</button>
          <button data-help-id="TradeWorkspace.082" onClick={() => answerLeaving("discard")}>{t(leaving.recovery?"tradeRecoveryExit":"tradeSessionLeaveDiscard")}</button>
          <button data-help-id="TradeWorkspace.083" onClick={() => answerLeaving("cancel")}>{t("cancel")}</button>
        </div>
      </Modal>}
    </Modal>
  );
}
