import type { DialogSpec } from "./dialogs.js";
import { tableSaveFilters } from "./filters.js";
import {
  attachmentTableExtensions,
  attachmentTextExtensions,
} from "./assistant-chat.js";

// Диалоги помощника: место сохранения и вложения сообщения выбирает пользователь.
export const assistantDialogs = {
  assistantAttach: (): DialogSpec => ({
    open: {
      multi: true,
      title: "Прикрепить файлы к сообщению",
      filters: [
        {
          name: "Таблицы и текст",
          extensions: [
            ...attachmentTableExtensions,
            ...attachmentTextExtensions,
          ],
        },
        { name: "Таблицы", extensions: attachmentTableExtensions },
        { name: "Текст", extensions: attachmentTextExtensions },
      ],
    },
  }),
  // Изменённый файл предлагается сохранить рядом с новым именем; XLS/XLSB/XLSM — как XLSX.
  assistantEditSave: (input: {
    name: string;
    edit?: { changes?: unknown[] };
  }): DialogSpec => {
    const dot = input.name.lastIndexOf(".");
    const base = (dot > 0 ? input.name.slice(0, dot) : input.name).replace(
      /[\\/:*?"<>|]/g,
      "_",
    );
    const source = dot > 0 ? input.name.slice(dot + 1).toLowerCase() : "txt";
    const table = attachmentTableExtensions.includes(source);
    const extension =
      input.edit?.changes || ["xls", "xlsb", "xlsm"].includes(source)
        ? "xlsx"
        : source;
    return {
      save: {
        title: "Сохранить изменённый файл",
        defaultName: `${base}-изменён.${extension}`,
        filters: table
          ? [
              { name: extension.toUpperCase(), extensions: [extension] },
              ...tableSaveFilters,
            ]
          : [{ name: "Текст", extensions: [extension] }],
      },
    };
  },
  assistantExport: (): DialogSpec => ({
    save: {
      defaultName: "StoreFlow-запрос.xlsx",
      filters: tableSaveFilters,
      title: "Сохранить результат запроса",
    },
  }),
};
