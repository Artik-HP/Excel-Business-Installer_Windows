import type { DialogSpec } from "./dialogs.js";
import { tableSaveFilters } from "./filters.js";

// Диалог помощника: место сохранения файла выбирает пользователь.
export const assistantDialogs = {
  assistantExport: (): DialogSpec => ({
    save: {
      defaultName: "StoreFlow-запрос.xlsx",
      filters: tableSaveFilters,
      title: "Сохранить результат запроса",
    },
  }),
};
