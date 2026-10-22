import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import type { Handlers } from "./types.js";
import type { Service } from "../service.js";
import { tradeRecipeSchema } from "../../shared/trading.js";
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

const sessions = new WeakMap<object, Map<string, TradeSession>>();
function all(svc: Service) {
  let map = sessions.get(svc.db);
  if (!map) sessions.set(svc.db, (map = new Map()));
  return map;
}
function get(svc: Service, id: string) {
  const s = all(svc).get(id);
  if (!s) throw new Error("Сеанс закрыт: откройте торговые файлы заново");
  return s;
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
  tradeCompatibility: (svc, input) => inspectTradeCompatibility(get(svc, input.session), input.version, input.table),
  tradeOpen: async (svc, _input, ctx) => {
    if (!ctx.files?.length) return null;
    const session = await openTradeFiles(ctx.files);
    const map = all(svc);
    if (map.size >= 2) map.delete(map.keys().next().value!);
    map.set(session.id, session);
    return tradeView(session);
  },
  tradeClose: (svc, input) => {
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
    const s = get(svc, input.session);
    await assertTradeOutput(s, ctx.file);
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
      if (input.kind === "quality") {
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
        const ws = book.addWorksheet("План перемещений");
        ws.addRow([
          "Артикул",
          "Название",
          "Источник",
          "Назначение",
          "Количество",
          "Источник до",
          "Источник после",
          "Назначение до",
          "Назначение после",
          "Правило",
          "Причина",
        ]);
        for (const line of s.plan.lines)
          ws.addRow([
            line.sku,
            line.name,
            line.from,
            line.to,
            line.quantity,
            line.sourceBefore,
            line.sourceAfter,
            line.targetBefore,
            line.targetAfter,
            line.rule,
            line.reason,
          ]);
        const summary = book.addWorksheet("Контроль");
        summary.addRows([
          ["Остаток до", s.plan.before],
          ["Остаток после", s.plan.after],
          ["Перемещается", s.plan.quantity],
          ["Статус", "Предложение; складские проводки не выполнены"],
        ]);
        for (const warning of s.plan.warnings)
          summary.addRow(["Предупреждение", warning]);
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
      await fs.rename(temp, ctx.file);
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
