import type { Handlers } from "./types.js";
import { getTradeSession, selectTradeTables } from "./trading.js";
import {
  backupBeforeRun,
  deleteSmartMoveTemplate,
  languageOf,
  listSmartMoveRuns,
  listSmartMoveTemplates,
  postSmartMove,
  previewRevert,
  previewSmartMove,
  revertSmartMove,
  saveSmartMoveTemplate,
  smartMoveCatalog,
} from "../smart-move/index.js";
import { planSmartMove } from "../smart-move/engine.js";
import { periodBounds } from "../smart-move/ledger-source.js";
import { applyToTables, buildTableDataset, toTradePlan } from "../smart-move/table-source.js";
import { deleteSchema, listSchemas, saveSchema, suggestMapping } from "../smart-move/schemas.js";
import { presetNames, type SmartMoveTableCatalog, type SmartMoveTablePlan } from "../../shared/smart-move.js";

// Умные перемещения (5.0). Запись требует права stock независимо от того, откуда пришёл вызов.
const allow = (ctx: { callerCapabilities?: readonly string[] }) => {
  if (ctx.callerCapabilities && !ctx.callerCapabilities.includes("stock"))
    throw new Error("Недостаточно прав для этого действия");
};

export const smartMoveHandlers: Handlers = {
  smartMoveCatalog: (svc) => smartMoveCatalog(svc),
  smartMovePreview: (svc, input) => previewSmartMove(svc, input.spec),
  smartMovePost: async (svc, input, ctx) => {
    allow(ctx);
    await backupBeforeRun(svc, input.id, input.spec);
    return postSmartMove(svc, input);
  },
  smartMoveRuns: (svc, input) => listSmartMoveRuns(svc, input.limit),
  smartMoveRevertPreview: (svc, input) => previewRevert(svc, input.run),
  smartMoveRevert: (svc, input, ctx) => {
    allow(ctx);
    return revertSmartMove(svc, input.run);
  },
  smartMoveParseText: (svc, input) => svc.assistant.parseSmartText(input.text),
  smartMoveTemplates: (svc) => listSmartMoveTemplates(svc),
  smartMoveTemplateSave: (svc, input, ctx) => {
    allow(ctx);
    return saveSmartMoveTemplate(svc, input.name, input.spec);
  },
  smartMoveTemplateDelete: (svc, input, ctx) => {
    allow(ctx);
    return deleteSmartMoveTemplate(svc, input.name);
  },

  // ---- Excel-таблицы торгового сеанса ----
  smartMoveTablePlan: (svc, input): SmartMoveTablePlan => {
    const s = getTradeSession(svc, input.session);
    s.plan = undefined;
    s.proposed = undefined;
    const tables = selectTradeTables(s, input.tables);
    const lang = languageOf(svc);
    const build = buildTableDataset(tables, input.mapping, {
      blank: input.blankNumbers,
      lang,
      periodDays: periodBounds(input.spec.period, new Date()).days,
    });
    const plan = planSmartMove(build.dataset, input.spec, { lang });
    let tradePlan: string | null = null;
    if (plan.ok && plan.lines.length) {
      const trade = toTradePlan(plan, input.spec, s.revision, build, lang);
      s.plan = trade;
      s.proposed = applyToTables(tables, build, plan);
      tradePlan = trade.id;
    }
    return { ...plan, tradePlan, excluded: build.excluded };
  },
  smartMoveTableCatalog: (svc, input): SmartMoveTableCatalog => {
    const s = getTradeSession(svc, input.session);
    const tables = selectTradeTables(s, input.tables);
    const build = buildTableDataset(tables, input.mapping, {
      blank: input.blankNumbers,
      lang: languageOf(svc),
    });
    const category = input.mapping.category;
    const categories = category
      ? [...new Set(build.dataset.rows.map((r) => String(r.cells[category] ?? "").trim()).filter(Boolean))].sort()
      : [];
    return {
      stores: build.dataset.stores.map((x) => ({ id: x.key, name: x.name, active: true })),
      categories,
      suppliers: [],
      brands: [],
      fields: build.dataset.columns,
      presets: presetNames,
      quality: {
        rows: build.dataset.rows.length,
        problems: build.dataset.problems ?? [],
        warnings: build.dataset.warnings ?? [],
        excluded: build.excluded,
      },
    };
  },
  smartMoveTableSuggest: (svc, input) => {
    const s = getTradeSession(svc, input.session);
    const table = s.tables.find((x) => x.id === input.table);
    if (!table) throw new Error("Выбранный лист не найден");
    return suggestMapping(svc, table.headers.filter(Boolean));
  },
  smartMoveSchemas: (svc) => listSchemas(svc),
  smartMoveSchemaSave: (svc, input) => saveSchema(svc, input.name, input.headers, input.mapping),
  smartMoveSchemaDelete: (svc, input) => deleteSchema(svc, input.name),
};
