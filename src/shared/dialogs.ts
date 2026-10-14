import type { Action } from "./contracts.js";

// Описание системных диалогов для действий с файлами. Пути выбирает только main:
// renderer получает лишь результат операции, но не путь и не может подставить свой.
export type FileFilter = { name: string; extensions: string[] };
export type DialogSpec = {
  /** Выбор существующих файлов (результат в ctx.files). */
  open?: { filters: FileFilter[]; multi?: boolean; title?: string };
  /** Выбор места сохранения (результат в ctx.file). */
  save?: { defaultName: string; filters: FileFilter[]; title?: string };
  /** Подтверждение перед выбором файлов (родное окно ОС). */
  confirm?: { message: string; button: string; title?: string };
};
export type DialogSpecs = Partial<
  Record<Action, (input: never) => DialogSpec | undefined>
>;

// Модули добавляют свои записи через spread (src/shared/<модуль>.ts).
export const dialogSpecs: DialogSpecs = {};

/** Описание диалогов для действия (если оно работает с файлами). */
export function specFor(
  action: Action,
  input: unknown,
): DialogSpec | undefined {
  const build = dialogSpecs[action] as
    ((value: unknown) => DialogSpec | undefined) | undefined;
  return build?.(input);
}

// Форматы таблиц, которые умеет читать и записывать StoreFlow (см. core/table/formats.ts).
export const tableOpenFilters: FileFilter[] = [
  {
    name: "Таблицы и данные",
    extensions: [
      "xlsx",
      "xlsm",
      "ods",
      "csv",
      "tsv",
      "txt",
      "json",
      "xml",
      "html",
      "htm",
      "sql",
    ],
  },
  { name: "Excel (XLSX, XLSM)", extensions: ["xlsx", "xlsm"] },
  { name: "CSV / TSV / TXT", extensions: ["csv", "tsv", "txt"] },
  {
    name: "JSON / XML / HTML / SQL",
    extensions: ["json", "xml", "html", "htm", "sql"],
  },
  { name: "OpenDocument (ODS)", extensions: ["ods"] },
];
export const tableSaveFilters: FileFilter[] = [
  { name: "Excel (XLSX)", extensions: ["xlsx"] },
  { name: "CSV (разделитель «;»)", extensions: ["csv"] },
  { name: "TSV (табуляция)", extensions: ["tsv"] },
  { name: "JSON", extensions: ["json"] },
  { name: "XML", extensions: ["xml"] },
  { name: "HTML", extensions: ["html"] },
  { name: "SQL (INSERT)", extensions: ["sql"] },
  { name: "Текст (TXT)", extensions: ["txt"] },
];
