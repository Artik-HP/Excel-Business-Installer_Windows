import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { openRowStream } from "../src/core/table/formats.ts";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
if (process.argv[2] === "generate") {
  const rows = Number(process.argv[3]), file = process.argv[4];
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: file, useSharedStrings: true, useStyles: false });
  const ws = wb.addWorksheet("Data"); ws.addRow(["SKU", "Name", "Price", "Category"]).commit();
  for (let i = 0; i < rows; i++) ws.addRow([`SKU-${i}`, `Unique product ${i}`, i / 100, `Category-${i % 5}`]).commit();
  await ws.commit(); await wb.commit(); process.exit(0);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-remediation-xlsx-"));
const rows = Number(process.argv[2] ?? "300000");
const file = path.join(dir, "unique.xlsx");
try {
  const generated = spawnSync(process.execPath, ["--import=tsx", fileURLToPath(import.meta.url), "generate", String(rows), file], { windowsHide: true, encoding: "utf8" });
  if (generated.status !== 0) throw new Error(generated.stderr);
  const started = performance.now();
  let peak = process.memoryUsage().rss, count = 0;
  const timer = setInterval(() => peak = Math.max(peak, process.memoryUsage().rss), 20);
  try {
    const stream = await openRowStream(file);
    for await (const row of stream.rows) {
      if (row.cells[0] !== `SKU-${count}` || row.cells[1] !== `Unique product ${count}`) throw new Error("Row integrity failed: " + count);
      count++;
    }
  } finally { clearInterval(timer); }
  if (count !== rows) throw new Error("Missing rows");
  const result = { rows: count, seconds: (performance.now() - started) / 1000, peakRssMiB: Math.round(peak / 1048576), integrity: "all SKU/name pairs checked", node: process.version };
  fs.writeFileSync("audit-remediation/evidence/xlsx-benchmark.json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
