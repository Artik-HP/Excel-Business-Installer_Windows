import type { Action } from "./contracts.js";

// Роли и права. Пока в программе нет пользователей, защита выключена и разрешено всё (как раньше).
// Когда создан владелец, каждое действие из окна проверяет main: без входа доступны только
// «публичные» действия, дальше — права роли. Скрытие разделов в окне — удобство, а не защита.
export const roles = ["owner", "manager", "seller", "viewer"] as const;
export type Role = (typeof roles)[number];

export const capabilities = [
  /** Просмотр каталога, остатков, продаж, истории. */
  "read",
  /** Продажи, возвраты, резервы. */
  "sell",
  /** Приход, списание, инвентаризация, перемещения. */
  "stock",
  /** Карточки товаров, точек, поставщиков, массовое изменение цен. */
  "catalog",
  "purchasing",
  "pricelists",
  /** Excel, конструктор переноса и импорт данных. */
  "data",
  /** Аналитика, отчёты и их экспорт. */
  "reports",
  "documents",
  "automation",
  "assistant",
  /** Настройки, резервные копии, реквизиты компании. */
  "admin",
  /** Восстановление из копии, демо-режим. */
  "danger",
  /** Токены и подключения к внешним сервисам. */
  "integrations",
  /** Пользователи и их права. */
  "users",
] as const;
export type Capability = (typeof capabilities)[number];

const all = capabilities;
export const roleCapabilities: Record<Role, readonly Capability[]> = {
  owner: all,
  manager: [
    "read",
    "sell",
    "stock",
    "catalog",
    "purchasing",
    "pricelists",
    "data",
    "reports",
    "documents",
    "automation",
    "assistant",
    "admin",
  ],
  seller: ["read", "sell", "documents"],
  viewer: ["read", "reports", "documents", "assistant"],
};
export const can = (role: Role, capability: Capability) =>
  roleCapabilities[role].includes(capability);

/** Действия без входа: проверка состояния защиты, вход, выход и восстановление доступа. */
export const publicActions = [
  "licenseStatus", "licenseActivate", "licenseActivateOnline", "licenseRefresh",
  "session",
  "login",
  "logout",
  "userRecover",
] as const satisfies readonly Action[];
/** Только для main: окно вызвать их не может. */
export const internalActions = [
  "licenseCheck", "licenseStart",
  "assistantRemember",
  "assistantEditPreview",
  "telegramRead",
  "authAudit",
  // параметры записи CSV для загрузки из облака, которую выполняет main (D-9, проход 2 от 19.10.2026)
  "textWriteOptions",
] as const satisfies readonly Action[];

export const actionGroups: Record<Capability, readonly Action[]> = {
  read: [
    "filePreflight",
    "licenseDraftSave",
    "lotBalances",
    "lotMovements",
    "snapshot",
    "productSearch",
    "lines",
    "cancel",
    "availability",
    "attention",
    "productStory",
    "insightDocument",
    "reservations",
    "stockMovements",
    "productSuppliers",
    "priceHistory",
    "preferences",
    "manualOpen",
  ],
  sell: [
    "returnSale",
    "reservationCreate",
    "reservationRelease",
    // выдача и отмена нумерованных документов меняет журнал: это не просмотр
    "docCreate",
    "docCancel",
  ],
  stock: ["stockCountPreview", "stockCountPost", "stockCountExport", "stockCountSheet", "receiveTransfer", "tradeTransferPreview", "tradeTransferCreate", "tradeTransferList", "tradeTransferPost", "tradeTransferCancel", "bulkTransferItems", "bulkTransferPreview", "bulkTransferPost", "bulkTransferSelect", "smartMoveCatalog", "smartMovePreview", "smartMovePost", "smartMoveRuns", "smartMoveRevertPreview", "smartMoveRevert", "smartMoveTemplates", "smartMoveTemplateSave", "smartMoveTemplateDelete", "smartMoveParseText"],
  catalog: [
    "productSave",
    "bulkPrice",
    "storeSave",
    "supplierSave",
    "productSupplierSave",
    "productSupplierDelete",
  ],
  purchasing: [
    "purchasePlan",
    "purchasePlanCompare",
    "purchasePlanCreate",
    "purchases",
    "purchase",
    "purchaseSave",
    "purchaseApprove",
    "purchaseReopen",
    "purchaseSend",
    "purchaseReceive",
    "purchaseCancel",
    "purchaseClose",
    "purchaseDelete",
    "purchaseExport",
    "purchaseReconcile",
    "priceCompare",
    "assistantApply",
  ],
  pricelists: [
    "rates",
    "rateSave",
    "rateDelete",
    "markups",
    "markupSave",
    "markupDelete",
    "pricelistProfile",
    "pricelistAnalyze",
    "pricelistRows",
    "pricelistDecide",
    "pricelistApply",
    "pricelistClose",
    "pricelistExport",
    "pricelistRuns",
    "pricelistRollback",
  ],
  data: [
    "licenseRescue",
    // Умные перемещения по Excel-таблицам работают с сеансом торгового модуля, поэтому нужны права на данные
    "smartMoveTablePlan", "smartMoveTableCatalog", "smartMoveTableSuggest", "smartMoveSchemas", "smartMoveSchemaSave", "smartMoveSchemaDelete",
    "tradeDemand",
    "tradeRecoveryList", "tradeRecoveryWrite", "tradeRecoveryRestore", "tradeRecoveryDelete", "tradeRecoveryDiscard",
    "tradeSessionOpen", "tradeSessionSave", "tradeSessionSource", "tradeSessionCompare",
    "excelFormulaCopy",
    "tradeCompatibility",
    "excelFormulaCheck", "excelFormulaPrompt", "excelFormulaProviderOpen", "excelFormulaExport",
    "tradeQuality", "tradeExcludeRows",
    "tradeOpen", "tradeClose", "tradeConfigure", "tradeColumn", "tradePlan", "tradeApply", "tradeUndo", "tradeExport", "tradeAnalyze", "tradeTemplates", "tradeTemplateSave", "tradeTemplateDelete", "tradeTemplateExport", "tradeTemplateImport",
    "excelEditRange", "excelSheet", "excelExportBook",
    "excelOpen",
    "excelEdit",
    "excelRows",
    "excelAppend",
    "excelExport",
    "excelCombine",
    "excelValidate",
    "excelStockReviewRows",
    "excelCommit",
    "excelSave",
    "excelReopen",
    "excelOpenPath",
    "excelClean",
    "excelCheck",
    "excelUndo",
    "excelRedo",
    "excelDeleteRows",
    "templateSave",
    "transferOpen",
    "transferReopen",
    "transferClose",
    "transferSuggest",
    "transferPlan",
    "transferRun",
    "transferRuns",
    "transferRunLog",
    "transferRollback",
    "transferReport",
    "transferTemplates",
    "transferTemplateSave",
    "transferTemplateDelete",
  ],
  reports: [
    "export",
    "assistant",
    "kpiCompare",
    "storeCompare",
    "abcXyz",
    "turnover",
    "deadStock",
    "lowMargin",
    "heatmap",
    "financial",
    "reportCatalog",
    "reportRun",
    "reportViews",
    "reportExport",
  ],
  documents: [
    "companyGet",
    "docBuild",
    "docJournal",
    "docSources",
    "docHtml",
    "docXlsx",
    "docPdf",
  ],
  automation: [
    "connectionSyncList",
    "workflowList",
    "workflowSave",
    "workflowToggle",
    "workflowDelete",
    "workflowRun",
    "workflowRunFile",
    "workflowRetryTrade",
    "workflowRuns",
    "workflowRunDetail",
    "workflowApprove",
    "workflowReject",
    "workflowCancel",
    "workflowFolderPick",
    "workflowFolders",
    "workflowExport",
    "workflowImport",
    "notifications",
    "notificationsRead",
    "automationStatus",
  ],
  assistant: ["assistantPlan", "assistantExport", "assistantChat", "assistantHistory", "assistantHistoryClear", "assistantStatus", "assistantAttach", "assistantAttachPath", "assistantEditSave", "assistantEditReview", "assistantEditContinue", "assistantCopy"],
  admin: [
    "catalogQuality",
    "catalogQualityExport",
    "updateCheck", "updateDownload", "diagnosticsExport",
    "backupCenterList", "backupCenterCreate", "backupCenterVerify", "backupCenterPreview", "backupCenterPolicy",
    "backgroundStatus",
    "backgroundSet",
    "backgroundQuit",
    "settings",
    "backup",
    "backups",
    "dbInfo",
    "integrityCheck",
    "companySave",
    "companyLogo",
    "companyLogoClear",
    // сохранённые представления отчётов — настройка, а не просмотр
    "reportViewSave",
    "reportViewDelete",
  ],
  danger: ["restore", "demo", "demoReset", "backupCenterRestore", "updateInstall", "licenseDeactivate"],
  integrations: [
    "integrationModels", "integrationUsage",
    "connectorList", "connectorSave", "connectorSecretSet", "connectorDisconnect", "connectorRun",
    "connectionSyncSave",
    "connectionSyncRun",
    "connectionList",
    "connectionSave",
    "connectionSecret",
    "connectionAuthorize",
    "connectionDisconnect",
    "connectionInspect",
    "connectionChanges",
    "connectionDownload",
    "connectionUpload",
    "integrations",
    "integrationSave",
    "integrationSecretSet",
    "integrationSecretClear",
    "integrationTest",
  ],
  users: [
    "userList",
    "userCreate",
    "userSetPin",
    "userSetRole",
    "userSetActive",
    "userRemove",
    "protectionOff",
  ],
};

const byAction = new Map<Action, Capability>();
for (const capability of capabilities)
  for (const action of actionGroups[capability])
    byAction.set(action, capability);

/** Какое право нужно действию; `post` зависит от вида документа. undefined — действие не классифицировано. */
export function capabilityOf(
  action: Action,
  input?: unknown,
): Capability | undefined {
  if (action === "post")
    return (input as { kind?: string } | undefined)?.kind === "sale"
      ? "sell"
      : "stock";
  // Сценарий с шагом синхронизации запускает обмен, настроенный владельцем: создать или изменить такой
  // сценарий может только тот, у кого есть право на подключения (иначе менеджер получил бы его через сценарий).
  if (action === "workflowSave") {
    const steps = (input as { workflow?: { steps?: { kind?: unknown }[] } } | undefined)
      ?.workflow?.steps;
    if (Array.isArray(steps) && steps.some((s) => s?.kind === "cloudSync"))
      return "integrations";
  }
  return byAction.get(action);
}
/** Для проверки полноты: все классифицированные действия (кроме `post`, который решает функция). */
export const classifiedActions = (): Action[] => [...byAction.keys()];

/** Какое право открывает раздел меню. */
export const sectionCapability: Record<string, Capability> = {
  home: "read",
  products: "read",
  stock: "read",
  smartmove: "stock",
  sales: "read",
  stores: "read",
  suppliers: "read",
  purchasing: "purchasing",
  pricelists: "pricelists",
  excel: "data",
  xfer: "data",
  analytics: "reports",
  reports: "reports",
  documents: "documents",
  automation: "automation",
  integrations: "integrations",
  history: "read",
  assistant: "assistant",
  settings: "admin",
  // инструкция открыта всем ролям, как и главная: в ней нет данных, только описание программы
  help: "read",
};
