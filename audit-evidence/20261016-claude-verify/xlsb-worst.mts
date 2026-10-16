// Худший случай для S03: объединение на весь лист XLSB (1 048 575 x 16 383). Куча ограничена снаружи.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const tree = path.resolve(process.argv[2]);
const src = pathToFileURL(path.join(tree, "src") + path.sep).href;
const XLSX = (await import("xlsx")).default ?? (await import("xlsx"));
const { readTableFile } = await import(src + "core/table/formats.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-worst-"));
const file = path.join(dir, "worst.xlsb");
const book = XLSX.utils.book_new();
const sheet = XLSX.utils.aoa_to_sheet([["SKU", "Name"], ["007", "Synthetic"]]);
sheet["!merges"] = [{ s: { r: 1, c: 0 }, e: { r: 1_048_575, c: 16_383 } }];
XLSX.utils.book_append_sheet(book, sheet, "Data");
fs.writeFileSync(file, XLSX.write(book, { type: "buffer", bookType: "xlsb" }));
const started = Date.now();
try { await readTableFile(file); console.log("прочитан"); } catch (e) { console.log("отказ за", Date.now() - started, "мс:", (e as Error).message.slice(0, 100)); }
fs.rmSync(dir, { recursive: true, force: true });
