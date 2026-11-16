import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { read, utils } from "xlsx";
import { openTradeFiles, editColumn, exportOriginal } from "../../src/core/trading/workbook.js";
const root = path.dirname(fileURLToPath(import.meta.url));
const source = path.join(os.homedir(), "Downloads", "1 ujl dct vfufpbyb.xlsx");
const before = await fs.readFile(source), digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const session = await openTradeFiles([source]), table = session.tables[0], raw = session.raw.get(table.id)!;
const stock = table.headers.indexOf("Конец"), store = table.headers.indexOf("Магазин");
if (stock < 0 || store < 0 || !raw.grouped) throw new Error("Expected real grouped fixture");
const i = table.rows.findIndex(row => typeof row[stock] === "number" && row[stock] >= 0 && table.rows.filter(other => other[0] === row[0] && other[store] === row[store]).length === 1);
if (i < 0) throw new Error("No unambiguous test row");
const old = Number(table.rows[i][stock]), physicalRow = table.rowNumbers[i], section = [...raw.sections.keys()].filter(n => n < physicalRow).sort((a, b) => b - a)[0];
const totalBefore = Number(raw.matrix[section - 1][stock]);
editColumn(session, table.id, { operation: "fill", column: "Конец", value: old + 1, filter: { type: "group", op: "and", rules: [{ type: "cond", field: table.headers[0], op: "eq", value: String(table.rows[i][0]), matchCase: true }, { type: "cond", field: "Магазин", op: "eq", value: String(table.rows[i][store]), matchCase: true }] } });
const output = path.join(root, "real-grouped-copy.xlsx");
let exportResult: object;
try {
  await exportOriginal(session, table.id, output);
  const book = read(await fs.readFile(output), { type: "buffer" }), ws = book.Sheets[raw.sheet];
  const productCell = utils.encode_cell({ r: physicalRow - 1, c: stock }), totalCell = utils.encode_cell({ r: section - 1, c: stock });
  const actualProduct = ws[productCell].v, actualTotal = ws[totalCell].v;
  exportResult = { passed: actualProduct === old + 1 && actualTotal === totalBefore + 1, output, sheet: raw.sheet, productCell, totalCell, productBefore: old, expectedProduct: old + 1, actualProduct, totalBefore, expectedTotal: totalBefore + 1, actualTotal };
} catch (error) {
  exportResult = { passed: false, blocked: true, error: String(error), totalBefore };
}
const result = { scope: "Single-row export regression on a test copy, not a transfer recommendation", source, sourceUnchanged: digest(before) === digest(await fs.readFile(source)), ...exportResult };
await fs.writeFile(path.join(root, "real-grouped.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
