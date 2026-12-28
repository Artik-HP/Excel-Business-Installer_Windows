import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  needsApproval,
  workflowDef,
  workflowFile,
  tradeRunResultSchema,
  type Approval,
  type AutomationStatus,
  type FolderRow,
  type NotificationRow,
  type RunDetail,
  type RunStatus,
  type RunSummary,
  type StepLog,
  type TriggerKind,
  type WorkflowDef,
  type WorkflowFile,
  type WorkflowRow,
} from "../../shared/workflow.js";
import type { Database } from "../database.js";
import type { Service } from "../service.js";
import { dailyDue, intervalDue, nextDailySlot, wildcardMatch } from "./schedule.js";
import { approvalOf, runStep, type RunVars, type StepEnv } from "./steps.js";
import { wfText, type WfKey, type WfLang } from "./strings.js";
import { STABLE_MS } from "./timing.js";
import {hasTradeStep,readTradeInput,assertTradeFolders,cleanupTradeTemps} from "./trade.js";
import { FolderTrust } from "./trust.js";
import { humanizeDbError } from "../errors.js";
import { localDay } from "../local-day.js";
import { fitText } from "../../shared/text-fit.js";

// Движок автоматизации: расписание, наблюдение за папками, очередь запусков (по одному), повторы,
// подтверждения опасных шагов, журнал и уведомления. Состояние хранится в базе, поэтому очередь и
// история переживают перезапуск; запуск, прерванный закрытием программы, помечается ошибкой.
const APPROVAL_TTL_DAYS = 7;
const MAX_QUEUED = 200;
const MAX_NEW_FILES = 20;
const KEEP_RUNS = 200;
const RUN_TTL_DAYS = 90;
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString();

type WorkflowDbRow = {
  id: string;
  name: string;
  enabled: number;
  def: string;
  created: string;
  updated: string;
  last_fired: string | null;
  baseline: string | null;
};
type RunDbRow = {
  id: string;
  workflow: string;
  name: string;
  trigger_kind: TriggerKind;
  created: string;
  run_after: string | null;
  started: string | null;
  finished: string | null;
  status: RunStatus;
  step: number;
  attempt: number;
  def: string;
  context: string;
  approved: string;
  log: string;
  error: string;
  approval: string | null;
};
type Run = {
  row: RunDbRow;
  def: WorkflowDef | null;
  vars: RunVars;
  approved: string[];
  log: StepLog[];
};

const parseDef = (json: string): WorkflowDef | null => {
  try {
    const r = workflowDef.safeParse(JSON.parse(json));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
};
const parseJson = <T>(json: string | null, fallback: T): T => {
  try {
    return json ? (JSON.parse(json) as T) : fallback;
  } catch {
    return fallback;
  }
};
const messageOf = (e: unknown) => {
  const message = e instanceof Error ? e.message : String(e);
  return humanizeDbError(message) ?? message;
};

export class WorkflowEngine {
  /** Часы движка: в тестах подменяются. */
  clock: () => Date = () => new Date();
  /** Сколько файл должен пролежать без изменений, чтобы считаться полностью скопированным. */
  stableMs = STABLE_MS;
  private active: Promise<void> | null = null;
  private disposed = false;
  private firstSeen = new Map<string, number>();
  private warned = new Map<string, number>();
  private lastPrune = 0;
  private tradeCancelled = new Set<string>();
  isTrade(id:string,run=false){
    const row=this.db.one<{def:string}>(`SELECT def FROM ${run?"workflow_runs":"workflows"} WHERE id=?`,id);
    return row?hasTradeStep(parseDef(row.def)):false;
  }
  signalTradeCancellation(id:string){const row=this.db.one<{status:string}>("SELECT status FROM workflow_runs WHERE id=?",id);if(row&&["queued","running","awaiting"].includes(row.status)&&this.isTrade(id,true))this.tradeCancelled.add(id);}

  private trust: FolderTrust;

  constructor(private svc: Service) {
    this.trust = new FolderTrust(
      path.join(svc.directory, "workflow-folders.json"),
    );
    // Первый запуск с этой защитой: папки, уже записанные в собственной базе, считаются выбранными здесь.
    // Позже (после восстановления из копии) записи о папках без выбора на этом компьютере не доверяются.
    if (!this.trust.exists())
      this.trust.init(
        this.db
          .all<{ path: string }>("SELECT path FROM workflow_folders")
          .map((f) => f.path),
      );
    this.recover();
  }
  private get db(): Database {
    return this.svc.db;
  }
  private lang(): WfLang {
    const v = this.db.one<{ value: string }>(
      "SELECT value FROM settings WHERE key='language'",
    )?.value;
    return v === "uk" || v === "en" ? v : "ru";
  }
  private text(key: WfKey, params: Record<string, string | number> = {}) {
    return wfText(this.lang(), key, params);
  }
  /** Движок отключается, когда сервис переключился на другую базу. */
  dispose() {
    this.disposed = true;
  }
  /**
   * База заменена копией: сценарии, расписания и очередь пришли вместе с данными и не получили
   * согласия пользователя на этом компьютере. Всё выключается и отменяется; пользователь включает
   * нужное сам (папки при этом подтверждаются выбором в системном диалоге).
   */
  afterRestore(previouslyEnabled?: number) {
    for (const r of this.db.all<{ id: string }>(
      "SELECT id FROM workflow_runs WHERE status IN ('queued','awaiting')",
    ))
      this.terminate(r.id, "cancelled", this.text("restore_cancelled"));
    const had = previouslyEnabled ?? this.db.one<{ n: number }>(
      "SELECT COUNT(*) n FROM workflows WHERE enabled=1",
    )!.n;
    this.db.run("UPDATE workflows SET enabled=0,baseline=NULL");
    this.db.run("DELETE FROM workflow_files");
    this.svc.ledger.audit("workflow.restoreDisabled", "workflows", { had });
    if (had > 0)
      this.notify(
        "warn",
        this.text("n_restore_title"),
        this.text("n_restore_body"),
      );
    this.changed();
  }
  /** Ждёт, пока выполнятся все запуски, которым уже пора. Нужен тестам и закрытию программы. */
  async settle(): Promise<void> {
    while (this.active) await this.active;
  }
  private changed() {
    this.svc.host.event({ type: "automation" });
  }

  // ---------- восстановление ----------
  private recover() {
    for (const r of this.db.all<{ id: string }>(
      "SELECT id FROM workflow_runs WHERE status='running'",
    ))
      this.terminate(r.id, "failed", this.text("interrupted"));
    // Сеанс разобранного прайса живёт только в памяти: после перезапуска применять уже нечего.
    for (const r of this.db.all<{ id: string; context: string }>(
      "SELECT id,context FROM workflow_runs WHERE status='awaiting'",
    ))
      if (parseJson<RunVars>(r.context, {}).priceListId)
        this.terminate(r.id, "failed", this.text("lostSession"));
  }

  // ---------- сценарии ----------
  private toRow(row: WorkflowDbRow): WorkflowRow | null {
    const def = parseDef(row.def);
    if (!def) return null;
    const last = this.db.one<{
      id: string;
      status: RunStatus;
      finished: string | null;
    }>(
      "SELECT id,status,finished FROM workflow_runs WHERE workflow=? ORDER BY created DESC,rowid DESC LIMIT 1",
      row.id,
    );
    return {
      id: row.id,
      name: row.name,
      enabled: row.enabled === 1,
      def: { ...def, enabled: row.enabled === 1 },
      created: row.created,
      updated: row.updated,
      lastFired: row.last_fired,
      lastRun: last ?? null,
    };
  }
  private rowOf(id: string): WorkflowDbRow {
    const row = this.db.one<WorkflowDbRow>(
      "SELECT * FROM workflows WHERE id=?",
      id,
    );
    if (!row) throw new Error("Сценарий не найден");
    return row;
  }
  list(): WorkflowRow[] {
    const now = this.clock();
    return this.db
      .all<WorkflowDbRow>("SELECT * FROM workflows ORDER BY storeflow_sortkey(name),name,created")
      .map((r) => this.toRow(r))
      .filter((r): r is WorkflowRow => r !== null)
      .map((row) => ({ ...row, schedule: this.schedule(row, now) }));
  }
  private schedule(row: WorkflowRow, now: Date): NonNullable<WorkflowRow["schedule"]> {
    if (!row.enabled) return { state: "disabled" };
    if (this.svc.demo) return { state: "demo" };
    if (!this.svc.licensed) return { state: "license" };
    if (hasTradeStep(row.def) && !this.svc.tradeWorkflowAuthority.allowed) return { state: "access" };
    if (this.unfinished(row.id)) return { state: row.lastRun?.status === "awaiting" ? "approval" : "active" };
    const trigger = row.def.trigger;
    try {
      this.assertReferences(row.def);
      if (trigger.kind === "folder") this.folderPath(trigger.folder);
    } catch {
      return { state: "references" };
    }
    if (trigger.kind === "folder" || trigger.kind === "manual") return { state: trigger.kind };
    const last = row.lastFired ? new Date(row.lastFired) : null;
    const at = trigger.kind === "interval"
      ? new Date(Math.max(now.getTime(), last ? last.getTime() + trigger.minutes * 60_000 : 0))
      : nextDailySlot(now, last, trigger.time, trigger.weekdays);
    return at && Number.isFinite(at.getTime())
      ? { state: at <= now ? "due" : "scheduled", at: iso(at) }
      : { state: "references" };
  }
  get(id: string): WorkflowRow {
    const row = this.toRow(this.rowOf(id));
    if (!row) throw new Error("Сценарий повреждён: создайте его заново");
    return row;
  }
  /** Ссылки на папки, магазины и поставщиков должны указывать на существующие записи. */
  private assertReferences(def: WorkflowDef) {
    const folderIds = new Set<string>();
    if (def.trigger.kind === "folder" && def.trigger.folder)
      folderIds.add(def.trigger.folder);
    for (const s of def.steps) {
      if ("folder" in s && s.folder) folderIds.add(s.folder);
      if (
        s.kind === "purchaseDrafts" &&
        !this.db.one("SELECT id FROM stores WHERE id=? AND active=1", s.store)
      )
        throw new Error(
          "В шаге «Черновики заказов» выберите действующую точку",
        );
      if (
        s.kind === "priceListAnalyze" &&
        !this.db.one("SELECT id FROM suppliers WHERE id=?", s.supplier)
      )
        throw new Error(
          "В шаге «Прайс-лист» выберите существующего поставщика",
        );
    }
    for (const id of folderIds) {
      const row = this.db.one<{ path: string }>(
        "SELECT path FROM workflow_folders WHERE id=?",
        id,
      );
      if (!row) throw new Error("Выбранная папка не найдена: выберите её заново");
      if (def.enabled && !this.trust.has(row.path))
        throw new Error(this.text("untrusted"));
    }
    if(hasTradeStep(def)&&def.trigger.kind==="folder"&&def.trigger.folder){
      const step=def.steps.find(s=>s.kind==="tradePlan");
      if(step?.kind==="tradePlan"&&step.folder)assertTradeFolders(this.folderPath(def.trigger.folder),this.folderPath(step.folder),this.lang());
    }
  }
  save(id: string | undefined, def: WorkflowDef): WorkflowRow {
    this.assertReferences(def);
    const now = iso(this.clock());
    const json = JSON.stringify(def);
    if (!id) {
      id = randomUUID();
      this.db.run(
        "INSERT INTO workflows(id,name,enabled,def,created,updated,last_fired,baseline) VALUES(?,?,?,?,?,?,?,NULL)",
        id,
        def.name,
        def.enabled ? 1 : 0,
        json,
        now,
        now,
        def.enabled ? now : null,
      );
    } else {
      const old = this.rowOf(id);
      const before = parseDef(old.def);
      // Новое расписание или другая папка начинают отсчёт заново.
      const restart =
        def.enabled &&
        (old.enabled !== 1 ||
          JSON.stringify(before?.trigger) !== JSON.stringify(def.trigger));
      this.db.run(
        "UPDATE workflows SET name=?,enabled=?,def=?,updated=?,last_fired=?,baseline=? WHERE id=?",
        def.name,
        def.enabled ? 1 : 0,
        json,
        now,
        restart ? now : old.last_fired,
        restart ? null : old.baseline,
        id,
      );
    }
    this.svc.ledger.audit("workflow.save", id, { name: def.name });
    this.takeBaseline(id);
    this.changed();
    return this.get(id);
  }
  toggle(id: string, enabled: boolean): WorkflowRow {
    const row = this.rowOf(id);
    const def = parseDef(row.def);
    if (!def) throw new Error("Сценарий повреждён: создайте его заново");
    // Включение проверяет сценарий целиком: папки выбраны, шаги согласованы.
    const next = workflowDef.parse({ ...def, enabled });
    return this.save(id, next);
  }
  delete(id: string) {
    this.rowOf(id);
    for (const r of this.db.all<{ id: string }>(
      "SELECT id FROM workflow_runs WHERE workflow=? AND status IN ('queued','awaiting')",
      id,
    ))
      this.terminate(r.id, "cancelled", this.text("cancelled"));
    this.db.run("DELETE FROM workflow_files WHERE workflow=?", id);
    this.db.run("DELETE FROM workflows WHERE id=?", id);
    this.svc.ledger.audit("workflow.delete", id, {});
    this.changed();
  }

  // ---------- папки ----------
  folders(): FolderRow[] {
    return this.db.all<FolderRow>(
      "SELECT id,path,label FROM workflow_folders ORDER BY storeflow_sortkey(label),label,path",
    );
  }
  /** Регистрирует папку, выбранную в системном диалоге. */
  registerFolder(dir: string): FolderRow {
    const real = fs.realpathSync(dir);
    if (!fs.statSync(real).isDirectory()) throw new Error("Выберите папку");
    // Папка выбрана пользователем на этом компьютере: только так ей начинают доверять.
    this.trust.add(real);
    const existing = this.db.one<FolderRow>(
      "SELECT id,path,label FROM workflow_folders WHERE path=?",
      real,
    );
    if (existing) return existing;
    const row = {
      id: randomUUID(),
      path: real,
      label: path.basename(real) || real,
    };
    this.db.run(
      "INSERT INTO workflow_folders(id,path,label,created) VALUES(?,?,?,?)",
      row.id,
      row.path,
      row.label,
      iso(this.clock()),
    );
    return row;
  }
  private folderPath(id: string | null): string {
    if (!id) throw new Error("Папка не выбрана");
    const row = this.db.one<{ path: string }>(
      "SELECT path FROM workflow_folders WHERE id=?",
      id,
    );
    if (!row) throw new Error("Выбранная папка не найдена");
    if (!this.trust.has(row.path)) throw new Error(this.text("untrusted"));
    if (!fs.existsSync(row.path) || !fs.statSync(row.path).isDirectory())
      throw new Error("Папка недоступна: " + row.path);
    return row.path;
  }

  // ---------- перенос сценариев ----------
  exportFile(id: string): WorkflowFile {
    const wf = this.get(id);
    const labels: Record<string, string> = {};
    const label = (folder: string | null) =>
      folder
        ? (this.db.one<{ label: string }>(
            "SELECT label FROM workflow_folders WHERE id=?",
            folder,
          )?.label ?? "")
        : "";
    const def: WorkflowDef = {
      ...wf.def,
      enabled: false,
      trigger:
        wf.def.trigger.kind === "folder"
          ? { ...wf.def.trigger, folder: null }
          : wf.def.trigger,
      steps: wf.def.steps.map((s) => {
        if ("folder" in s) {
          labels[s.id] = label(s.folder);
          return { ...s, folder: null };
        }
        return s;
      }),
    };
    if (wf.def.trigger.kind === "folder")
      labels.trigger = label(wf.def.trigger.folder);
    return {
      format: "storeflow-workflow",
      version: 1,
      workflow: def,
      folderLabels: labels,
    };
  }
  /** Импортированный сценарий выключен, а папки нужно выбрать заново (пути между компьютерами не переносятся). */
  importFile(content: unknown): WorkflowRow {
    const file = workflowFile.parse(content);
    const stripped: WorkflowDef = {
      ...file.workflow,
      enabled: false,
      name: file.workflow.name,
      trigger:
        file.workflow.trigger.kind === "folder"
          ? { ...file.workflow.trigger, folder: null }
          : file.workflow.trigger,
      steps: file.workflow.steps.map((s) =>
        "folder" in s
          ? { ...s, folder: null, id: randomUUID() }
          : { ...s, id: randomUUID() },
      ),
    };
    // Ссылки на магазины и поставщиков чужой базы не переносятся.
    for (const s of stripped.steps) {
      if (
        s.kind === "purchaseDrafts" &&
        !this.db.one("SELECT id FROM stores WHERE id=?", s.store)
      )
        throw new Error(
          "В файле указана точка, которой нет в этой базе: создайте сценарий вручную",
        );
      if (
        s.kind === "priceListAnalyze" &&
        !this.db.one("SELECT id FROM suppliers WHERE id=?", s.supplier)
      )
        throw new Error(
          "В файле указан поставщик, которого нет в этой базе: создайте сценарий вручную",
        );
    }
    return this.save(undefined, stripped);
  }

  // ---------- запуски ----------
  private enqueue(
    wf: { id: string; name: string; def: WorkflowDef },
    kind: TriggerKind,
    vars: RunVars,
  ): string {
    this.svc.assertLicensed("workflowEnqueue");
    const queued = this.db.one<{ n: number }>(
      "SELECT COUNT(*) n FROM workflow_runs WHERE status='queued'",
    )!.n;
    if (queued >= MAX_QUEUED) throw new Error("Очередь запусков переполнена");
    if(hasTradeStep(wf.def)){
      if(!this.svc.tradeWorkflowAuthority.allowed)throw new Error(this.text("trade_access"));
      if(wf.def.trigger.kind!=="folder"||typeof vars.file!=="string")throw new Error(this.text("trade_input"));
      try{vars={...vars,tradeInputHash:readTradeInput(vars.file,this.folderPath(wf.def.trigger.folder),this.lang()).hash};}
      catch(e){vars={...vars,tradeInputError:messageOf(e)};}
    }
    const id = randomUUID();
    this.db.run(
      "INSERT INTO workflow_runs(id,workflow,name,trigger_kind,created,status,step,attempt,def,context,approved,log,error) VALUES(?,?,?,?,?,'queued',0,0,?,?,'[]','[]','')",
      id,
      wf.id,
      wf.name,
      kind,
      iso(this.clock()),
      JSON.stringify(wf.def),
      JSON.stringify(vars),
    );
    this.changed();
    return id;
  }
  private unfinished(workflow: string): boolean {
    return !!this.db.one(
      "SELECT id FROM workflow_runs WHERE workflow=? AND status IN ('queued','running','awaiting') LIMIT 1",
      workflow,
    );
  }
  /** Запуск вручную. Для сценария с запуском по файлу шаги, которым нужен файл, завершатся ошибкой. */
  run(id: string): RunSummary {
    const wf = this.get(id);
    if(hasTradeStep(wf.def))throw new Error(this.text("trade_input"));
    if (this.unfinished(id))
      throw new Error("Сценарий уже выполняется или ждёт подтверждения");
    const runId = this.enqueue(wf, "manual", {});
    this.pump();
    return this.summary(this.rowOfRun(runId));
  }
  runFile(id:string,file:string):RunSummary{
    const wf=this.get(id);if(!hasTradeStep(wf.def))throw new Error(this.text("trade_input"));
    if(this.unfinished(id))throw new Error("Сценарий уже выполняется или ждёт подтверждения");
    this.assertReferences(wf.def);
    if(wf.def.trigger.kind!=="folder")throw new Error(this.text("trade_input"));
    readTradeInput(file,this.folderPath(wf.def.trigger.folder),this.lang());
    const runId=this.enqueue(wf,"manual",{file,fileName:path.basename(file)});this.pump();return this.summary(this.rowOfRun(runId));
  }
  retryTrade(id:string):RunSummary{
    const run=this.load(id);
    if(!hasTradeStep(run.def)||run.row.status!=="failed")throw new Error(this.text("trade_retry"));
    if(!this.svc.tradeWorkflowAuthority.allowed)throw new Error(this.text("trade_access"));
    this.tradeCancelled.delete(id);
    this.db.run("UPDATE workflow_runs SET status='queued',finished=NULL,error='',attempt=0,run_after=NULL WHERE id=?",id);
    this.changed();this.pump();return this.summary(this.rowOfRun(id));
  }
  private rowOfRun(id: string): RunDbRow {
    const row = this.db.one<RunDbRow>(
      "SELECT * FROM workflow_runs WHERE id=?",
      id,
    );
    if (!row) throw new Error("Запуск не найден");
    return row;
  }
  private summary(row: RunDbRow): RunSummary {
    const def = parseDef(row.def);
    const vars = parseJson<RunVars>(row.context, {});
    return {
      id: row.id,
      workflow: row.workflow,
      name: row.name,
      trigger: row.trigger_kind,
      created: row.created,
      started: row.started,
      finished: row.finished,
      status: row.status,
      step: row.step,
      steps: def?.steps.length ?? 0,
      ...(hasTradeStep(def)?{trade:true}:{}),
      error: row.error,
      file: String(vars.fileName ?? ""),
      approval: parseJson<Approval | null>(row.approval, null),
    };
  }
  runs(filter: { status?: RunStatus | "active"; limit: number }): RunSummary[] {
    const where =
      filter.status === "active"
        ? "status IN ('queued','running','awaiting')"
        : filter.status
          ? "status=?"
          : "1=1";
    const params =
      filter.status && filter.status !== "active" ? [filter.status] : [];
    return this.db
      .all<RunDbRow>(
        `SELECT * FROM workflow_runs WHERE ${where} ORDER BY created DESC,rowid DESC LIMIT ?`,
        ...params,
        filter.limit,
      )
      .map((r) => this.summary(r));
  }
  detail(id: string): RunDetail {
    const row = this.rowOfRun(id);
    const def = parseDef(row.def);
    if (!def) throw new Error("Запись запуска повреждена");
    let tradeResult:RunDetail["tradeResult"];
    try{
      const parsed=JSON.parse(String(parseJson<RunVars>(row.context,{}).tradeResult??"null"));
      const result=tradeRunResultSchema.safeParse(parsed);if(hasTradeStep(def)&&result.success)tradeResult=result.data;
    }catch{/* A damaged optional result never invents a valid report. */}
    return {
      ...this.summary(row),
      log: parseJson<StepLog[]>(row.log, []),
      def,
      ...(tradeResult?{tradeResult}:{}),
    };
  }

  // ---------- управление запуском ----------
  private writeLog(id: string, log: StepLog[]) {
    this.db.run(
      "UPDATE workflow_runs SET log=? WHERE id=?",
      JSON.stringify(log),
      id,
    );
  }
  private entry(
    run: Run,
    status: StepLog["status"],
    message: string,
    step = run.row.step,
  ): StepLog {
    const kind = run.def?.steps[step]?.kind ?? "notify";
    const e: StepLog = {
      step,
      kind,
      status,
      at: iso(this.clock()),
      attempt: run.row.attempt,
      message,
    };
    run.log.push(e);
    this.writeLog(run.row.id, run.log);
    return e;
  }
  private load(id: string): Run {
    const row = this.rowOfRun(id);
    return {
      row,
      def: parseDef(row.def),
      vars: parseJson<RunVars>(row.context, {}),
      approved: parseJson<string[]>(row.approved, []),
      log: parseJson<StepLog[]>(row.log, []),
    };
  }
  /** Закрывает запуск (ошибка, отмена…) и освобождает сеанс разобранного прайса. */
  private terminate(id: string, status: RunStatus, message: string) {
    this.tradeCancelled.delete(id);
    const run = this.load(id);
    this.closeSession(run.vars);
    this.entry(run, status === "cancelled" ? "cancelled" : "failed", message);
    this.db.run(
      "UPDATE workflow_runs SET status=?,finished=?,error=?,approval=NULL,run_after=NULL WHERE id=?",
      status,
      iso(this.clock()),
      status === "failed" ? message : "",
      id,
    );
    this.changed();
  }
  private closeSession(vars: RunVars) {
    const id = vars.priceListId;
    if (typeof id !== "string") return;
    try {
      this.svc.pricelists.close(id);
    } catch {
      /* сеанс уже закрыт */
    }
  }
  approve(id: string): RunSummary {
    const run = this.load(id);
    if (run.row.status !== "awaiting")
      throw new Error("Этот запуск не ждёт подтверждения");
    const step = run.def?.steps[run.row.step];
    if (!step) throw new Error("Запись запуска повреждена");
    this.entry(run, "approved", this.text("approved"));
    this.db.run(
      "UPDATE workflow_runs SET status='queued',approved=?,approval=NULL,run_after=NULL WHERE id=?",
      JSON.stringify([...run.approved, step.id]),
      id,
    );
    this.svc.ledger.audit("workflow.approve", id, { step: step.kind });
    this.changed();
    this.pump();
    return this.summary(this.rowOfRun(id));
  }
  reject(id: string): RunSummary {
    const run = this.load(id);
    if (run.row.status !== "awaiting")
      throw new Error("Этот запуск не ждёт подтверждения");
    this.closeSession(run.vars);
    this.entry(run, "rejected", this.text("rejected"));
    this.db.run(
      "UPDATE workflow_runs SET status='cancelled',finished=?,approval=NULL WHERE id=?",
      iso(this.clock()),
      id,
    );
    this.svc.ledger.audit("workflow.reject", id, {});
    this.changed();
    return this.summary(this.rowOfRun(id));
  }
  cancel(id: string): RunSummary {
    const row = this.rowOfRun(id);
    if(this.isTrade(id,true)){
      if(row.status==="cancelled")return this.summary(row);
      if(row.status==="running"){this.tradeCancelled.add(id);return this.summary(row);}
    }
    if (row.status === "running")
      throw new Error("Сценарий выполняется: дождитесь окончания");
    if (row.status !== "queued" && row.status !== "awaiting")
      throw new Error("Запуск уже завершён");
    this.terminate(id, "cancelled", this.text("cancelled"));
    return this.summary(this.rowOfRun(id));
  }

  // ---------- уведомления ----------
  notify(
    level: "info" | "warn" | "error",
    title: string,
    body: string,
    run: string | null = null,
  ) {
    this.db.run(
      "INSERT INTO notifications(id,created,level,title,body,run,is_read) VALUES(?,?,?,?,?,?,0)",
      randomUUID(),
      iso(this.clock()),
      level,
      fitText(title, 200),
      fitText(body, 1000),
      run,
    );
    const sensitive=Boolean(run&&this.isTrade(run,true));
    if(!sensitive)this.svc.host.event({ type: "notify", level, title, body });
    // Копия во внешние сервисы (если пользователь включил «дублировать»); ответа не ждём.
    if(!sensitive)this.svc.host.mirror?.({ level, title, body });
    this.changed();
  }
  notifications(filter: {
    unreadOnly: boolean;
    limit: number;
  }): NotificationRow[] {
    return this.db
      .all<{
        id: string;
        created: string;
        level: NotificationRow["level"];
        title: string;
        body: string;
        run: string | null;
        is_read: number;
      }>(
        `SELECT * FROM notifications ${filter.unreadOnly ? "WHERE is_read=0" : ""} ORDER BY created DESC,rowid DESC LIMIT ?`,
        filter.limit,
      )
      .map((r) => ({
        id: r.id,
        created: r.created,
        level: r.level,
        title: r.title,
        body: r.body,
        run: r.run,
        read: r.is_read === 1,
      }));
  }
  markRead(ids?: string[]) {
    if (ids?.length)
      for (const id of ids)
        this.db.run("UPDATE notifications SET is_read=1 WHERE id=?", id);
    else this.db.run("UPDATE notifications SET is_read=1 WHERE is_read=0");
    this.changed();
  }
  markNonTradeRead(ids?:string[]){
    const chosen=ids?new Set(ids):null;
    for(const row of this.db.all<{id:string;run:string|null}>("SELECT id,run FROM notifications WHERE is_read=0"))
      if((!chosen||chosen.has(row.id))&&(!row.run||!this.isTrade(row.run,true)))this.db.run("UPDATE notifications SET is_read=1 WHERE id=?",row.id);
    this.changed();
  }
  status(): AutomationStatus {
    return {
      pending: this.db.one<{ n: number }>(
        "SELECT COUNT(*) n FROM workflow_runs WHERE status='awaiting'",
      )!.n,
      unread: this.db.one<{ n: number }>(
        "SELECT COUNT(*) n FROM notifications WHERE is_read=0",
      )!.n,
      active: this.active !== null,
      demo: this.svc.demo,
    };
  }

  // ---------- такт: расписание, папки, очередь ----------
  /**
   * Один такт. Вызывается по таймеру; в демонстрационной базе автоматизация не работает. Таймер worker идёт мимо
   * общей очереди действий, поэтому такт может прийтись на паузу импорта из Excel, который держит открытую
   * транзакцию: тогда он пропускается целиком (следующий — через 15 секунд), иначе его записи откатились бы
   * вместе с отменённым импортом, а уже отправленные копии уведомлений ушли бы повторно.
   */
  tick(now: Date = this.clock()): void {
    if (!this.svc.licensed) return;
    if (this.disposed || this.svc.demo || this.db.pending) return;
    this.expire(now);
    this.releaseRetries(now);
    this.fireSchedules(now);
    this.pollFolders(now);
    this.prune(now);
    this.pump(now);
  }
  private expire(now: Date) {
    const limit = iso(new Date(now.getTime() - APPROVAL_TTL_DAYS * DAY));
    for (const r of this.db.all<{ id: string }>(
      "SELECT id FROM workflow_runs WHERE status='awaiting' AND created<?",
      limit,
    ))
      this.terminate(
        r.id,
        "cancelled",
        this.text("expired", { days: APPROVAL_TTL_DAYS }),
      );
  }
  /** Повтор шага ждёт не больше часа. Более поздняя отметка — след спешивших часов: она остановила бы весь сценарий. */
  private releaseRetries(now: Date) {
    this.db.run(
      "UPDATE workflow_runs SET run_after=NULL WHERE status='queued' AND run_after>?",
      iso(new Date(now.getTime() + 3_660_000)),
    );
  }
  private fireSchedules(now: Date) {
    for (const row of this.db.all<WorkflowDbRow>(
      "SELECT * FROM workflows WHERE enabled=1",
    )) {
      const wf = this.toRow(row);
      if (!wf) continue;
      const t = wf.def.trigger;
      if (t.kind !== "interval" && t.kind !== "daily") continue;
      // Пока предыдущий запуск не закончился или ждёт подтверждения, новый не ставится.
      if (this.unfinished(row.id)) continue;
      const last = row.last_fired ? new Date(row.last_fired) : null;
      // Часы Windows ушли вперёд и потом исправлены: отметка из «будущего» остановила бы сценарий до той даты.
      // Ежедневный сценарий с отметкой сегодняшнего дня уже выполнен сегодня и завтра продолжит сам.
      if (
        last &&
        last.getTime() > now.getTime() + 60_000 &&
        (t.kind === "interval" || localDay(last) > localDay(now))
      ) {
        this.db.run(
          "UPDATE workflows SET last_fired=? WHERE id=?",
          iso(now),
          row.id,
        );
        continue;
      }
      const due =
        t.kind === "interval"
          ? intervalDue(now, last, t.minutes)
          : dailyDue(now, last, t.time, t.weekdays);
      if (!due) continue;
      this.db.run(
        "UPDATE workflows SET last_fired=? WHERE id=?",
        iso(now),
        row.id,
      );
      try {
        this.enqueue(wf, t.kind, {});
      } catch {
        /* очередь переполнена: следующая попытка в свой срок */
      }
    }
  }
  /** Новые файлы в папке: сначала первое наблюдение, запуск — когда файл не менялся `stableMs`. */
  private pollFolders(now: Date) {
    for (const row of this.db.all<WorkflowDbRow>(
      "SELECT * FROM workflows WHERE enabled=1",
    )) {
      const wf = this.toRow(row);
      if (!wf || wf.def.trigger.kind !== "folder") continue;
      if(hasTradeStep(wf.def)&&!this.svc.tradeWorkflowAuthority.allowed)continue;
      const trigger = wf.def.trigger;
      let dir: string;
      try {
        dir = this.folderPath(trigger.folder);
        if(hasTradeStep(wf.def)){
          const step=wf.def.steps.find(s=>s.kind==="tradePlan");if(step?.kind==="tradePlan"&&step.folder)cleanupTradeTemps(this.folderPath(step.folder),this.svc,this.lang());
        }
      } catch {
        this.warnOnce(wf, "folder", now);
        continue;
      }
      let files: { name: string; key: string }[];
      try {
        files = this.listFiles(dir, trigger.pattern);
        if(hasTradeStep(wf.def))files=files.filter(f=>f.name.toLowerCase().endsWith(".xlsx")&&!f.name.startsWith("~$")&&!f.name.startsWith("."));
      } catch {
        this.warnOnce(wf, "folder", now);
        continue;
      }
      // Обычно снимок берётся при сохранении сценария; здесь он нужен, если папка была недоступна.
      if (!row.baseline) {
        for (const f of files) this.markSeen(row.id, f.key, now);
        this.db.run(
          "UPDATE workflows SET baseline=? WHERE id=?",
          iso(now),
          row.id,
        );
        continue;
      }
      let started = 0;
      for (const f of files) {
        if (this.seen(row.id, f.key)) continue;
        const id = `${row.id}|${f.key}`;
        const first = this.firstSeen.get(id) ?? now.getTime();
        this.firstSeen.set(id, first);
        if (now.getTime() - first < this.stableMs) continue;
        if (started >= MAX_NEW_FILES) {
          this.notify(
            "warn",
            this.text("n_files_title"),
            this.text("n_files_body", { name: wf.name, count: MAX_NEW_FILES }),
          );
          break;
        }
        // Отметка «уже обработан» ставится вместе с постановкой в очередь: при переполненной очереди файл
        // остаётся новым и запустится на одном из следующих тактов, а не пропадает молча.
        try {
          this.db.transaction(() => {
            this.enqueue(wf, "folder", {
              file: path.join(dir, f.name),
              fileName: f.name,
            });
            this.markSeen(row.id, f.key, now);
          });
        } catch {
          break; // очередь переполнена: остальные новые файлы этой папки — тоже на следующих тактах
        }
        this.firstSeen.delete(id);
        started++;
      }
      // Забываем наблюдения за исчезнувшими или изменившимися файлами.
      const live = new Set(files.map((f) => `${row.id}|${f.key}`));
      for (const key of this.firstSeen.keys())
        if (key.startsWith(row.id + "|") && !live.has(key))
          this.firstSeen.delete(key);
    }
  }
  /** Обычные файлы папки, подходящие под маску; ключ меняется при изменении размера или даты. */
  private listFiles(dir: string, pattern: string) {
    const files: { name: string; key: string }[] = [];
    for (const name of fs.readdirSync(dir)) {
      if (!wildcardMatch(name, pattern)) continue;
      try {
        const st = fs.lstatSync(path.join(dir, name));
        if (!st.isFile() || st.isSymbolicLink()) continue;
        files.push({
          name,
          key: `${name}|${st.size}|${Math.floor(st.mtimeMs)}`,
        });
      } catch {
        /* файл исчез между чтением списка и проверкой */
      }
    }
    return files;
  }
  /**
   * Запоминает файлы, лежащие в папке сценария в момент включения: их запускать не нужно.
   * Снимок берётся сразу при сохранении, а не на ближайшем такте, иначе файл, положенный
   * в первые секунды после включения, был бы молча принят за старый.
   */
  private takeBaseline(id: string) {
    const row = this.rowOf(id);
    const def = parseDef(row.def);
    if (row.enabled !== 1 || row.baseline || def?.trigger.kind !== "folder")
      return;
    let files: { name: string; key: string }[];
    try {
      files = this.listFiles(
        this.folderPath(def.trigger.folder),
        def.trigger.pattern,
      );
    } catch {
      return; // папка недоступна: снимок возьмёт первый успешный опрос
    }
    const now = this.clock();
    for (const f of files) this.markSeen(row.id, f.key, now);
    this.db.run(
      "UPDATE workflows SET baseline=? WHERE id=?",
      iso(now),
      row.id,
    );
  }
  private seen(workflow: string, key: string) {
    return !!this.db.one(
      "SELECT 1 FROM workflow_files WHERE workflow=? AND key=?",
      workflow,
      key,
    );
  }
  private markSeen(workflow: string, key: string, now: Date) {
    this.db.run(
      "INSERT OR IGNORE INTO workflow_files(workflow,key,seen) VALUES(?,?,?)",
      workflow,
      key,
      iso(now),
    );
  }
  /** Предупреждение о недоступной папке не чаще раза в 6 часов на сценарий. */
  private warnOnce(wf: WorkflowRow, kind: string, now: Date) {
    const key = `${wf.id}|${kind}`;
    const last = this.warned.get(key) ?? 0;
    if (now.getTime() - last < 6 * 3_600_000) return;
    this.warned.set(key, now.getTime());
    this.notify(
      "warn",
      this.text("n_folder_title"),
      this.text("n_folder_body", { name: wf.name }),
    );
  }
  private prune(now: Date) {
    if (now.getTime() - this.lastPrune < 3_600_000) return;
    this.lastPrune = now.getTime();
    const runLimit = iso(new Date(now.getTime() - RUN_TTL_DAYS * DAY));
    this.db.run(
      "DELETE FROM workflow_runs WHERE status IN ('done','failed','cancelled','skipped') AND finished<? AND id NOT IN (SELECT id FROM workflow_runs ORDER BY created DESC LIMIT ?)",
      runLimit,
      KEEP_RUNS,
    );
    this.pruneFileMarks(iso(new Date(now.getTime() - 120 * DAY)));
    this.db.run(
      "DELETE FROM notifications WHERE is_read=1 AND created<?",
      runLimit,
    );
  }

  /**
   * Старая отметка «файл обработан» удаляется, только когда самого файла в папке уже нет. Иначе сценарий принял бы
   * давно лежащий файл за новый и выполнился бы для него ещё раз. Недоступная папка ничего не доказывает.
   */
  private pruneFileMarks(before: string) {
    for (const { workflow } of this.db.all<{ workflow: string }>(
      "SELECT DISTINCT workflow FROM workflow_files WHERE seen<?",
      before,
    )) {
      let present = new Set<string>();
      const row = this.db.one<WorkflowDbRow>(
        "SELECT * FROM workflows WHERE id=?",
        workflow,
      );
      const trigger = row && parseDef(row.def)?.trigger;
      if (trigger?.kind === "folder")
        try {
          present = new Set(
            this.listFiles(
              this.folderPath(trigger.folder),
              trigger.pattern,
            ).map((f) => f.key),
          );
        } catch {
          continue;
        }
      for (const { key } of this.db.all<{ key: string }>(
        "SELECT key FROM workflow_files WHERE workflow=? AND seen<?",
        workflow,
        before,
      ))
        if (!present.has(key))
          this.db.run(
            "DELETE FROM workflow_files WHERE workflow=? AND key=?",
            workflow,
            key,
          );
    }
  }

  // ---------- выполнение ----------
  /** Берёт следующий запуск, которому пора; одновременно идёт только один. */
  pump(now: Date = this.clock()) {
    if (!this.svc.licensed) return;
    // при открытой транзакции импорта очередь продолжит ближайший такт (см. tick)
    if (this.active || this.disposed || this.svc.demo || this.db.pending) return;
    const next = this.db.all<{ id: string;def:string }>(
      "SELECT id,def FROM workflow_runs WHERE status='queued' AND (run_after IS NULL OR run_after<=?) ORDER BY created,rowid LIMIT 200",
      iso(now),
    ).find(r=>!hasTradeStep(parseDef(r.def))||this.svc.tradeWorkflowAuthority.allowed);
    if (!next) return;
    this.active = this.execute(next.id)
      .catch(async (e) => {
        while (this.db.pending) await this.db.idle();
        // Сбой самого движка (а не шага): запуск закрывается с ошибкой, очередь не стоит.
        try {
          this.terminate(next.id, "failed", messageOf(e));
        } catch {
          /* запись уже недоступна */
        }
      })
      .then(() => {
        this.active = null;
        this.pump();
      });
  }

  private env(run: Run): StepEnv {
    const now = this.clock();
    const epoch=this.svc.tradeWorkflowAuthority.epoch;
    return {
      svc: this.svc,
      lang: this.lang(),
      // Замена базы (демо, восстановление) выключает движок; шаг, уже стоящий в очереди worker, не выполняется.
      exec: (fn) =>
        this.svc.host.exec(() => {
          if (this.disposed) throw new Error(this.text("stopped"));
          this.svc.assertLicensed("workflowStep");
          return fn();
        }),
      now,
      workflow: run.row.name,
      runId:run.row.id,created:run.row.created,
      inputFolder:run.def?.trigger.kind==="folder"?run.def.trigger.folder:null,
      assertTradeAccess:()=>{
        if(this.tradeCancelled.has(run.row.id))throw new Error(this.text("trade_cancelled"));
        if(this.disposed||!this.svc.tradeWorkflowAuthority.allowed||epoch!==this.svc.tradeWorkflowAuthority.epoch)throw new Error(this.text("trade_access"));
      },
      vars: run.vars,
      file: typeof run.vars.file === "string" ? run.vars.file : null,
      folderPath: (id) => this.folderPath(id),
      notify: (level, title, body) =>
        this.notify(level, title, body, run.row.id),
    };
  }
  private async execute(id: string): Promise<void> {
    const run = this.load(id);
    const def = run.def;
    const trade=hasTradeStep(def),epoch=this.svc.tradeWorkflowAuthority.epoch;
    if (!def) {
      this.terminate(id, "failed", "Запись запуска повреждена");
      return;
    }
    this.db.run(
      "UPDATE workflow_runs SET status='running',started=COALESCE(started,?),run_after=NULL WHERE id=?",
      iso(this.clock()),
      id,
    );
    run.row.status = "running";
    this.changed();
    for (let i = run.row.step; i < def.steps.length; i++) {
      if (this.disposed) return;
      if (!this.svc.licensed) {
        this.db.run("UPDATE workflow_runs SET status='queued',step=? WHERE id=?", i, id);
        this.changed(); return;
      }
      if(trade&&(!this.svc.tradeWorkflowAuthority.allowed||epoch!==this.svc.tradeWorkflowAuthority.epoch)){
        this.db.run("UPDATE workflow_runs SET status='queued',step=? WHERE id=?",i,id);this.changed();return;
      }
      const step = def.steps[i];
      run.row.step = i;
      if (needsApproval(step) && !run.approved.includes(step.id)) {
        this.hold(run, i);
        return;
      }
      let result;
      let failure: { error: unknown } | null = null;
      try {
        result = await runStep(step, this.env(run));
      } catch (e) {
        failure = { error: e };
      }
      // Пока шаг ждал, мог начаться импорт с открытой транзакцией: журнал запуска пишется только после неё.
      // Проверка стоит прямо перед записями (без промежуточного await), чтобы между ней и записью ничего не началось.
      while (this.db.pending) await this.db.idle();
      if (failure) {
        if (this.disposed) return;
        if(trade&&this.tradeCancelled.has(id)){this.tradeCancelled.delete(id);this.terminate(id,"cancelled",this.text("trade_cancelled"));return;}
        if(trade&&(!this.svc.tradeWorkflowAuthority.allowed||epoch!==this.svc.tradeWorkflowAuthority.epoch)){
          this.db.run("UPDATE workflow_runs SET status='queued',step=? WHERE id=?",i,id);this.changed();return;
        }
        const error = messageOf(failure.error);
        if (run.row.attempt < step.retries) {
          const attempt = run.row.attempt + 1;
          const delay = step.retryDelaySec;
          this.entry(
            run,
            "retry",
            this.text("retry", {
              error,
              attempt,
              retries: step.retries,
              seconds: delay,
            }),
            i,
          );
          run.row.attempt = attempt;
          this.db.run(
            "UPDATE workflow_runs SET status='queued',attempt=?,step=?,run_after=? WHERE id=?",
            attempt,
            i,
            iso(new Date(this.clock().getTime() + delay * 1000)),
            id,
          );
          this.changed();
          return;
        }
        this.entry(run, "failed", error, i);
        this.closeSession(run.vars);
        this.db.run(
          "UPDATE workflow_runs SET status='failed',finished=?,error=?,step=? WHERE id=?",
          iso(this.clock()),
          error,
          i,
          id,
        );
        this.notify(
          "error",
          this.text("n_failed_title", { name: run.row.name }),
          error,
          id,
        );
        return;
      }
      if (this.disposed || !result) return;
      Object.assign(run.vars, result.vars ?? {});
      this.entry(run, result.stop ? "skipped" : "ok", result.message, i);
      run.row.attempt = 0;
      this.db.run(
        "UPDATE workflow_runs SET step=?,attempt=0,context=? WHERE id=?",
        i + 1,
        JSON.stringify(run.vars),
        id,
      );
      if (result.stop) {
        this.closeSession(run.vars);
        this.db.run(
          "UPDATE workflow_runs SET status='skipped',finished=? WHERE id=?",
          iso(this.clock()),
          id,
        );
        this.changed();
        return;
      }
    }
    this.db.run(
      "UPDATE workflow_runs SET status='done',finished=?,step=? WHERE id=?",
      iso(this.clock()),
      def.steps.length,
      id,
    );
    this.changed();
  }

  /** Шаг, меняющий данные, ждёт подтверждения: запуск освобождает очередь и остаётся в списке. */
  private hold(run: Run, index: number) {
    const step = run.def!.steps[index];
    const info = approvalOf(step, run.vars, this.lang());
    const approval: Approval = {
      step: index,
      title: info.title,
      lines: info.lines,
      since: iso(this.clock()),
    };
    this.entry(run, "awaiting", this.text("awaiting"), index);
    this.db.run(
      "UPDATE workflow_runs SET status='awaiting',step=?,approval=?,context=? WHERE id=?",
      index,
      JSON.stringify(approval),
      JSON.stringify(run.vars),
      run.row.id,
    );
    this.notify(
      "warn",
      this.text("n_approval_title", { name: run.row.name }),
      this.text("n_approval_body"),
      run.row.id,
    );
  }
}
