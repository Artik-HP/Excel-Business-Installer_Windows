import type { Handlers } from "./types.js";
import { systemHandlers } from "./system.js";
import { tableHandlers } from "./table.js";
import { transferHandlers } from "./transfer.js";
import { stockHandlers } from "./stock.js";
import { purchasingHandlers } from "./purchasing.js";
import { pricelistHandlers } from "./pricelist.js";
import { analysisHandlers } from "./analysis.js";
import { documentHandlers } from "./documents.js";

// Реестр обработчиков модулей. Каждый этап добавляет сюда свой модуль.
export const moduleHandlers: Handlers = {
  ...systemHandlers,
  ...tableHandlers,
  ...transferHandlers,
  ...stockHandlers,
  ...purchasingHandlers,
  ...pricelistHandlers,
  ...analysisHandlers,
  ...documentHandlers,
};
export type { Ctx, Handlers } from "./types.js";
