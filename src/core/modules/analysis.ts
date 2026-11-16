import type { Handlers } from "./types.js";
import { reportCatalog } from "../reportbuilder.js";
import { storeCompare } from "../store-compare.js";
import { reportLabels } from "../../shared/reportlabels.js";

// Обработчики аналитики и конструктора отчётов (только чтение, кроме сохранения представлений).
export const analysisHandlers: Handlers = {
  kpiCompare: (svc, input) => svc.analysis.compare(input),
  storeCompare: (svc, input) => storeCompare(svc, input),
  abcXyz: (svc, input) => svc.analysis.abcXyz(input),
  turnover: (svc, input) => svc.analysis.turnover(input),
  deadStock: (svc, input) => svc.analysis.deadStock(input),
  lowMargin: (svc, input) => svc.analysis.lowMargin(input),
  heatmap: (svc, input) => svc.analysis.heatmap(input),
  financial: (svc, input) => svc.analysis.financial(input),
  reportCatalog: () => reportCatalog(),
  reportRun: (svc, input) => svc.reports.run(input.definition),
  reportViews: (svc) => svc.reports.views(),
  reportViewSave: (svc, input) =>
    svc.reports.saveView(input.id, input.name, input.definition),
  reportViewDelete: (svc, input) => svc.reports.deleteView(input.id),
  reportExport: async (svc, input, ctx) => {
    if (!ctx.file) return null;
    const result = svc.reports.run(input.definition);
    const language = svc.db.one<{ value: string }>("SELECT value FROM settings WHERE key='language'")?.value;
    const labels = reportLabels[language === "uk" || language === "en" ? language : "ru"];
    const grouped = result.definition.groupBy.length > 0;
    // Без группировок отчёт — одна строка итогов: отдельную строку «Итого» не дублируем.
    const table = grouped ? [...result.rows, result.totals] : result.rows;
    const rows = table.map((row, r) =>
      row.map((v, i) => {
        const kind = result.columns[i].kind;
        if (kind === "dim")
          return grouped && r === result.rows.length
            ? i === 0
              ? result.truncated ? labels.rbTotalAll : labels.rbTotal
              : ""
            : (v ?? "");
        if (v === null) return "";
        if (typeof v !== "number") return v;
        return kind === "money" || kind === "percent"
          ? v / 100
          : kind === "qty"
            ? v / 1000
            : v;
      }),
    );
    await svc.excel.write(
      ctx.file,
      result.columns.map(c => (labels as Record<string, string>)[`${c.kind === "dim" ? "rbDim" : "rbM"}_${c.key}`] ?? c.label),
      rows,
    );
    return ctx.file;
  },
};
