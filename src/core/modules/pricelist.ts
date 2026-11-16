import type { Handlers } from "./types.js";

// Обработчики модуля прайс-листов. Правила — в core/pricelist.ts и core/markup.ts.
export const pricelistHandlers: Handlers = {
  rates: (svc) => svc.pricelists.rates(),
  rateSave: (svc, input) => svc.pricelists.saveRate(input),
  rateDelete: (svc, input) =>
    svc.pricelists.deleteRate(input.currency, input.day),
  markups: (svc) => svc.pricelists.markups(),
  markupSave: (svc, input) => svc.pricelists.saveMarkup(input),
  markupDelete: (svc, input) => svc.pricelists.deleteMarkup(input.id),
  pricelistProfile: (svc, input) => svc.pricelists.profile(input.supplier),
  pricelistAnalyze: (svc, input) => {
    const { file, sheet } = svc.excel.getSheet(input.token, input.sheet);
    return svc.pricelists.analyze(input, sheet, file.fileName);
  },
  pricelistRows: (svc, input) =>
    svc.pricelists.page(
      input.id,
      input.tab,
      input.search,
      input.offset,
      input.limit,
    ),
  pricelistDecide: (svc, input) => svc.pricelists.decide(input.id, input.rows),
  pricelistApply: (svc, input) =>
    svc.pricelists.apply(input.id, input.saveProfile),
  pricelistClose: (svc, input) => svc.pricelists.close(input.id),
  pricelistExport: async (svc, input, ctx) => {
    if (!ctx.file) return null;
    const table = svc.pricelists.exportTable(input.id, input.tab);
    await svc.excel.write(ctx.file, table.headers, table.rows);
    return ctx.file;
  },
  pricelistRuns: (svc, input) => svc.pricelists.runs(input.limit),
  pricelistRollback: (svc, input) => svc.pricelists.rollback(input.id),
};
