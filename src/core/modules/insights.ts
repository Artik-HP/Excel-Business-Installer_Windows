import { Database, assertDocumentOutput } from "../database.js";
import { attention, productStory, catalogQuality, requireInsight } from "../insights.js";
import type { Handlers } from "./types.js";

export const insightsHandlers: Handlers = {
  insightDocument:(svc,input,ctx)=> { requireInsight(ctx.callerCapabilities,"read"); return svc.db.readSnapshot(()=>({document:svc.ledger.document(input.id),lines:svc.ledger.lines(input.id)})); },
  attention: (svc,input,ctx) => attention(svc.db,input,ctx.callerCapabilities),
  productStory: (svc,input,ctx) => productStory(svc.db,input,ctx.callerCapabilities),
  catalogQuality: (svc,input,ctx) => {
    requireInsight(ctx.callerCapabilities,"admin");
    const revision = svc.db.revision;
    const integrity = Database.diagnose(svc.db.file,true);
    const quality = catalogQuality(svc.db,input.limit,ctx.callerCapabilities);
    if (revision !== quality.revision) throw new Error("Данные изменились во время проверки. Повторите проверку.");
    return {...quality,integrity};
  },
  catalogQualityExport: async (svc,_input,ctx) => {
    requireInsight(ctx.callerCapabilities,"admin");
    requireInsight(ctx.callerCapabilities,"reports");
    if (!ctx.file) return null;
    assertDocumentOutput(ctx.file,svc.directory,".xlsx");
    const q = catalogQuality(svc.db,1,ctx.callerCapabilities);
    // Deliberately exports the visible rule summary only, without catalogue rows or personal data.
    await svc.excel.write(ctx.file,["Правило","Статус","Проверено применимых","Предупреждений","Время проверки"],q.rules.map(r=>[r.id,r.status,r.applicable,r.count,q.checkedAt]));
    return ctx.file;
  },
};
