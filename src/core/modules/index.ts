import type { Handlers } from "./types.js";
import { systemHandlers } from "./system.js";

// Реестр обработчиков модулей. Каждый этап добавляет сюда свой модуль.
export const moduleHandlers: Handlers = {
  ...systemHandlers,
};
export type { Ctx, Handlers } from "./types.js";
