/** SpreadsheetML ST_Xstring escapes are decoded once, after XML entities.
 * A replacement is never scanned again: _x005F_x0041_ is the literal _x0041_. */
export const decodeXstring = (value: string): string =>
  value.replace(/_x([0-9a-f]{4})_/gi, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)));

/** Escape literal OOXML markers before XML serialization. CR must survive XML
 * newline normalization. Reject characters that cannot occur in XML 1.0 text. */
export function encodeXstring(value: string): string {
  if (/[\uD800-\uDFFF]/u.test(value) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(value))
    throw new Error("Недопустимый символ XML в ячейке XLSX");
  return value.replace(/_x[0-9a-f]{4}_/gi, s => "_x005F_" + s.slice(1))
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&apos;").replaceAll("\r", "&#13;");
}
