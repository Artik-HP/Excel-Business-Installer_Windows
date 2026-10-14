import type { Handlers } from "./types.js";

export const tableHandlers: Handlers = {
  excelReopen: async (svc, input) => {
    const entry = svc.excel.files.get(input.token);
    if (!entry) throw new Error("Выберите файл повторно");
    const preview = await svc.excel.open(entry.source, input.token, {
      encoding: input.encoding,
      delimiter: input.delimiter,
    });
    svc.excel.files.delete(input.token);
    return preview;
  },
  // Путь уже проверен в main; без него (прямой вызов) действие ничего не делает.
  excelOpenPath: (svc, _input, ctx) =>
    ctx.file ? svc.excel.open(ctx.file) : null,
};
