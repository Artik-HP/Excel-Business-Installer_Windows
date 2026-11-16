import ExcelJS from "exceljs";
import type { TradePlan } from "../../shared/trading.js";

/** The manual export and workflow use the same typed proposal report. */
export function appendTradePlan(book: ExcelJS.Workbook, plan: TradePlan) {
  const ws=book.addWorksheet("План перемещений");
  ws.addRow(["Артикул","Название","Источник","Назначение","Количество","Источник до","Источник после","Назначение до","Назначение после","Правило","Причина"]);
  for(const line of plan.lines) ws.addRow([line.sku,line.name,line.from,line.to,line.quantity,line.sourceBefore,line.sourceAfter,line.targetBefore,line.targetAfter,line.rule,line.reason]);
  const summary=book.addWorksheet("Контроль");
  summary.addRows([["Остаток до",plan.before],["Остаток после",plan.after],["Перемещается",plan.quantity],["Статус","Предложение; складские проводки не выполнены"]]);
  for(const warning of plan.warnings) summary.addRow(["Предупреждение",warning]);
}
