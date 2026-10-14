import type { Handlers } from "./types.js";
import { systemHandlers } from "./system.js";
import { tableHandlers } from "./table.js";
import { transferHandlers } from "./transfer.js";
import { stockHandlers } from "./stock.js";

// Реестр обработчиков модулей. Каждый этап добавляет сюда свой модуль.
export const moduleHandlers: Handlers = {
  ...systemHandlers,
  ...tableHandlers,
  ...transferHandlers,
  ...stockHandlers,
};
export type { Ctx, Handlers } from "./types.js";
