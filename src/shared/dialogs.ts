import type { Action } from "./contracts.js";
import type { FileFilter } from "./filters.js";
import { transferDialogs } from "./transfer-dialogs.js";
import { tableOpenFilters } from "./filters.js";
import { documentDialogs } from "./documents-dialogs.js";
import { workflowDialogs } from "./workflow-dialogs.js";
import { assistantDialogs } from "./assistant-dialogs.js";
import {
  purchasingDialogs,
  pricelistDialogs,
  reportDialogs,
} from "./purchasing-dialogs.js";

export { tableOpenFilters, tableSaveFilters } from "./filters.js";
export type { FileFilter } from "./filters.js";

// Описание системных диалогов для действий с файлами. Пути выбирает только main:
// renderer получает лишь результат операции, но не путь и не может подставить свой.
export type DialogSpec = {
  /** Выбор существующих файлов (результат в ctx.files). */
  open?: {
    filters: FileFilter[];
    multi?: boolean;
    title?: string;
    /** Выбор папки вместо файла (результат в ctx.file). */
    directory?: boolean;
  };
  /** Выбор места сохранения (результат в ctx.file). */
  save?: { defaultName: string; filters: FileFilter[]; title?: string };
  /** Подтверждение перед выбором файлов (родное окно ОС). */
  confirm?: { message: string; button: string; title?: string };
};
export type DialogSpecs = Partial<
  Record<Action, (input: never) => DialogSpec | undefined>
>;

// Модули добавляют свои записи через spread (src/shared/<модуль>-dialogs.ts).
export const dialogSpecs: DialogSpecs = {
  stockCountExport: () => ({ save: { defaultName: "StoreFlow-stocktake-review.xlsx", filters: [{ name: "Excel", extensions: ["xlsx"] }] } }),
  stockCountSheet: () => ({ save: { defaultName: "Count.xlsx", filters: [{ name: "Excel", extensions: ["xlsx"] }] } }),
  catalogQualityExport: () => ({save:{defaultName:"StoreFlow-quality-summary.xlsx",filters:[{name:"Excel",extensions:["xlsx"]}]}}),
  backupCenterCreate: (input: { includeFiles: boolean }) => input.includeFiles ? { open: { title: "Выбрать таблицы для резервной копии", multi: true, filters: [{ name: "Таблицы", extensions: ["xlsx", "xls", "xlsm", "xlsb", "ods", "csv", "tsv"] }] } } : undefined,
  filePreflight: (input: { token?: string }) => input.token ? undefined : { open: { title: "Проверить файл без изменения", filters: [...tableOpenFilters, { name: "Текст", extensions: ["md", "log"] }] } },
  tradeSessionOpen: () => ({ open: { filters: [{ name: "StoreFlow session", extensions: ["sftsession"] }] } }),
  tradeSessionCompare: () => ({ open: { filters: [{ name: "StoreFlow session", extensions: ["sftsession"] }] } }),
  tradeSessionSave: (input: { saveAs: boolean }) => input.saveAs ? { save: { defaultName: "StoreFlow-session.sftsession", filters: [{ name: "StoreFlow session", extensions: ["sftsession"] }] } } : undefined,
  tradeSessionSource: () => ({ open: { filters: [{ name: "Excel / CSV", extensions: ["xlsx", "xls", "xlsb", "csv", "tsv"] }] } }),
  excelFormulaExport: () => ({ save: { defaultName: "StoreFlow-formula.xlsx", filters: [{ name: "Excel 2007–2021 (XLSX)", extensions: ["xlsx"] }] } }),
  tradeOpen: () => ({ open: { multi:true, filters:[{name:"Excel / CSV",extensions:["xlsx","xls","xlsb","csv","tsv"]}] } }),
  tradeExport: (input: {kind:string}) => ({ save: { defaultName:"StoreFlow-trade.xlsx", filters: input.kind === "tables" ? [{name:"Excel",extensions:["xlsx"]},{name:"CSV",extensions:["csv"]}] : [{name:"Excel",extensions:["xlsx"]}] } }),
  tradeTemplateImport: () => ({open:{filters:[{name:"Правила JSON",extensions:["json"]}]}}),
  tradeTemplateExport: () => ({save:{defaultName:"StoreFlow-rules.json",filters:[{name:"Правила JSON",extensions:["json"]}]}}),
  excelExportBook: () => ({ save: { defaultName: "StoreFlow-workbook.xlsx", filters: [
    { name: "Excel (XLSX)", extensions: ["xlsx"] }, { name: "OpenDocument (ODS)", extensions: ["ods"] },
  ] } }),
  ...transferDialogs,
  ...purchasingDialogs,
  ...pricelistDialogs,
  ...reportDialogs,
  ...documentDialogs,
  ...workflowDialogs,
  ...assistantDialogs,
};

/** Описание диалогов для действия (если оно работает с файлами). */
export function specFor(
  action: Action,
  input: unknown,
): DialogSpec | undefined {
  const build = dialogSpecs[action] as
    ((value: unknown) => DialogSpec | undefined) | undefined;
  return build?.(input);
}
