import type { DialogSpec } from "./dialogs.js";

// Диалоги автоматизации: путь к папке или файлу выбирает только main.
const json = [{ name: "Сценарий StoreFlow (JSON)", extensions: ["json"] }];
export const workflowDialogs = {
  workflowRunFile: ():DialogSpec=>({open:{filters:[{name:"XLSX",extensions:["xlsx"]}]}}),
  workflowFolderPick: (): DialogSpec => ({
    open: { directory: true, filters: [], title: "Папка для сценария" },
  }),
  workflowExport: (): DialogSpec => ({
    save: {
      defaultName: "StoreFlow-сценарий.json",
      filters: json,
      title: "Сохранить сценарий в файл",
    },
  }),
  workflowImport: (): DialogSpec => ({
    open: { filters: json, title: "Открыть файл сценария" },
  }),
};
