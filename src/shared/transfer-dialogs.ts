import type { DialogSpec } from "./dialogs.js";
import { tableOpenFilters, tableSaveFilters } from "./filters.js";

// Диалоги конструктора переноса. Файлы выбирает main; worker получает только результат.
export const transferDialogs = {
  transferOpen: (input: { role: "source" | "target" }): DialogSpec => ({
    open: {
      filters: tableOpenFilters,
      multi: input.role === "source",
      title:
        input.role === "source"
          ? "Файлы-источники (можно выбрать несколько)"
          : "Целевая таблица",
    },
  }),
  transferRun: (input: { def: { mode: string } }): DialogSpec => ({
    ...(input.def.mode === "replace"
      ? {
          confirm: {
            message:
              "Режим «Заменить»: прежнее содержимое результата не сохраняется. Исходные файлы не изменяются. Продолжить?",
            button: "Продолжить",
            title: "Замена данных",
          },
        }
      : {}),
    save: {
      defaultName: "StoreFlow-перенос.xlsx",
      filters: tableSaveFilters,
      title: "Куда сохранить результат",
    },
  }),
  transferReport: (): DialogSpec => ({
    save: {
      defaultName: "StoreFlow-отчёт-переноса.xlsx",
      filters: tableSaveFilters,
      title: "Сохранить отчёт",
    },
  }),
};
