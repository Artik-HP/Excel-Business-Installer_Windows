// Независимые от программы средства проверки текстовых таблиц: собственный разбор CSV по RFC 4180 и собственные
// правила кодировок. Используются проверками записи CSV (модульными и сквозными), чтобы ожидания не считались тем же
// кодом, который проверяется.
export type CsvEncoding = "utf-8-bom" | "utf-8" | "windows-1251";

/** Разбор CSV: поля в кавычках, удвоенные кавычки, разделитель и перевод строки внутри поля, строки с \r\n и \n. */
export function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = "";
    } else if (c === "\r") continue;
    else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
/** Файл начинается с признака порядка байтов UTF-8 (EF BB BF). */
export const hasUtf8Bom = (bytes: Uint8Array) => bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
/** Текст файла в кодировке настройки; признак порядка байтов UTF-8 отбрасывается по байтам, а не по символу. */
export const decodeCsv = (bytes: Buffer, encoding: CsvEncoding) =>
  encoding === "windows-1251"
    ? new TextDecoder("windows-1251").decode(bytes)
    : (hasUtf8Bom(bytes) ? bytes.subarray(3) : bytes).toString("utf8");
/** Байты слова «Чай» в кодировке настройки: windows-1251 — D7 E0 E9, UTF-8 — D0 A7 D0 B0 D0 B9. */
export const teaBytes = (encoding: CsvEncoding) => (encoding === "windows-1251" ? Buffer.from([0xd7, 0xe0, 0xe9]) : Buffer.from("Чай", "utf8"));
