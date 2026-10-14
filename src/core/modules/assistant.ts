import type { Handlers } from "./types.js";

// Обработчики помощника: план только читает данные; файл и черновики — отдельные действия.
export const assistantHandlers: Handlers = {
  assistantPlan: (svc, input) => svc.assistant.plan(input),
  assistantExport: async (svc, input, ctx) => {
    if (!ctx.file) return null;
    const table = svc.assistant.exportTable(input.intent);
    await svc.excel.write(ctx.file, table.headers, table.rows);
    return ctx.file;
  },
  assistantApply: (svc, input) => svc.assistant.apply(input.intent),
};
