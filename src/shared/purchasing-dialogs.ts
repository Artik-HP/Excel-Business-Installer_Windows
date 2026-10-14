import type { DialogSpec } from "./dialogs.js";
import { tableSaveFilters } from "./filters.js";

// Диалоги модуля закупок: файл выбирает только main.
export const purchasingDialogs = {
  purchaseExport: (): DialogSpec => ({
    save: {
      defaultName: "StoreFlow-заказ-поставщику.xlsx",
      filters: tableSaveFilters,
      title: "Сохранить заказ поставщику",
    },
  }),
  purchaseReconcile: (input: { export: boolean }): DialogSpec | undefined =>
    input.export
      ? {
          save: {
            defaultName: "StoreFlow-сверка-с-накладной.xlsx",
            filters: tableSaveFilters,
            title: "Сохранить отчёт о расхождениях",
          },
        }
      : undefined,
};
