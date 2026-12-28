import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Licensing } from "./licensing.js";
import { rescueWork } from "./license-recovery.js";
import { checkFile } from "./file-check.js";
import {
  actions,
  type Action,
  type Snapshot,
  type Product,
  type Store,
  type Supplier,
  type Document,
  type Audit,
} from "../shared/contracts.js";
import { brand } from "../shared/brand.js";
import { DatabaseSync } from "node:sqlite";
import { Database } from "./database.js";
import { LATEST_VERSION } from "./migrations.js";
import { Ledger } from "./ledger.js";
import { Analytics } from "./analytics.js";
import { Purchasing } from "./purchasing.js";
import { Pricelists } from "./pricelist.js";
import { Analysis } from "./analysis.js";
import { ReportBuilder } from "./reportbuilder.js";
import { Documents } from "./documents/index.js";
import { localHost, type Host } from "./host.js";
import { WorkflowEngine } from "./workflow/engine.js";
import { LocalRegistry } from "./local-registry.js";
import { Assistant } from "./assistant/index.js";
import { ExcelEngine } from "./excel.js";
import { moduleHandlers } from "./modules/index.js";
import { TransferSessions } from "./table/session.js";
import type { Ctx } from "./modules/types.js";
import type { Capability } from "../shared/permissions.js";
import { humanizeDbError } from "./errors.js";
import { likePattern } from "./search-fold.js";
import { TRANSIT_LIST_LIMIT } from "../shared/limits.js";
import { parseDecimalSetting, resolveDecimal } from "./table/csv.js";
import { BackupCenter } from "./backup-center.js";
import { removeTemp, replaceFileSync, writeFileAtomicSync } from "./atomic-file.js";
import { localDay } from "./local-day.js";

const catalogFilter =
  "(storeflow_fold(name) LIKE ? ESCAPE '\\' OR storeflow_fold(sku) LIKE ? ESCAPE '\\' OR storeflow_fold(barcode) LIKE ? ESCAPE '\\') AND (?='' OR category=?)";

/** Сколько ежедневных автокопий базы хранится. */
export const AUTO_BACKUPS_KEPT = 30;

export class Service {
  readonly backupCenter = new BackupCenter(this);
  access?: Licensing;
  assertLicensed(action: string, input?: unknown) { this.access?.assert(action, input); }
  get licensed() { return this.access?.status().writable ?? true; }
  accessRecovery?: Awaited<ReturnType<typeof rescueWork>>;
  private accessDraftFiles = new Map<string, string>();
  async rescueAccessWork() { return this.accessRecovery = await rescueWork(this); }
  db!: Database;
  ledger!: Ledger;
  analytics!: Analytics;
  purchasing!: Purchasing;
  pricelists!: Pricelists;
  analysis!: Analysis;
  reports!: ReportBuilder;
  documents!: Documents;
  workflow!: WorkflowEngine;
  /** Помощник читает сервисы в момент вызова, поэтому переживает смену базы. */
  readonly assistant = new Assistant(this);
  excel!: ExcelEngine;
  /** Связь с окном и очередью worker; без неё (тесты) действует локальная реализация. */
  host: Host = localHost;
  demo = false;
  /** Only the trusted main/worker channel sets this; renderer JSON never grants access. */
  tradeWorkflowAuthority: {allowed:boolean;epoch:number;principal?:string} = {allowed:false,epoch:0};
  /** Переносы, выполненные на этом компьютере: откат чужого журнала из восстановленной базы запрещён. */
  localTransfers!: LocalRegistry;
  /** Сеансы конструктора переноса: открытые файлы только в памяти. */
  transfers = new TransferSessions();
  constructor(public directory: string) {
    this.open();
  }
  open(demo = this.demo) {
    const db = new Database(
      path.join(this.directory, demo ? "demo.sqlite" : "storeflow.sqlite"),
    );
    try {
      db.run("INSERT OR IGNORE INTO settings VALUES(?,?)", "dataKind", demo ? "demo" : "real");
    } catch (error) {
      db.close();
      throw error;
    }
    this.workflow?.dispose();
    this.demo = demo;
    this.db = db;
    this.ledger = new Ledger(this.db);
    if (this.db.migratedFrom !== undefined)
      this.ledger.audit("db.migrate", "schema", {
        from: this.db.migratedFrom,
        to: LATEST_VERSION,
        backup: this.db.migrationBackupFile
          ? path.basename(this.db.migrationBackupFile)
          : null,
      });
    this.analytics = new Analytics(this.db);
    this.purchasing = new Purchasing(this.ledger);
    this.pricelists = new Pricelists(this.ledger);
    this.analysis = new Analysis(this.db);
    this.reports = new ReportBuilder(this.db);
    this.documents = new Documents(
      this.ledger,
      this.purchasing,
      this.analytics,
      this.analysis,
      this.reports,
    );
    this.excel = new ExcelEngine(this.ledger);
    this.applyWriteSettings();
    this.workflow = new WorkflowEngine(this);
    this.localTransfers = new LocalRegistry(
      path.join(this.directory, "transfer-runs.json"),
    );
    // Первый запуск с этой защитой: журнал в собственной базе считается выполненным здесь.
    if (!this.localTransfers.exists())
      this.localTransfers.init(
        this.db
          .all<{ id: string }>("SELECT id FROM transfer_runs")
          .map((r) => r.id),
      );
  }
  /** Кодировка и разделитель CSV из настроек применяются ко всем текстовым экспортам. */
  applyWriteSettings() {
    const get = (key: string) =>
      this.db.one<{ value: string }>(
        "SELECT value FROM settings WHERE key=?",
        key,
      )?.value;
    const encoding = get("csvEncoding") ?? "utf-8-bom";
    const delimiter = get("csvDelimiter") ?? ";";
    this.excel.decimalSetting = parseDecimalSetting(get("csvDecimal"));
    this.excel.writeDefaults = {
      delimiter,
      encoding: encoding === "windows-1251" ? "windows-1251" : "utf-8",
      bom: encoding === "utf-8-bom",
      decimal: resolveDecimal(this.excel.decimalSetting, delimiter),
    };
  }
  /**
   * Последние документы выбранного периода (не больше `limit`, по умолчанию 200) и все перемещения «в пути»
   * независимо от периода и лимита (не больше TRANSIT_LIST_LIMIT): получение подтверждается только из этого
   * списка, и перемещение, отправленное давно, не должно «застрять» после новых продаж. Вместе с списком отдаются
   * итоги — сколько всего документов периода и сколько перемещений в пути, — чтобы окно не выдавало обрезанный
   * список за полный, а предлагало показать больше.
   */
  private recentDocuments(p: {
    store?: string;
    from?: string;
    to?: string;
    documentLimit: number;
  }): { documents: Document[]; total: number; salesTotal: number; transitTotal: number } {
    const store = p.store ?? null;
    const from = p.from ?? "0000";
    const to = p.to ?? "9999";
    const recent = this.db.all<Document>(
      "SELECT * FROM documents WHERE (? IS NULL OR store=? OR target=?) AND created>=? AND created<=? ORDER BY created DESC LIMIT ?",
      store,
      store,
      store,
      from,
      to,
      p.documentLimit,
    );
    // Итоги нужны, только когда выдача упёрлась в предел: короче предела — это и есть все документы. Подсчёт по точке
    // читает строки документов (индекс начинается с даты), поэтому в частом случае короткого периода его не выполняем.
    const full = recent.length >= p.documentLimit;
    const count = (kinds: string) =>
      store === null
        ? this.db.one<{ n: number }>(
            `SELECT COUNT(*) n FROM documents WHERE created>=? AND created<=? ${kinds}`,
            from,
            to,
          )!.n
        : this.db.one<{ n: number }>(
            `SELECT COUNT(*) n FROM documents WHERE (store=? OR target=?) AND created>=? AND created<=? ${kinds}`,
            store,
            store,
            from,
            to,
          )!.n;
    const total = full ? count("") : recent.length;
    // Раздел «Продажи» показывает продажи и возвраты среди последних документов любого вида: считаем их отдельно,
    // иначе подпись «из N» включала бы приходы и перемещения, которых в этом списке нет.
    const salesTotal = full
      ? count("AND kind IN ('sale','return')")
      : recent.filter((d) => d.kind === "sale" || d.kind === "return").length;
    const transitTotal = this.db.one<{ n: number }>(
      "SELECT COUNT(*) n FROM documents WHERE kind='transfer' AND status='transit' AND (? IS NULL OR store=? OR target=?)",
      store,
      store,
      store,
    )!.n;
    const shown = new Set(recent.map((d) => d.id));
    // Самые давние идут первыми: если открытых перемещений больше предела, подтверждая получение,
    // пользователь доберётся до всех, а новые видны среди последних документов.
    const waiting = this.db
      .all<Document>(
        `SELECT * FROM documents WHERE kind='transfer' AND status='transit' AND (? IS NULL OR store=? OR target=?) ORDER BY created ASC LIMIT ${TRANSIT_LIST_LIMIT}`,
        store,
        store,
        store,
      )
      .filter((d) => !shown.has(d.id));
    if (!waiting.length)
      return { documents: recent, total, salesTotal, transitTotal };
    return {
      documents: [...recent, ...waiting].sort((a, b) =>
        a.created < b.created ? 1 : a.created > b.created ? -1 : 0,
      ),
      total,
      salesTotal,
      transitTotal,
    };
  }
  snapshot(input: unknown): Snapshot {
    const p = actions.snapshot.parse(input);
    const pattern = likePattern(p.search);
    const filter = catalogFilter;
    const args = [pattern, pattern, pattern, p.category, p.category];
    const products = this.db
      .all<Product>(
        `SELECT * FROM products WHERE ${filter} ORDER BY ${p.sort === "price" ? "price" : `storeflow_sortkey(${p.sort})`},${p.sort},id LIMIT 100 OFFSET ?`,
        ...args,
        p.page * 100,
      )
      .map((p) => ({
        ...p,
        barcode: p.barcode ?? "",
        category: p.category ?? "",
        active: Boolean(p.active),
      }));
    const recent = this.recentDocuments(p);
    const audit = this.db.all<Audit>(
      "SELECT * FROM audit ORDER BY id DESC LIMIT ?",
      p.auditLimit,
    );
    return {
      brand,
      demo: this.demo,
      products,
      categories: this.db
        .all<{ category: string }>(
          "SELECT DISTINCT category FROM products WHERE category IS NOT NULL ORDER BY storeflow_sortkey(category),category",
        )
        .map((r) => r.category),
      productCount: this.db.one<{ n: number }>(
        `SELECT COUNT(*) n FROM products WHERE ${filter}`,
        ...args,
      )!.n,
      stores: this.db.all<Store>("SELECT * FROM stores ORDER BY storeflow_sortkey(name),name,id"),
      suppliers: this.db.all<Supplier>("SELECT * FROM suppliers ORDER BY storeflow_sortkey(name),name,id"),
      balances: this.ledger.balances(p.store, pattern, p.lowStock),
      ...(p.lowStock ? { lowStock: true as const, lowStockStore: p.store ?? null } : {}),
      documents: recent.documents,
      documentTotal: recent.total,
      salesTotal: recent.salesTotal,
      transitTotal: recent.transitTotal,
      audit,
      auditTotal:
        audit.length < p.auditLimit
          ? audit.length
          : this.db.one<{ n: number }>("SELECT COUNT(*) n FROM audit")!.n,
      metrics: this.analytics.metrics(p),
      settings: Object.fromEntries(
        this.db
          // История диалогов принадлежит конкретному пользователю и не входит в общий снимок UI.
          .all<{ key: string; value: string }>("SELECT * FROM settings WHERE key NOT LIKE 'assistant.chat.%'")
          .map((r) => [r.key, r.value]),
      ),
      imports: this.db.all(
        "SELECT id,created,count FROM imports ORDER BY created DESC LIMIT 100",
      ),
      templates: this.db.all("SELECT * FROM templates"),
      revision: this.db.revision,
    };
  }
  async execute(
    action: Action,
    input: unknown,
    file?: string,
    secondary?: string,
    files?: string[],
    callerCapabilities?: readonly Capability[],
    callerPrincipal?: string,
    authorityEpoch?: number,
  ): Promise<unknown> {
    try {
      return await this.dispatch(
        action,
        input,
        file,
        secondary,
        files,
        callerCapabilities,
        callerPrincipal,
        authorityEpoch,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const friendly = humanizeDbError(message);
      if (friendly) throw new Error(friendly, { cause: error });
      throw error;
    }
  }
  private async dispatch(
    action: Action,
    input: unknown,
    file?: string,
    secondary?: string,
    files?: string[],
    callerCapabilities?: readonly Capability[],
    callerPrincipal?: string,
    authorityEpoch?: number,
  ): Promise<unknown> {
    // Revalidate at the service boundary even when Electron already checked the payload.
    const schema = actions[action];
    if (!schema) throw new Error("Неизвестная операция");
    const parsed = schema.parse(input);
    this.assertLicensed(action, parsed);
    if (action === "filePreflight") return checkFile(this, actions.filePreflight.parse(parsed), file);
    if (action === "licenseStatus") return { ...this.access?.status(), recovery: this.accessRecovery };
    if (action === "licenseStart") return this.access?.start();
    if (action === "licenseRescue") return this.rescueAccessWork();
    if (action === "licenseDraftSave") {
      const p = parsed as { fields: { id: string; value: string }[]; section: string };
      const directory = path.join(this.directory, "access-recovery");
      fs.mkdirSync(directory, { recursive: true });
      const file = this.accessDraftFiles.get(p.section) ?? path.join(directory, "form-" + Date.now() + "-" + randomUUID().slice(0, 8) + ".json");
      writeFileAtomicSync(file, JSON.stringify(p, null, 2), { mode: 0o600 });
      this.accessDraftFiles.set(p.section, file);
      return { file };
    }
    if (action === "licenseActivate") { const status = this.access?.activate((parsed as { code: string }).code); this.workflow.pump(); return status; }
    if (action === "licenseActivateOnline") { const status = await this.access?.activateOnline(actions.licenseActivateOnline.parse(parsed).key); this.workflow.pump(); return status; }
    if (action === "licenseRefresh") { const status = await this.access?.refresh(); this.workflow.pump(); return status; }
    if (action === "licenseDeactivate") return this.access?.deactivateOnline();
    if (action === "licenseCheck") {
      const p = parsed as { action: string; input?: unknown };
      this.assertLicensed(p.action, p.input);
      return true;
    }
    if (action === "backupCenterList") return this.backupCenter.list();
    if (action === "backupCenterCreate") return this.backupCenter.create(actions.backupCenterCreate.parse(parsed).includeFiles ? files : []);
    if (action === "backupCenterVerify") return this.backupCenter.verify(actions.backupCenterVerify.parse(parsed).id);
    if (action === "backupCenterPreview") return this.backupCenter.preview(actions.backupCenterPreview.parse(parsed).id);
    if (action === "backupCenterRestore") { const p = actions.backupCenterRestore.parse(parsed); return this.backupCenter.restore(p.token, p.components, p.confirmed); }
    if (action === "backupCenterPolicy") return this.backupCenter.policy(actions.backupCenterPolicy.parse(parsed).policy);
    if (action === "excelValidate" || action === "excelCommit" || action === "excelStockReviewRows") {
      const excelInput = parsed as { mode?: string; stockReviewHash?: string };
      if (action === "excelStockReviewRows" || excelInput.mode === "stock") {
        if (callerCapabilities && (!callerCapabilities.includes("data") || !callerCapabilities.includes("stock")))
          throw new Error("Недостаточно прав для этого действия");
        if (action === "excelCommit" && !excelInput.stockReviewHash)
          throw new Error("Сначала выполните сверку инвентаризации.");
      }
    }
    await this.backupCenter.beforeBulk(action, parsed);
    const handle = moduleHandlers[action] as
      ((svc: Service, value: unknown, ctx: Ctx) => unknown) | undefined;
    if (handle) {
      // Действия модулей; прежние действия обрабатываются ниже без изменений.
      this.excel.cancelled = false;
      return handle(this, parsed, {
        file,
        secondary,
        files,
        callerCapabilities,
        callerPrincipal,
        authorityEpoch,
      });
    }
    switch (action) {
      case "snapshot":
        return this.snapshot(input);
      case "productSave":
        return this.ledger.saveProduct(actions.productSave.parse(input));
      case "productSearch": {
        const p = actions.productSearch.parse(input);
        const pattern = likePattern(p.search);
        return this.db
          .all<Product>(
            `SELECT * FROM products WHERE active=1 AND ${catalogFilter} ORDER BY storeflow_sortkey(name),name,id LIMIT 100`,
            pattern,
            pattern,
            pattern,
            "",
            "",
          )
          .map((product) => ({
            ...product,
            barcode: product.barcode ?? "",
            category: product.category ?? "",
            active: Boolean(product.active),
          }));
      }
      case "bulkPrice": {
        const p = actions.bulkPrice.parse(input);
        this.ledger.bulkPrice(p.ids, p.price);
        return null;
      }
      case "storeSave":
        return this.ledger.saveStore(actions.storeSave.parse(input));
      case "supplierSave":
        return this.ledger.saveSupplier(actions.supplierSave.parse(input));
      case "post":
        return this.ledger.post(actions.post.parse(input));
      case "returnSale":
        return this.ledger.returnSale(actions.returnSale.parse(input));
      case "receiveTransfer":
        return this.ledger.receiveTransfer(
          actions.receiveTransfer.parse(input).id,
        );
      case "lines":
        return this.ledger.lines(actions.lines.parse(input).id);
      case "settings": {
        const settings = actions.settings.parse(input);
        const old =
          this.db.one<{ value: string }>(
            "SELECT value FROM settings WHERE key='currency'",
          )?.value ?? "UAH";
        if (
          settings.currency !== old &&
          this.db.one("SELECT id FROM documents LIMIT 1")
        )
          throw new Error(
            "Валюту учёта нельзя менять после проведения документов",
          );
        this.db.transaction(() => {
          for (const [key, value] of Object.entries(settings)) {
            // Необязательные настройки, которые клиент не передал, не затираются.
            if (value === undefined) continue;
            this.db.run(
              "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
              key,
              value,
            );
          }
        });
        this.applyWriteSettings();
        return null;
      }
      case "cancel":
        this.excel.cancelled = true;
        return null;
      case "excelOpen": {
        const p = actions.excelOpen.parse(input);
        return file
          ? this.excel.open(file, undefined, {
              encoding: p.encoding,
              delimiter: p.delimiter,
            })
          : null;
      }
      case "excelValidate":
        return this.excel.validateImport(actions.excelValidate.parse(input));
      case "excelStockReviewRows": {
        const p = actions.excelStockReviewRows.parse(input);
        return this.excel.stockReviewRows(p.hash, p.offset);
      }
      case "excelCommit":
        return this.excel.commitAsync(actions.excelCommit.parse(input));
      case "excelEdit":
        return this.excel.edit(actions.excelEdit.parse(input));
      case "excelRows": {
        const p = actions.excelRows.parse(input);
        const { sheet } = this.excel.getSheet(p.token, p.sheet);
        return {
          headers: sheet.headers,
          rows: sheet.rows.slice(p.offset, p.offset + 20),
          count: sheet.rows.length,
          offset: p.offset,
          rowNumbers: sheet.rows
            .slice(p.offset, p.offset + 20)
            .map(
              (_row, i) =>
                sheet.rowNumbers?.[p.offset + i] ??
                p.offset + i + (sheet.headerRow ?? 1) + 1,
            ),
        };
      }
      case "excelAppend":
        return this.excel.append(actions.excelAppend.parse(input));
      case "excelExport": {
        if (!file) return null;
        const r = this.excel.transform(actions.excelExport.parse(input));
        await this.excel.write(file, r.headers, r.rows);
        return file;
      }
      case "excelCombine": {
        const p = actions.excelCombine.parse(input);
        if ((!file && !p.preview) || (!secondary && !p.secondToken)) return null;
        const second = p.secondToken ? this.excel.preview(p.secondToken) : await this.excel.open(secondary!, p.token);
        const sheet = this.excel.getSheet(
          second.token,
          p.secondSheet ?? second.sheets[0].name,
        ).sheet;
        const metadata = { secondToken: second.token, sheets: second.sheets.map((s) => s.name), rightHeaders: sheet.headers };
        if (p.preview && p.describe) return { headers: [], rows: [], ...metadata };
        const r = this.excel.combine(p, sheet);
        if (p.preview) return { ...r, ...metadata };
        await this.excel.write(file!, r.headers, r.rows);
        return file;
      }
      case "templateSave": {
        const p = actions.templateSave.parse(input);
        this.db.run(
          "INSERT INTO templates VALUES(?,?) ON CONFLICT(name) DO UPDATE SET mapping=excluded.mapping",
          p.name,
          JSON.stringify(p.mapping),
        );
        return null;
      }
      case "export": {
        if (!file) return null;
        const p = actions.export.parse(input);
        const r = this.analytics.report(p.report, p);
        await this.excel.write(file, r.headers, r.rows);
        return file;
      }
      case "excelSave": {
        if (!file) return null;
        const p = actions.excelSave.parse(input);
        await this.excel.write(file, p.headers, p.rows);
        return file;
      }
      case "backup":
        if (!file) return null;
        await this.db.backupTo(file, [
          path.join(this.directory, this.demo ? "storeflow.sqlite" : "demo.sqlite"),
        ]);
        this.db.run(
          "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          "lastBackup",
          new Date().toISOString(),
        );
        return file;
      case "restore":
        if (!file) return null;
        return this.restore(file);
      case "backups": {
        const dir = path.join(this.directory, "backups");
        return fs.existsSync(dir)
          ? fs.readdirSync(dir).filter((s) => s.endsWith(".sqlite"))
          : [];
      }
      case "demo": {
        const enabled = actions.demo.parse(input).enabled;
        if (enabled !== this.demo) {
          const current = this.db;
          this.open(enabled);
          current.close();
          if (enabled && !this.db.one("SELECT id FROM stores LIMIT 1"))
            this.seedDemo();
        }
        return null;
      }
      case "demoReset": {
        if (!this.demo) throw new Error("Можно очистить только демо-базу");
        const dir = path.join(this.directory, "backups");
        fs.mkdirSync(dir, { recursive: true });
        await this.db.backupTo(
          path.join(dir, "demo-before-reset-" + Date.now() + ".sqlite"),
        );
        this.db.close();
        const file = path.join(this.directory, "demo.sqlite");
        try {
          replaceFileSync(file, file + ".previous-" + randomUUID());
        } finally {
          // Если файл занят и очистка не удалась, программа продолжает работать с прежней базой.
          this.open();
        }
        this.seedDemo();
        return null;
      }
      case "assistant": {
        const p = actions.assistant.parse(input);
        const m = this.analytics.metrics(p);
        return `Локальная сводка. Выручка: ${(m.revenue / 100).toFixed(2)}. Валовая прибыль: ${(m.grossProfit / 100).toFixed(2)}. Продаж: ${m.sales}. Низких остатков по точкам: ${m.low}. Лидеры: ${m.top.map((r) => r.name).join(", ") || "данных нет"}. Запрос: ${p.query}. Внешний AI не подключён.`;
      }
    }
  }
  async restore(file: string) {
    Database.verify(file);
    const dir = path.join(this.directory, "backups");
    fs.mkdirSync(dir, { recursive: true });
    const rollback = path.join(dir, `before-restore-${Date.now()}.sqlite`);
    await this.db.backupTo(rollback);
    const target = this.db.file;
    const staged = target + ".restore-" + randomUUID();
    try {
      await Database.snapshotFile(file, staged);
      // Не мигрируем источник. До подмены обезвреживаем задания в собственной временной копии:
      // закрытие процесса сразу после rename не должно активировать импортированную очередь.
      const checked = new DatabaseSync(staged);
      let restoredEnabled = 0;
      try {
        const kind = checked
          .prepare("SELECT value FROM settings WHERE key='dataKind'")
          .get() as { value: string } | undefined;
        if (kind?.value !== (this.demo ? "demo" : "real"))
          throw new Error("Демо-копия и рабочая база несовместимы");
        if (
          checked
            .prepare(
              "SELECT name FROM sqlite_master WHERE type='table' AND name='workflows'",
            )
            .get()
        ) {
          restoredEnabled = (
            checked
              .prepare("SELECT COUNT(*) n FROM workflows WHERE enabled=1")
              .get() as { n: number }
          ).n;
          checked.exec("BEGIN IMMEDIATE");
          checked.exec(
            "UPDATE workflows SET enabled=0,baseline=NULL; DELETE FROM workflow_files",
          );
          checked
            .prepare(
              "UPDATE workflow_runs SET status='cancelled',finished=?,error='Остановлено при восстановлении базы',approval=NULL,run_after=NULL WHERE status IN ('queued','awaiting','running')",
            )
            .run(new Date().toISOString());
          checked.exec("COMMIT");
        }
      } finally {
        checked.close();
      }
      // Отзываем полномочия ДО первой подмены: реестр не принадлежит восстанавливаемой БД.
      const priorTransfers = this.localTransfers.snapshot();
      this.localTransfers.init([]);
      const previous = target + ".previous-" + randomUUID();
      let replacementOpen = false;
      let originalMoved = false;
      try {
        this.db.close();
        replaceFileSync(target, previous);
        originalMoved = true;
        replaceFileSync(staged, target);
        this.open();
        replacementOpen = true;
        this.ledger.audit("backup.restore", target, { rollback });
        // Сценарии и очередь из копии не получали согласия на этом компьютере.
        this.workflow.afterRestore(restoredEnabled);
        // A restored row can reuse a real local run ID while substituting its
        // output/backup paths. IDs alone no longer authorize file rollback after
        // a database replacement; only new transfers may grant that authority.
        this.localTransfers.init([]);
      } catch (e) {
        if (replacementOpen) this.db.close();
        let originalRestored = !originalMoved;
        if (fs.existsSync(previous)) {
          if (fs.existsSync(target))
            replaceFileSync(target, target + ".failed-" + randomUUID());
          try {
            replaceFileSync(previous, target);
          } catch {
            // Занятый файл не переименовать, но прочитать обычно можно. Без базы на прежнем месте программа
            // осталась бы закрытой, а при следующем запуске создала бы новую пустую.
            fs.copyFileSync(previous, target, fs.constants.COPYFILE_EXCL);
          }
          originalRestored = true;
        }
        this.open();
        // Штатный отказ restore не должен лишать старую БД права на её собственные откаты.
        // Возвращаем права только после гарантированного возврата и открытия исходной БД.
        if (originalRestored) this.localTransfers.init(priorTransfers);
        throw e;
      }
      // Keep both original and online backup; restoration never destroys the recovery path.
      return rollback;
    } finally {
      for (const suffix of ["", "-wal", "-shm"])
        removeTemp(staged + suffix);
    }
  }
  /**
   * Точки восстановления центра копий и ежедневная копия независимы: сбой одной не отменяет другую.
   * Ошибка сообщается после того, как выполнены обе.
   */
  async automaticBackup() {
    const errors: unknown[] = [];
    for (const step of [
      () => this.backupCenter.automatic(),
      () => this.dailyBackup(),
    ])
      try {
        await step();
      } catch (error) {
        errors.push(error);
      }
    if (errors.length) throw errors[0];
  }
  private async dailyBackup() {
    const auto = this.db.one<{ value: string }>(
      "SELECT value FROM settings WHERE key='autoBackup'",
    )?.value;
    const last = this.db.one<{ value: string }>(
      "SELECT value FROM settings WHERE key='lastAutoBackup'",
    )?.value;
    if (auto !== "daily" || last === localDay())
      return;
    const dir = path.join(this.directory, "backups");
    fs.mkdirSync(dir, { recursive: true });
    await this.db.backupTo(
      path.join(
        dir,
        `${this.demo ? "demo" : "storeflow"}-${Date.now()}.sqlite`,
      ),
    );
    this.db.run(
      "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      "lastAutoBackup",
      localDay(),
    );
    this.pruneAutomaticBackups(dir);
  }
  /**
   * Ежедневные автокопии не копятся бесконечно: остаются последние AUTO_BACKUPS_KEPT. Удаляются только
   * файлы вида storeflow-<время>.sqlite / demo-<время>.sqlite; ручные копии, копии перед восстановлением и
   * перед миграцией (и всё остальное в каталоге) не трогаются.
   */
  pruneAutomaticBackups(dir: string) {
    const kind = this.demo ? "demo" : "storeflow";
    const own = new RegExp("^" + kind + "-(\\d{10,})\\.sqlite$");
    const files = fs
      .readdirSync(dir)
      .map((name) => ({ name, stamp: Number(own.exec(name)?.[1] ?? NaN) }))
      .filter((f) => Number.isFinite(f.stamp))
      .sort((a, b) => a.stamp - b.stamp);
    for (const f of files.slice(
      0,
      Math.max(0, files.length - AUTO_BACKUPS_KEPT),
    ))
      fs.rmSync(path.join(dir, f.name), { force: true });
  }
  seedDemo() {
    const stores = ["Центр • ДЕМО", "Подол • ДЕМО", "Левый берег • ДЕМО"].map(
      (name) =>
        this.ledger.saveStore({
          name,
          address: "Вымышленный адрес",
          contact: "",
          active: true,
        }),
    );
    const supplier = this.ledger.saveSupplier({
      name: "Учебный поставщик • ДЕМО",
      contact: "",
    });
    const categories = ["Бакалея", "Напитки", "Дом"];
    const products = Array.from({ length: 36 }, (_, i) =>
      this.ledger.saveProduct({
        sku: "DEMO-" + String(i + 1).padStart(3, "0"),
        name:
          ["Чай", "Кофе", "Крупа", "Сок", "Мыло", "Салфетки"][i % 6] +
          " • вариант " +
          (i + 1),
        category: categories[i % 3],
        cost: 2500 + i * 130,
        price: 4500 + i * 170,
        minimum: 5000,
        supplier: supplier.id,
      }),
    );
    for (let s = 0; s < stores.length; s++) {
      this.ledger.post({
        id: randomUUID(),
        kind: "receipt",
        store: stores[s].id,
        lines: products.map((p, i) => ({
          product: p.id,
          qty: (20 + i + s * 3) * 1000,
          price: p.cost,
        })),
      });
      for (let day = 1; day <= 14; day++) {
        const date = new Date();
        date.setDate(date.getDate() - day);
        const sale = this.ledger.post({
          id: randomUUID(),
          kind: "sale",
          store: stores[s].id,
          created: date.toISOString(),
          lines: [{ product: products[day + s].id, qty: 1000 }],
          discount: 100,
        });
        if (day === 3)
          this.ledger.returnSale({
            id: randomUUID(),
            sale: sale.id,
            lines: [{ line: this.ledger.lines(sale.id)[0].id, qty: 1000 }],
          });
      }
    }
    const transfer = this.ledger.post({
      id: randomUUID(),
      kind: "transfer",
      store: stores[0].id,
      target: stores[1].id,
      lines: [{ product: products[0].id, qty: 3000 }],
    });
    this.ledger.receiveTransfer(transfer.id);
    // Для наглядности закупок: одного товара в каждой точке остаётся мало.
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    for (const s of stores) {
      const left = this.ledger.balance(s.id, products[3].id).qty;
      if (left > 2000)
        this.ledger.post({
          id: randomUUID(),
          kind: "sale",
          store: s.id,
          created: yesterday.toISOString(),
          lines: [{ product: products[3].id, qty: left - 2000 }],
        });
    }
    // Для наглядности: один резерв и цены поставщика у части товаров.
    this.ledger.reserve({
      store: stores[0].id,
      product: products[2].id,
      qty: 2000,
      customer: "Покупатель • ДЕМО",
      note: "Демонстрационный резерв",
    });
    for (const p of products.slice(0, 6))
      this.ledger.saveProductSupplier(
        {
          product: p.id,
          supplier: supplier.id,
          code: "ДЕМО-" + p.sku.slice(-3),
          price: Math.round(p.cost * 0.9),
          moq: 0,
          pack: 0,
          leadDays: 3,
          note: "",
          primary: false,
        },
        "demo",
      );
  }
}
