import type { Handlers } from "./types.js";
import { systemHandlers } from "./system.js";
import { tableHandlers } from "./table.js";
import { tradingHandlers } from "./trading.js";
import { formulaHandlers } from "./formulas.js";
import { transferHandlers } from "./transfer.js";
import { stockHandlers } from "./stock.js";
import { smartMoveHandlers } from "./smart-move.js";
import { purchasingHandlers } from "./purchasing.js";
import { pricelistHandlers } from "./pricelist.js";
import { analysisHandlers } from "./analysis.js";
import { documentHandlers } from "./documents.js";
import { workflowHandlers } from "./workflow.js";
import { assistantHandlers } from "./assistant.js";
import { authHandlers } from "./auth.js";
import { insightsHandlers } from "./insights.js";

// Реестр обработчиков модулей. Каждый этап добавляет сюда свой модуль.
export const moduleHandlers: Handlers = {
  ...systemHandlers,
  ...tableHandlers,
  ...tradingHandlers,
  ...formulaHandlers,
  ...transferHandlers,
  ...stockHandlers,
  ...smartMoveHandlers,
  ...purchasingHandlers,
  ...pricelistHandlers,
  ...analysisHandlers,
  ...documentHandlers,
  ...workflowHandlers,
  ...assistantHandlers,
  ...authHandlers,
  ...insightsHandlers,
};
export type { Ctx, Handlers } from "./types.js";
