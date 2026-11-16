const fs = require("fs");
// Замены учитывают, что файлы могут содержать как LF, так и CRLF: сопоставление идёт по нормализованному тексту,
// а запись возвращает исходные концы строк там, где они были единообразными.
const edits = [
  // 1. csv.ts
  ["src/core/table/csv.ts",
   "export function csvLine(\n  cells: (string | number | boolean | null | undefined)[],\n  delimiter: string,\n  neutralize: boolean,\n): string {\n  return cells\n    .map((cell) => {\n      let s = cell === null || cell === undefined ? \"\" : String(cell);",
   "export function csvLine(\n  cells: (string | number | boolean | null | undefined)[],\n  delimiter: string,\n  neutralize: boolean,\n  decimal: \".\" | \",\" = \".\",\n): string {\n  return cells\n    .map((cell) => {\n      let s = cell === null || cell === undefined ? \"\" : String(cell);\n      // Десятичная запятая нужна числам, а не тексту: артикулы, названия и строки таблиц остаются как есть.\n      if (decimal === \",\" && typeof cell === \"number\") s = s.replace(\".\", \",\");", 1],
  ["src/core/table/csv.ts",
   "  /** По умолчанию включено. */\n  neutralize?: boolean;\n};",
   "  /** По умолчанию включено. */\n  neutralize?: boolean;\n  /** Десятичный разделитель чисел (не строк): запятая — для Excel с русскими настройками. */\n  decimal?: \".\" | \",\";\n};", 1],
  ["src/core/table/csv.ts",
   "  private neutralize: boolean;\n  private eol: string;",
   "  private neutralize: boolean;\n  private decimal: \".\" | \",\";\n  private eol: string;", 1],
  ["src/core/table/csv.ts",
   "    this.neutralize = options.neutralize ?? true;\n    this.eol",
   "    this.neutralize = options.neutralize ?? true;\n    this.decimal = options.decimal ?? \".\";\n    this.eol", 1],
  ["src/core/table/csv.ts",
   "csvLine(cells, this.delimiter, this.neutralize) + this.eol",
   "csvLine(cells, this.delimiter, this.neutralize, this.decimal) + this.eol", 1],
  // 2. formats.ts
  ["src/core/table/formats.ts",
   "  /** Нейтрализация формул в текстовых форматах; по умолчанию включена. */\n  neutralize?: boolean;\n  sheetName?: string;",
   "  /** Нейтрализация формул в текстовых форматах; по умолчанию включена. */\n  neutralize?: boolean;\n  /** Десятичный разделитель чисел в CSV/TSV/TXT; по умолчанию точка. */\n  decimal?: \".\" | \",\";\n  sheetName?: string;", 1],
  ["src/core/table/formats.ts",
   "      neutralize: options.neutralize ?? true,\n    });\n    await writer.write(headers);",
   "      neutralize: options.neutralize ?? true,\n      decimal: options.decimal,\n    });\n    await writer.write(headers);", 1],
];
let failed = false;
for (const [file, from, to, count] of edits) {
  let text = fs.readFileSync(file, "utf8");
  const crlf = text.includes("\r\n");
  const normalized = text.replace(/\r\n/g, "\n");
  const found = normalized.split(from).length - 1;
  if (found !== count) { console.log(`ПРОПУЩЕНО ${file}: найдено ${found}, ожидалось ${count}: ${from.slice(0, 70).replace(/\n/g, "⏎")}`); failed = true; continue; }
  let result = normalized.split(from).join(to);
  // файл смешанный (часть строк CRLF)? тогда пишем как LF-нормализованный только если он был целиком CRLF
  const mixed = crlf && text.replace(/\r\n/g, "").includes("\n");
  if (crlf && !mixed) result = result.replace(/\n/g, "\r\n");
  if (mixed) { console.log(`внимание: ${file} со смешанными концами строк; запись без изменения концов строк`); result = text.includes(from) ? text.split(from).join(to) : null; if (result === null) { console.log("  не удалось сохранить смешанные концы строк"); failed = true; continue; } }
  fs.writeFileSync(file, result);
  console.log(`ok  ${file}: ${from.slice(0, 50).replace(/\n/g, "⏎")}`);
}
process.exit(failed ? 1 : 0);
