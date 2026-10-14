import type { Action } from "./contracts.js";

// Действия, которые только читают данные: после них интерфейс не обновляет снимок
// и не показывает «Операция выполнена». Модули добавляют свои чтения сюда.
export const quietActions: ReadonlySet<Action> = new Set<Action>([
  "snapshot",
  "lines",
  "excelValidate",
  "excelOpen",
  "backups",
  "dbInfo",
  "integrityCheck",
  "excelReopen",
  "excelOpenPath",
  "excelClean",
  "excelCheck",
  "excelUndo",
  "excelRedo",
  "excelDeleteRows",
  "transferOpen",
  "transferReopen",
  "transferClose",
  "transferSuggest",
  "transferPlan",
  "transferRuns",
  "transferRunLog",
  "transferTemplates",
  "availability",
  "reservations",
  "stockMovements",
  "productSuppliers",
  "priceHistory",
]);
