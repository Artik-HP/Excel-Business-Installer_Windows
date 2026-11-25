import type { Handlers } from "./types.js";
import { writeModelXlsx } from "../documents/xlsx.js";

// Обработчики печатных документов. docPdf здесь нет: Chromium печатает страницу в main.
export const documentHandlers: Handlers = {
  companyGet: (svc) => svc.documents.company(),
  companySave: (svc, input) => svc.documents.saveCompany(input),
  companyLogo: (svc, _input, ctx) =>
    ctx.file ? svc.documents.setLogo(ctx.file) : null,
  companyLogoClear: (svc) => svc.documents.clearLogo(),
  docBuild: (svc, input) =>
    svc.documents.build(input.source, input.lang, { preview: true }),
  docCreate: (svc, input) => svc.documents.create(input.source, input.lang),
  docJournal: (svc, input) => svc.documents.journal(input),
  docCancel: (svc, input) => svc.documents.cancel(input.id),
  docSources: (svc, input) => svc.documents.sources(input),
  docHtml: (svc, input) =>
    svc.documents.build(input.source, input.lang, { final: true }),
  docXlsx: async (svc, input, ctx) => {
    if (!ctx.file) return null;
    const built = svc.documents.build(input.source, input.lang, {
      final: true,
    });
    await svc.excel.assertWritable(ctx.file);
    await writeModelXlsx(built.model, ctx.file, svc.directory);
    return ctx.file;
  },
};
