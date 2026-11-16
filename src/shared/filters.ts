// Форматы таблиц, которые умеет читать и записывать StoreFlow (см. core/table/formats.ts).
export type FileFilter = { name: string; extensions: string[] };

export const tableOpenFilters: FileFilter[] = [
  {
    name: "Таблицы и данные",
    extensions: [
      "xlsx",
      "xlsm",
      "xls",
      "xlsb",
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
  {
    name: "Excel (XLSX, XLSM, XLS, XLSB)",
    extensions: ["xlsx", "xlsm", "xls", "xlsb"],
  },
  { name: "CSV / TSV / TXT", extensions: ["csv", "tsv", "txt"] },
  {
    name: "JSON / XML / HTML / SQL",
    extensions: ["json", "xml", "html", "htm", "sql"],
  },
  { name: "OpenDocument (ODS)", extensions: ["ods"] },
];
export const tableSaveFilters: FileFilter[] = [
  { name: "Excel (XLSX)", extensions: ["xlsx"] },
  { name: "OpenDocument (ODS, до 50 000 строк)", extensions: ["ods"] },
  { name: "CSV (разделитель «;»)", extensions: ["csv"] },
  { name: "TSV (табуляция)", extensions: ["tsv"] },
  { name: "JSON", extensions: ["json"] },
  { name: "XML", extensions: ["xml"] },
  { name: "HTML", extensions: ["html"] },
  { name: "SQL (INSERT)", extensions: ["sql"] },
  { name: "Текст (TXT)", extensions: ["txt"] },
];
