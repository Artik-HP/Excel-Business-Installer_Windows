import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import ExcelJS from "exceljs";
import {appendTradePlan} from "../trading/plan-report.js";
import type { Handlers, Ctx } from "./types.js";
import type { Service } from "../service.js";
import { tradeRecipeSchema, tradeDraftSchema, allocationRuleSchema } from "../../shared/trading.js";
import {
  openTradeFiles,
  inspectTradeCompatibility,
  tradeView,
  configureTrade,
  editColumn,
  checkpoint,
  undoTrade,
  exportOriginal,
  exportTables,
  assertTradeOutput,
  saveBook,
  excludeTradeRows,
  type TradeSession,
} from "../trading/workbook.js";
import { simulate, analyze } from "../trading/planner.js";
import { inspectTradeData } from "../trading/quality.js";
import { assertRecipeColumns } from "../../shared/trade-mapping.js";
import { removeStaleSiblingTemps } from "../table/stale-temps.js";
import { compareTradeSession, readTradeSession, writeTradeSession } from "../trading/session-file.js";
import { TradeRecoveryStore } from "../trading/recovery.js";
import { demandHistory } from "../trading/demand-history.js";
import {previewTransferDrafts,createTransferDrafts,listTransferDrafts,postTransferDrafts,cancelTransferDrafts,existingTransferDraft} from "../trading/ledger-drafts.js";
import { replaceFile } from "../atomic-file.js";

const stores = new WeakMap<Service, TradeRecoveryStore>();
function recoveryStore(svc:Service) {
  let store=stores.get(svc);
  if(!store) { store=new TradeRecoveryStore(svc.directory); stores.set(svc,store); }
  return store;
}
function recoveryAccess(svc:Service,ctx:Ctx,s?:TradeSession) {
  if(!ctx.callerPrincipal || !ctx.callerCapabilities?.includes("data")) throw new Error("Недостаточно прав для этого действия");
  if(s && (!s.recovery || s.recovery.owner!==ctx.callerPrincipal || s.recovery.demo!==svc.demo)) throw new Error("Недостаточно прав для этого действия");
  return ctx.callerPrincipal;
}
function owned(svc:Service,id:string,ctx:Ctx) {
  recoveryAccess(svc,ctx);
  const s=all(svc).get(id);
  if(!s) throw new Error("Недостаточно прав для этого действия");
  recoveryAccess(svc,ctx,s);
  return get(svc,id);
}
export function releaseTradingRecovery(svc:Service) { stores.get(svc)?.releaseAll(); }

const sessions = new WeakMap<object, Map<string, TradeSession>>();
function all(svc: Service) {
  let map = sessions.get(svc.db);
  if (!map) sessions.set(svc.db, (map = new Map()));
  return map;
}
function get(svc: Service, id: string) {
  const s = all(svc).get(id);
  if (!s) throw new Error("Сеанс закрыт: откройте торговые файлы заново");
  if (s.busy) throw new Error("Дождитесь завершения операции с сеансом");
  return s;
}
function dataAccess(ctx: Ctx) {
  if (ctx.callerCapabilities && !ctx.callerCapabilities.includes("data"))
    throw new Error("Недостаточно прав для этого действия");
}
function transferAccess(ctx:Ctx){
  if(!ctx.callerPrincipal||!ctx.callerCapabilities?.includes("data")||!ctx.callerCapabilities.includes("stock"))throw new Error("Недостаточно прав для этого действия");
  return ctx.callerPrincipal;
}
function currentPlan(svc:Service,id:string,plan:string,ctx:Ctx){
  const s=owned(svc,id,ctx);
  if(!s.plan||s.plan.id!==plan||s.plan.revision!==s.revision)throw new Error("План устарел: рассчитайте заново");
  return s.plan;
}
function register(svc: Service, session: TradeSession, ctx: Ctx) {
  session.recovery ??= { owner:ctx.callerPrincipal??"local",demo:svc.demo,id:randomUUID() };
  const map = all(svc);
  if (map.size >= 2) {
    const removable = [...map].find(([, value]) => !value.busy);
    if (!removable) throw new Error("Дождитесь завершения операции с сеансом");
    const old=removable[1].recovery;
    if(old) recoveryStore(svc).release(old.owner,old.demo,old.id);
    map.delete(removable[0]);
  }
  map.set(session.id, session);
}
async function assertDestination(svc: Service, output: string, saving?: TradeSession) {
  const target = await fs.realpath(output).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e;
    return path.resolve(output);
  });
  const dest = await fs.stat(output).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e;
    return null;
  });
  for (const session of all(svc).values()) {
    await assertTradeOutput(session, output);
    if (!session.document || session === saving) continue;
    const original = await fs.stat(session.document.path).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return null;
    });
    if (target.toLowerCase() === path.resolve(session.document.path).toLowerCase() ||
      (dest && original && dest.dev === original.dev && dest.ino === original.ino))
      throw new Error("Файл открытого сеанса защищён: выберите новый файл");
  }
}
function selected(s: TradeSession, ids: string[]) {
  if (new Set(ids).size !== ids.length)
    throw new Error("Один лист выбран дважды");
  return ids.map((id) => {
    const t = s.tables.find((t) => t.id === id);
    if (!t) throw new Error("Выбранный лист не найден");
    return t;
  });
}
const key = (name: string) => `trade.recipe.${name}`;
export const tradingHandlers: Handlers = {
  tradeTransferPreview:(svc,input,ctx)=>{transferAccess(ctx);return previewTransferDrafts(svc,currentPlan(svc,input.session,input.plan,ctx),input.stores);},
  tradeTransferCreate:(svc,input,ctx)=>{
    const owner=transferAccess(ctx),plan=currentPlan(svc,input.session,input.plan,ctx);
    const existing=existingTransferDraft(svc,plan.id,owner,input.hash);if(existing)return existing;
    const preview=previewTransferDrafts(svc,plan,input.stores);
    if(preview.hash!==input.hash)throw new Error("Предпросмотр изменился: проверьте комплект заново");
    return createTransferDrafts(svc,preview,owner);
  },
  tradeTransferList:(svc,_input,ctx)=>listTransferDrafts(svc,transferAccess(ctx)),
  tradeTransferPost:(svc,input,ctx)=>postTransferDrafts(svc,input.id,transferAccess(ctx)),
  tradeTransferCancel:(svc,input,ctx)=>cancelTransferDrafts(svc,input.id,transferAccess(ctx)),
  tradeDemand:(svc,input,ctx)=>{
    const s=owned(svc,input.session,ctx);s.demand=undefined;
    const result=demandHistory(selected(s,input.tables),input.mapping,input.history,input.scope,input.blankNumbers);
    s.demand={revision:s.revision,result};return result;
  },
  tradeRecoveryList: (svc,_input,ctx) => recoveryStore(svc).list(recoveryAccess(svc,ctx),svc.demo),
  tradeRecoveryWrite: async(svc,input,ctx)=>{
    const s=owned(svc,input.session,ctx), owner=recoveryAccess(svc,ctx,s);
    s.recovery!.draft = input.draft;
    if(s.revision!==input.revision) throw new Error("Сеанс изменился: повторите операцию");
    const fingerprint=JSON.stringify({revision:s.revision,structure:[...s.raw].map(([id,t])=>[id,t.headerRow,t.grouped]),draft:input.draft});
    if(s.recovery!.fingerprint===fingerprint && s.recovery!.savedAt) return {id:s.recovery!.id,savedAt:s.recovery!.savedAt};
    s.busy=true;
    try {
      const result=await recoveryStore(svc).checkpoint(owner,svc.demo,s.recovery!.id,s,input.draft);
      s.recovery!.fingerprint=fingerprint; s.recovery!.savedAt=result.savedAt;
      return result;
    } finally { s.busy=false; }
  },
  tradeRecoveryRestore: async(svc,input,ctx)=>{
    const mode=svc.demo, database=svc.db;
    const owner=recoveryAccess(svc,ctx), previous=input.replace?owned(svc,input.replace,ctx):undefined;
    if(previous) { recoveryAccess(svc,ctx,previous); if(previous.revision!==input.revision) throw new Error("Сеанс изменился: повторите операцию"); previous.busy=true; }
    try {
      const opened=await recoveryStore(svc).restore(owner,mode,input.id);
      if(svc.demo!==mode || svc.db!==database) throw new Error("Сеанс изменился: повторите операцию");
      opened.session.recovery={owner,demo:svc.demo,id:opened.id};
      register(svc,opened.session,ctx);
      if(previous) {
        if(previous.recovery && previous.recovery.id!==opened.id) recoveryStore(svc).release(previous.recovery.owner,previous.recovery.demo,previous.recovery.id);
        all(svc).delete(previous.id);
      }
      return {view:tradeView(opened.session),draft:opened.draft,id:opened.id,savedAt:opened.savedAt,fallback:opened.fallback};
    } finally { if(previous) previous.busy=false; }
  },
  tradeRecoveryDelete: async(svc,input,ctx)=>{
    const owner=recoveryAccess(svc,ctx);
    await recoveryStore(svc).remove(owner,svc.demo,input.id);
    for(const s of all(svc).values()) if(s.recovery?.owner===owner && s.recovery.id===input.id) { s.recovery.fingerprint=undefined; s.recovery.savedAt=undefined; }
    return true;
  },
  tradeRecoveryDiscard: async(svc,input,ctx)=>{
    const s=owned(svc,input.session,ctx), owner=recoveryAccess(svc,ctx,s);
    s.busy=true;
    try { await recoveryStore(svc).remove(owner,svc.demo,s.recovery!.id); s.recovery!.fingerprint=undefined;s.recovery!.savedAt=undefined;return true; }
    finally { s.busy=false; }
  },
  tradeSessionOpen: async (svc, input, ctx) => {
    dataAccess(ctx);
    if (!ctx.file) return null;
    const previous = input.replace ? get(svc, input.replace) : undefined;
    if (previous && previous.revision !== input.revision) throw new Error("Сеанс изменился: повторите операцию");
    if (previous) previous.busy = true;
    try {
      const { session, draft } = await readTradeSession(ctx.file);
      // Register only after complete validation; failed imports leave the previous session alive.
      register(svc, session, ctx);
      if (previous) {
        if(previous.recovery) recoveryStore(svc).release(previous.recovery.owner,previous.recovery.demo,previous.recovery.id);
        all(svc).delete(previous.id);
      }
      return { view: tradeView(session), draft, document: { name: path.basename(ctx.file), savedAt: session.document!.savedAt } };
    } finally { if (previous) previous.busy = false; }
  },
  tradeSessionCompare: async (svc, input, ctx) => {
    dataAccess(ctx);
    if (!ctx.file) return null;
    const s = get(svc, input.session);
    if (s.revision !== input.revision) throw new Error("Сеанс изменился: повторите операцию");
    s.busy = true;
    try { return await compareTradeSession(s, input.draft, ctx.file); }
    finally { s.busy = false; }
  },
  tradeSessionSave: async (svc, input, ctx) => {
    dataAccess(ctx);
    const s = get(svc, input.session);
    if (s.revision !== input.revision) throw new Error("Сеанс изменился: повторите операцию");
    const output = input.saveAs ? ctx.file : s.document?.path;
    if (!output) return null;
    s.busy = true;
    try {
      await assertDestination(svc, output, s);
      await svc.excel.assertWritable(output);
      const document = await writeTradeSession(s, input.draft, output);
      s.document = { path: output, savedAt: document.savedAt };
      return document;
    } finally { s.busy = false; }
  },
  tradeSessionSource: async (svc, input, ctx) => {
    dataAccess(ctx);
    if (!ctx.file) return null;
    const s = get(svc, input.session), raw = s.raw.get(input.table);
    if (!raw) throw new Error("Выбранный лист не найден");
    s.busy = true;
    try {
      const real = await fs.realpath(ctx.file), stat = await fs.stat(real, { bigint: true });
      if (!stat.isFile() || stat.size > BigInt(30 * 1024 * 1024)) throw new Error("Превышен безопасный размер сеанса");
      const bytes = await fs.readFile(real);
      if (createHash("sha256").update(bytes).digest("hex") !== raw.source.hash)
        throw new Error("Исходник отличается от сохранённого: рабочие данные не изменены");
      raw.source.originalPath = real;
      raw.source.path = real;
      raw.source.identity = { dev: stat.dev.toString(), ino: stat.ino.toString() };
      raw.source.detached = false;
      return true;
    } finally { s.busy = false; }
  },
  tradeCompatibility: (svc, input) => inspectTradeCompatibility(get(svc, input.session), input.version, input.table),
  tradeOpen: async (svc, _input, ctx) => {
    if (!ctx.files?.length) return null;
    const session = await openTradeFiles(ctx.files);
    register(svc, session, ctx);
    return tradeView(session);
  },
  tradeClose: (svc, input) => {
    if (all(svc).has(input.session)) get(svc, input.session);
    const s=all(svc).get(input.session);
    if(s?.recovery) recoveryStore(svc).release(s.recovery.owner,s.recovery.demo,s.recovery.id);
    all(svc).delete(input.session);
    return true;
  },
  tradeConfigure: (svc, input) => {
    const s = get(svc, input.session);
    configureTrade(s, input.table, input.headerRow, input.grouped);
    return tradeView(s);
  },
  tradeColumn: (svc, input) => {
    const s = get(svc, input.session);
    editColumn(s, input.table, input);
    svc.ledger.audit("trade.column", s.id, {
      operation: input.operation,
      table: input.table,
      revision: s.revision,
      scope: "working-copy",
    });
    return tradeView(s);
  },
  tradePlan: (svc, input) => {
    const s = get(svc, input.session);
    s.plan = undefined;
    s.proposed = undefined;
    assertRecipeColumns(input.recipe, tradeView(s).tables.filter((t) => input.tables.includes(t.id)));
    const result = simulate(
      selected(s, input.tables),
      input.recipe,
      s.revision,
    );
    s.plan = result.plan;
    s.proposed = result.proposed;
    return result.plan;
  },
  tradeApply: (svc, input) => {
    const s = get(svc, input.session),
      plan = s.plan,
      proposed = s.proposed;
    if (s.used.has(input.plan))
      throw new Error("Этот план уже применён; повторное списание запрещено");
    if (
      !plan ||
      plan.id !== input.plan ||
      plan.revision !== s.revision ||
      !proposed
    )
      throw new Error("План устарел: рассчитайте заново");
    if (!plan.lines.length) throw new Error("План не содержит перемещений");
    svc.ledger.audit("trade.apply", plan.id, {
      revision: plan.revision,
      before: plan.before,
      after: plan.after,
      lines: plan.lines,
      scope: "working-copy",
    });
    checkpoint(s);
    s.used.add(plan.id);
    s.tables = s.tables.map((t) => proposed.find((p) => p.id === t.id) ?? t);
    return tradeView(s);
  },
  tradeUndo: (svc, input) => {
    const s = get(svc, input.session);
    undoTrade(s);
    svc.ledger.audit("trade.undo", s.id, {
      revision: s.revision,
      scope: "working-copy",
    });
    return tradeView(s);
  },
  tradeAnalyze: (svc, input) => {
    const s = get(svc, input.session);
    s.analysis = undefined;
    s.analysis = analyze(
      selected(s, input.tables),
      input.mapping,
      input.periodDays,
      input.coverDays,
      input.blankNumbers,
      input.scope,
      input.asOf,
    );
    return s.analysis;
  },
  tradeQuality: (svc, input) => {
    const s = get(svc, input.session);
    s.quality = undefined;
    const result = inspectTradeData(
      selected(s, input.tables),
      input.mapping,
      input.blankNumbers,
    );
    s.quality = { revision: s.revision, result };
    return result;
  },
  tradeExcludeRows: (svc, input) => {
    const s = get(svc, input.session);
    excludeTradeRows(s, input.rows);
    svc.ledger.audit("trade.exclude", s.id, {
      rows: input.rows,
      revision: s.revision,
      scope: "working-copy",
    });
    return tradeView(s);
  },
  tradeExport: async (svc, input, ctx) => {
    if (!ctx.file) return null;
    const s = input.kind === "demand" ? owned(svc,input.session,ctx) : get(svc, input.session);
    await assertDestination(svc, ctx.file);
    await svc.excel.assertWritable(ctx.file);
    if (input.kind === "original") {
      if (!input.table) throw new Error("Выберите исходную книгу");
      await exportOriginal(s, input.table, ctx.file, input.version);
    } else if (input.kind === "tables")
      await exportTables(s, ctx.file, input.table, svc.excel.textWriteOptions(ctx.file));
    else {
      if (path.extname(ctx.file).toLowerCase() !== ".xlsx")
        throw new Error("Для отчёта выберите XLSX");
      const book = new ExcelJS.Workbook();
      if (input.kind === "demand") {
        if(!s.demand||s.demand.revision!==s.revision)throw new Error("Сначала рассчитайте актуальную месячную историю");
        const ws=book.addWorksheet("XYZ и сезонность");
        ws.addRow(["Артикул","Магазин","XYZ","CV, %",...Array.from({length:12},(_,i)=>`Индекс ${i+1}`),"Методика/ограничение"]);
        for(const item of s.demand.result.products)ws.addRow([item.sku,item.store??"Вся выбранная сеть",item.xyz,item.cv,...(item.seasonality??Array(12).fill(null)),item.reason]);
        book.addWorksheet("Методика").addRows([[s.demand.result.model],["Месяцы",...s.demand.result.periods]]);
      } else if (input.kind === "quality") {
        if (!s.quality || s.quality.revision !== s.revision) throw new Error("Сначала выполните актуальную проверку данных");
        const report = s.quality.result;
        const ws = book.addWorksheet("Проверка данных");
        ws.addRow(["Файл", "Лист", "Строка", "Артикул", "Магазин", "Столбец", "Значение", "Проблема", "Описание"]);
        for (const issue of report.issues) ws.addRow([issue.file, issue.sheet, issue.row, issue.sku, issue.store, issue.field, issue.value, issue.kind, issue.detail]);
        const summary = book.addWorksheet("Контроль");
        summary.addRows([["Проверено строк", report.records], ["Всего замечаний", report.issueCount], ["Выгружено замечаний", report.issues.length],
          ["Отчёт ограничен", report.truncated ? "Да; повторите проверку после исправлений" : "Нет"], ["Исходные данные", "Не изменялись"]]);
      } else if (input.kind === "plan") {
        if (!s.plan || s.plan.revision !== s.revision)
          throw new Error("Сначала рассчитайте актуальный план");
        appendTradePlan(book,s.plan);
      } else {
        if (!s.analysis) throw new Error("Сначала рассчитайте аналитику");
        const ws = book.addWorksheet("Товары");
        ws.addRow([
          "Артикул",
          "Название",
          "Остаток",
          "Продажи",
          "ABC количества",
          "Дней запаса",
          "Спрос",
          "Рекомендация закупки",
          "Резерв", "Доступно", "Расчёт рекомендации",
          "Магазин", "Ожидаемые поступления", "Ожидается доступно", "Непокрытый дефицит",
          "Уже получено", "Просроченное поступление", "Поступление после горизонта",
        ]);
        const stores = book.addWorksheet("Магазины");
        const notes = book.addWorksheet("Методика");
        const purchase = book.addWorksheet("К закупке");
        const shortage = book.addWorksheet("Дефицит");
        const headers = ws.getRow(1).values;
        purchase.addRow(headers);
        shortage.addRow(headers);
        for (const p of s.analysis.products) {
          const row = [
            p.sku,
            p.name,
            p.stock,
            p.sales,
            p.abc,
            p.days,
            p.demand,
            p.purchase,
            p.reserve, p.available, p.explanation,
            p.store ?? "Вся выбранная сеть", p.incoming, p.projectedAvailable, p.uncovered,
            p.incomingReceived??0,p.incomingOverdue??0,p.incomingLater??0,
          ];
          ws.addRow(row);
          if (p.purchase !== null && p.purchase > 0) purchase.addRow(row);
          if (p.uncovered != null && p.uncovered > 0) shortage.addRow(row);
        }
        stores.addRow(["Магазин", "Остаток", "Продажи"]);
        for (const p of s.analysis.stores)
          stores.addRow([p.store, p.stock, p.sales]);
        notes.addRow([s.analysis.model]);
        notes.addRow(["Режим", s.analysis.scope === "store" ? "По каждому магазину" : "По всей выбранной сети"]);
        notes.addRow(["Охват", "Весь расчёт; поиск и фильтр окна не ограничивают экспорт. Рекомендации не создают складские документы."]);
        notes.addRow(["Без результата", "Пустые прогнозы/закупка/дефицит означают, что расчёт недоступен; это не нулевая потребность."]);
        for (const warning of s.analysis.warnings) notes.addRow([warning]);
      }
      for (const ws of book.worksheets) {
        ws.getRow(1).font = { bold: true };
        ws.views = [{ state: "frozen", ySplit: 1 }];
        ws.columns.forEach((c) => (c.width = 22));
      }
      await saveBook(ctx.file, book);
    }
    svc.ledger.audit("trade.export", s.id, {
      kind: input.kind,
      revision: s.revision,
    });
    return { saved: true };
  },
  tradeTemplates: (svc) =>
    svc.db
      .all<{ key: string; value: string }>(
        "SELECT key,value FROM settings WHERE key LIKE 'trade.recipe.%' ORDER BY storeflow_sortkey(key),key",
      )
      .flatMap((r) => {
        // Повреждённый или устаревший шаблон (например, из копии другой версии) не должен скрывать остальные.
        try {
          return [
            {
              name: r.key.slice(13),
              recipe: tradeRecipeSchema.parse(JSON.parse(r.value)),
            },
          ];
        } catch {
          return [];
        }
      }),
  tradeTemplateSave: (svc, input) => {
    svc.db.run(
      "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      key(input.name),
      JSON.stringify(input.recipe),
    );
    return true;
  },
  tradeTemplateDelete: (svc, input) => {
    svc.db.run("DELETE FROM settings WHERE key=?", key(input.name));
    return true;
  },
  tradeTemplateExport: async (svc, input, ctx) => {
    if (!ctx.file) return null;
    if (path.extname(ctx.file).toLowerCase() !== ".json")
      throw new Error("Для правил выберите JSON");
    for (const s of all(svc).values()) await assertTradeOutput(s, ctx.file);
    await svc.excel.assertWritable(ctx.file);
    // Старые «…<uuid>.tmp» от прерванной записи этого же файла (src/core/table/stale-temps.ts).
    await removeStaleSiblingTemps(ctx.file);
    const temp = `${ctx.file}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temp, JSON.stringify(input.recipe, null, 2), "utf8");
      await replaceFile(temp, ctx.file);
    } finally {
      await fs.rm(temp, { force: true });
    }
    return true;
  },
  tradeTemplateImport: async (_svc, _input, ctx) => {
    const file = ctx.files?.[0] ?? ctx.file;
    if (!file) return null;
    if ((await fs.stat(file)).size > 100_000)
      throw new Error("Файл правил превышает 100 КБ");
    return tradeRecipeSchema.parse(JSON.parse(await fs.readFile(file, "utf8")));
  },
};

/** Для модуля умных перемещений: те же сеансы и проверка выбранных листов. */
export { get as getTradeSession, selected as selectTradeTables };

/** Internal expiry checkpoint; preserves each session under its original authenticated owner. */
export async function rescueTrading(svc: Service, directory: string) {
  for (const s of all(svc).values()) {
    if (!s.tables.length) continue;
    const draft = s.recovery?.draft ?? tradeDraftSchema.parse({ selected: s.tables.map(t => t.id), table: s.tables[0].id, mapping: {}, rules: [allocationRuleSchema.parse({ name: "Восстановленная рабочая копия — проверьте правила" })], blankNumbers: "reject", scope: "network", excelVersion: "2007" });
    await writeTradeSession(s, draft, path.join(directory, `trade-${s.id}.sftsession`));
  }
}
