import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { utils, write } from "xlsx";
import { openTradeFiles, exportTables } from "../../src/core/trading/workbook.js";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "native-fixtures");
await fs.mkdir(root, { recursive: true });
const cases: { file: string; serial: number; date1904: boolean; display: string }[] = [];
for (const format of ["xlsx", "xls", "xlsb"] as const) for (const date1904 of [false, true]) for (const time of [false, true]) {
  const serial = 46312 - (date1904 ? 1462 : 0) + (time ? (15 * 3600 + 30 * 60 + 45) / 86400 : 0);
  const file = `date-${format}-${date1904 ? 1904 : 1900}-${time ? "time" : "day"}.${format}`;
  const ws = utils.aoa_to_sheet([["SKU", "Timestamp"], ["007", serial]]); ws.B2.z = time ? "yyyy-mm-dd hh:mm:ss" : "yyyy-mm-dd";
  ws["!cols"] = [{ wch: 14 }, { wch: 30 }];
  const book = utils.book_new(); utils.book_append_sheet(book, ws, "Data"); book.Workbook = { WBProps: { date1904 } };
  await fs.writeFile(path.join(root, file), write(book, { type: "buffer", bookType: format }));
  const session = await openTradeFiles([path.join(root, file)]), output = file + "-export.xlsx";
  await exportTables(session, path.join(root, output));
  const display = "2026-10-17" + (time ? " 15:30:45" : "");
  cases.push({ file, serial, date1904, display }, { file: output, serial: serial + (date1904 ? 1462 : 0), date1904: false, display });
}
await fs.writeFile(path.join(root, "cases.json"), JSON.stringify(cases, null, 2));
