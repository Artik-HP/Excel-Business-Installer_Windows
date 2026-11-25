import { z } from "zod";

export const TRIAL_MS = 72 * 60 * 60 * 1000;
export const licenseActions = {
  licenseStatus: z.object({}).strict(),
  licenseStart: z.object({}).strict(),
  licenseActivate: z.object({ code: z.string().trim().min(1).max(12000) }).strict(),
  licenseActivateOnline: z.object({ key: z.string().trim().regex(/^SFK-[A-Za-z0-9_-]{43}$/) }).strict(),
  licenseRefresh: z.object({}).strict(),
  licenseDeactivate: z.object({ confirm: z.literal(true) }).strict(),
  licenseDraftSave: z.object({ fields: z.array(z.object({ id: z.string().max(300), value: z.string().max(100000) }).strict()).max(500), section: z.string().max(200) }).strict(),
  licenseRescue: z.object({}).strict(),
  /** Trusted main/worker channel only; never accepted from renderer. */
  licenseCheck: z.object({ action: z.string().max(100), input: z.unknown().optional() }).strict(),
};
export type LicenseStatus = {
  deviceId?: string | null;
  status: "trial" | "activated" | "expired" | "review" | "firstRun";
  writable: boolean;
  startedAt: string | null;
  endsAt: string | null;
  remainingMs: number;
  owner: string | null;
  message: string;
  keyConfigured: boolean;
  verification: boolean;
  serverConfigured?: boolean;
  plan?: string;
  seats?: number;
  features?: string[];
  licenseId?: string;
  activatedAt?: string;
  leaseUntil?: string;
  maxVersion?: string | null;
  recovery?: { directory: string; errors: string[] };
};

/** Explicit read/recovery exceptions. Unknown/new actions fail closed after expiry. */
export const licenseReadActions: ReadonlySet<string> = new Set([
  "attention", "productStory", "insightDocument", "catalogQuality", "catalogQualityExport", "purchasePlanCompare",
  "licenseStatus", "licenseStart", "licenseActivate", "licenseActivateOnline", "licenseRefresh", "licenseDeactivate", "licenseCheck", "licenseDraftSave", "licenseRescue",
  "session", "login", "logout", "userRecover", "userList", "cancel", "backgroundQuit", "backgroundStatus",
  "manualOpen", "preferences", "snapshot", "productSearch", "lines", "availability", "reservations", "stockMovements", "productSuppliers", "priceHistory", "lotBalances", "lotMovements",
  "dbInfo", "integrityCheck", "backups", "backup", "export", "textWriteOptions", "authAudit", "telegramRead",
  "excelOpen", "excelOpenPath", "excelReopen", "excelRows", "excelValidate", "excelStockReviewRows", "excelCheck", "excelExport", "excelExportBook",
  "transferOpen", "transferReopen", "transferClose", "transferSuggest", "transferPlan", "transferRuns", "transferRunLog", "transferTemplates", "transferReport",
  "tradeOpen", "tradeClose", "tradeSessionOpen", "tradeSessionSave", "tradeSessionSource", "tradeSessionCompare", "tradeExport", "tradeQuality", "tradeCompatibility", "tradeTemplates", "tradeTemplateExport", "tradeRecoveryList", "tradeRecoveryWrite", "tradeRecoveryRestore",
  "stockCountPreview", "stockCountExport", "stockCountSheet", "tradeTransferList", "tradeTransferPreview", "bulkTransferItems", "bulkTransferPreview", "bulkTransferSelect", "smartMoveCatalog", "smartMovePreview", "smartMoveRuns", "smartMoveRevertPreview", "smartMoveTemplates", "smartMoveSchemas", "smartMoveTableCatalog", "smartMoveParseText",
  "purchasePlan", "purchases", "purchase", "purchaseExport", "purchaseReconcile", "priceCompare", "rates", "markups", "pricelistProfile", "pricelistRows", "pricelistClose", "pricelistExport", "pricelistRuns",
  "kpiCompare", "storeCompare", "abcXyz", "turnover", "deadStock", "lowMargin", "heatmap", "financial", "reportCatalog", "reportRun", "reportViews", "reportExport",
  "companyGet", "docBuild", "docHtml", "docPdf", "docXlsx", "docJournal", "docSources",
  "workflowList", "workflowRuns", "workflowRunDetail", "workflowFolders", "workflowExport", "notifications", "notificationsRead", "automationStatus", "workflowCancel",
  "integrations", "integrationUsage", "connectionList", "connectionSyncList", "assistantHistory", "assistantStatus", "assistantCopy", "assistantEditReview",
  "connectorList", "connectorDisconnect", "backupCenterList", "backupCenterCreate", "backupCenterVerify", "backupCenterPreview",
  "updateCheck", "updateDownload", "updateInstall", "diagnosticsExport",
  "excelFormulaCheck", "excelFormulaPrompt", "excelFormulaExport", "excelFormulaCopy", "filePreflight",
]);
export function allowedWithoutLicense(action: string, input: unknown = {}): boolean {
  if (action === "backupCenterPolicy") return !(input as { policy?: unknown } | null)?.policy;
  // Turning background off must always remain possible.
  if (action === "backgroundSet") return (input as { enabled?: unknown } | null)?.enabled === false;
  if (action === "tradeSessionSave") return (input as { saveAs?: unknown } | null)?.saveAs === true;
  if (action === "excelExport") { const p = input as { deduplicate?: unknown; pricePercent?: unknown } | null; return !p?.deduplicate && !p?.pricePercent; }
  return licenseReadActions.has(action);
}
