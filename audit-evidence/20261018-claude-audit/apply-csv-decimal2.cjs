const fs = require("fs");
// Замены по нормализованному тексту (файлы могут быть CRLF); запись возвращает исходные концы строк целиком.
const edits = [
  ["src/core/table/formats.ts",
   "      delimiter: options.delimiter ?? (format === \"tsv\" ? \"\t\" : \";\"),\n      encoding: options.encoding ?? \"utf-8\",",
   "      // TSV — это табуляция: настройка разделителя CSV (по умолчанию «;») её не меняет.\n      delimiter: format === \"tsv\" ? \"\t\" : (options.delimiter ?? \";\"),\n      encoding: options.encoding ?? \"utf-8\",", 1],
  ["src/shared/contracts.ts",
   "    csvEncoding: z.enum([\"utf-8-bom\", \"utf-8\", \"windows-1251\"]).optional(),\n  }),",
   "    csvEncoding: z.enum([\"utf-8-bom\", \"utf-8\", \"windows-1251\"]).optional(),\n    // Десятичный разделитель чисел в CSV/TSV/TXT: «auto» — запятая при разделителе «;», иначе точка.\n    csvDecimal: z.enum([\"auto\", \"comma\", \"dot\"]).optional(),\n  }),", 1],
  ["src/core/excel.ts",
   "import {\n  readTableFile,\n  writeTableFile,",
   "import { parseDecimalSetting, resolveDecimal, type DecimalSetting } from \"./table/csv.js\";\nimport {\n  readTableFile,\n  writeTableFile,", 1],
  ["src/core/excel.ts",
   "  writeDefaults: WriteOptions = {};\n  constructor(public ledger: Ledger) {}",
   "  writeDefaults: WriteOptions = {};\n  /** Выбор пользователя; для TSV и других разделителей «авто» пересчитывается при записи. */\n  decimalSetting: DecimalSetting = parseDecimalSetting(undefined);\n  constructor(public ledger: Ledger) {}", 1],
  ["src/core/excel.ts",
   "      const options = { ...this.writeDefaults };\n      if (path.extname(file).toLowerCase() === \".tsv\") delete options.delimiter;\n      await writeTableFile(file, headers, rows, options);",
   "      const options = { ...this.writeDefaults };\n      const tsv = path.extname(file).toLowerCase() === \".tsv\";\n      if (tsv) delete options.delimiter;\n      // Числа получают десятичный разделитель по настройке; текст, артикулы и идентификаторы не меняются.\n      options.decimal = resolveDecimal(this.decimalSetting, tsv ? \"\t\" : (options.delimiter ?? \";\"));\n      await writeTableFile(file, headers, rows, options);", 1],
  ["src/core/service.ts",
   "    const encoding = get(\"csvEncoding\") ?? \"utf-8-bom\";\n    this.excel.writeDefaults = {\n      delimiter: get(\"csvDelimiter\") ?? \";\",\n      encoding: encoding === \"windows-1251\" ? \"windows-1251\" : \"utf-8\",\n      bom: encoding === \"utf-8-bom\",\n    };",
   "    const encoding = get(\"csvEncoding\") ?? \"utf-8-bom\";\n    const delimiter = get(\"csvDelimiter\") ?? \";\";\n    this.excel.decimalSetting = parseDecimalSetting(get(\"csvDecimal\"));\n    this.excel.writeDefaults = {\n      delimiter,\n      encoding: encoding === \"windows-1251\" ? \"windows-1251\" : \"utf-8\",\n      bom: encoding === \"utf-8-bom\",\n      decimal: resolveDecimal(this.excel.decimalSetting, delimiter),\n    };", 1],
  ["src/core/service.ts",
   "import { searchFold } from \"./search-fold.js\";",
   "import { searchFold } from \"./search-fold.js\";\nimport { parseDecimalSetting, resolveDecimal } from \"./table/csv.js\";", 1],
];
let failed = false;
for (const [file, from, to, count] of edits) {
  const text = fs.readFileSync(file, "utf8");
  const crlfCount = (text.match(/\r\n/g) || []).length;
  const lfCount = (text.match(/(?<!\r)\n/g) || []).length;
  const wholeCrlf = crlfCount > 0 && lfCount === 0;
  const normalized = text.replace(/\r\n/g, "\n");
  const found = normalized.split(from).length - 1;
  if (found !== count) { console.log(`ПРОПУЩЕНО ${file}: найдено ${found}, ожидалось ${count}: ${from.slice(0, 70).replace(/\n/g, "⏎")}`); failed = true; continue; }
  if (crlfCount > 0 && lfCount > 0) {
    // смешанные концы строк: меняем только там, где фрагмент совпал буквально
    if (!text.includes(from)) { console.log(`ПРОПУЩЕНО (смешанные концы строк) ${file}: ${from.slice(0, 60).replace(/\n/g, "⏎")}`); failed = true; continue; }
    fs.writeFileSync(file, text.split(from).join(to));
  } else {
    let result = normalized.split(from).join(to);
    if (wholeCrlf) result = result.replace(/\n/g, "\r\n");
    fs.writeFileSync(file, result);
  }
  console.log(`ok  ${file}: ${from.slice(0, 55).replace(/\n/g, "⏎")}`);
}
process.exit(failed ? 1 : 0);
