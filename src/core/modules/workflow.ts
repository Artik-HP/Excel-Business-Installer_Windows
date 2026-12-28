import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { Handlers } from "./types.js";
import { workflowFile } from "../../shared/workflow.js";
import { capabilityOf } from "../../shared/permissions.js";
import {hasTradeStep} from "../workflow/trade.js";
import type {Ctx} from "./types.js";
import type {Service} from "../service.js";
import { replaceFile } from "../atomic-file.js";

const MAX_IMPORT_BYTES = 1024 * 1024;
const tradeAllowed=(svc:Service,ctx:Ctx)=>Boolean(svc.tradeWorkflowAuthority.allowed&&ctx.callerPrincipal&&ctx.callerPrincipal===svc.tradeWorkflowAuthority.principal&&ctx.authorityEpoch===svc.tradeWorkflowAuthority.epoch&&ctx.callerCapabilities?.includes("automation")&&ctx.callerCapabilities.includes("data"));
const requireTrade=(svc:Service,ctx:Ctx)=>{if(!tradeAllowed(svc,ctx))throw new Error("Недостаточно прав для этого действия");};
const check=(svc:Service,ctx:Ctx,id:string,run=false)=>{if(svc.workflow.isTrade(id,run))requireTrade(svc,ctx);};

// Обработчики автоматизации. Папки и файлы выбирает только main (системные диалоги).
export const workflowHandlers: Handlers = {
  workflowList: (svc,_input,ctx) => svc.workflow.list().filter(w=>!hasTradeStep(w.def)||tradeAllowed(svc,ctx)),
  workflowSave: (svc, input,ctx) => {if(input.id)check(svc,ctx,input.id);if(hasTradeStep(input.workflow))requireTrade(svc,ctx);return svc.workflow.save(input.id, input.workflow);},
  workflowToggle: (svc, input,ctx) => {check(svc,ctx,input.id);return svc.workflow.toggle(input.id, input.enabled);},
  workflowDelete: (svc, input,ctx) => {
    check(svc,ctx,input.id);
    svc.workflow.delete(input.id);
    return null;
  },
  workflowRun: (svc, input,ctx) => {check(svc,ctx,input.id);return svc.workflow.run(input.id);},
  workflowRunFile:(svc,input,ctx)=>{requireTrade(svc,ctx);return ctx.file?svc.workflow.runFile(input.id,ctx.file):null;},
  workflowRetryTrade:(svc,input,ctx)=>{requireTrade(svc,ctx);return svc.workflow.retryTrade(input.id);},
  workflowRuns: (svc, input,ctx) => svc.workflow.runs(input).filter(r=>!svc.workflow.isTrade(r.id,true)||tradeAllowed(svc,ctx)),
  workflowRunDetail: (svc, input,ctx) => {check(svc,ctx,input.id,true);return svc.workflow.detail(input.id);},
  workflowApprove: (svc, input,ctx) => {check(svc,ctx,input.id,true);return svc.workflow.approve(input.id);},
  workflowReject: (svc, input,ctx) => {check(svc,ctx,input.id,true);return svc.workflow.reject(input.id);},
  workflowCancel: (svc, input,ctx) => {check(svc,ctx,input.id,true);return svc.workflow.cancel(input.id);},
  workflowFolderPick: (svc, _input, ctx) =>
    ctx.file ? svc.workflow.registerFolder(ctx.file) : null,
  workflowFolders: (svc) => svc.workflow.folders(),
  workflowExport: async (svc, input, ctx) => {
    check(svc,ctx,input.id);
    if (!ctx.file) return null;
    const content = JSON.stringify(svc.workflow.exportFile(input.id), null, 2);
    const temp = ctx.file + "." + randomUUID() + ".tmp";
    try {
      await fs.writeFile(temp, content, "utf8");
      await replaceFile(temp, ctx.file);
    } finally {
      await fs.rm(temp, { force: true });
    }
    return ctx.file;
  },
  workflowImport: async (svc, _input, ctx) => {
    if (!ctx.file) return null;
    const stat = await fs.stat(ctx.file);
    if (stat.size > MAX_IMPORT_BYTES)
      throw new Error("Файл сценария слишком большой");
    let content: unknown;
    try {
      content = JSON.parse(await fs.readFile(ctx.file, "utf8"));
    } catch {
      throw new Error("Файл не похож на сценарий StoreFlow");
    }
    // Inspect the exact parsed content that will be imported. Checking the empty
    // IPC input alone misses cloudSync steps embedded in the selected file.
    const imported = workflowFile.parse(content);
    if(hasTradeStep(imported.workflow))requireTrade(svc,ctx);
    const required = capabilityOf("workflowSave", { workflow: imported.workflow })!;
    if (ctx.callerCapabilities && !ctx.callerCapabilities.includes(required))
      throw new Error("Недостаточно прав для этого действия");
    return svc.workflow.importFile(imported);
  },
  notifications: (svc, input,ctx) => svc.workflow.notifications(input).filter(n=>!n.run||!svc.workflow.isTrade(n.run,true)||tradeAllowed(svc,ctx)),
  notificationsRead: (svc, input,ctx) => {
    if(tradeAllowed(svc,ctx))svc.workflow.markRead(input.ids);else svc.workflow.markNonTradeRead(input.ids);
    return null;
  },
  automationStatus: (svc) => svc.workflow.status(),
};
