import type { DialogSpec } from "./dialogs.js";

// Диалоги печатных документов: путь к файлу выбирает только main. Сохранение в PDF main выполняет
// само (печать страницы), поэтому для docPdf описания нет.
export const documentDialogs = {
  companyLogo: (): DialogSpec => ({
    open: {
      title: "Логотип компании",
      filters: [
        {
          name: "Изображения",
          extensions: ["png", "jpg", "jpeg", "gif", "webp"],
        },
      ],
    },
  }),
  docXlsx: (): DialogSpec => ({
    save: {
      defaultName: "StoreFlow-документ.xlsx",
      filters: [{ name: "Excel", extensions: ["xlsx"] }],
      title: "Сохранить документ в XLSX",
    },
  }),
};
