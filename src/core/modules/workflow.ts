import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { Handlers } from "./types.js";
import { workflowFile } from "../../shared/workflow.js";
import { capabilityOf } from "../../shared/permissions.js";

const MAX_IMPORT_BYTES = 1024 * 1024;

// Обработчики автоматизации. Папки и файлы выбирает только main (системные диалоги).
export const workflowHandlers: Handlers = {
  workflowList: (svc) => svc.workflow.list(),
  workflowSave: (svc, input) => svc.workflow.save(input.id, input.workflow),
  workflowToggle: (svc, input) => svc.workflow.toggle(input.id, input.enabled),
  workflowDelete: (svc, input) => {
    svc.workflow.delete(input.id);
    return null;
  },
  workflowRun: (svc, input) => svc.workflow.run(input.id),
  workflowRuns: (svc, input) => svc.workflow.runs(input),
  workflowRunDetail: (svc, input) => svc.workflow.detail(input.id),
  workflowApprove: (svc, input) => svc.workflow.approve(input.id),
  workflowReject: (svc, input) => svc.workflow.reject(input.id),
  workflowCancel: (svc, input) => svc.workflow.cancel(input.id),
  workflowFolderPick: (svc, _input, ctx) =>
    ctx.file ? svc.workflow.registerFolder(ctx.file) : null,
  workflowFolders: (svc) => svc.workflow.folders(),
  workflowExport: async (svc, input, ctx) => {
    if (!ctx.file) return null;
    const content = JSON.stringify(svc.workflow.exportFile(input.id), null, 2);
    const temp = ctx.file + "." + randomUUID() + ".tmp";
    try {
      await fs.writeFile(temp, content, "utf8");
      await fs.rename(temp, ctx.file);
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
    const required = capabilityOf("workflowSave", { workflow: imported.workflow })!;
    if (ctx.callerCapabilities && !ctx.callerCapabilities.includes(required))
      throw new Error("Недостаточно прав для этого действия");
    return svc.workflow.importFile(imported);
  },
  notifications: (svc, input) => svc.workflow.notifications(input),
  notificationsRead: (svc, input) => {
    svc.workflow.markRead(input.ids);
    return null;
  },
  automationStatus: (svc) => svc.workflow.status(),
};
