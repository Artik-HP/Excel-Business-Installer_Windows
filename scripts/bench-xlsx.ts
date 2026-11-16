import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import ExcelJS from "exceljs";
import { openRowStream } from "../src/core/table/formats.js";
const mode = process.argv[2];
if (mode === "--generate") {
  const file = process.argv[3];
  const count = Number(process.argv[4]);
  const book = new ExcelJS.stream.xlsx.WorkbookWriter({
    filename: file,
    useSharedStrings: true,
  });
  const sheet = book.addWorksheet("Large");
  sheet.addRow(["SKU", "Name", "Price"]).commit();
  for (let i = 0; i < count; i++)
    sheet
      .addRow([String(i).padStart(9, "0"), "Unique product " + i, i / 100])
      .commit();
  await book.commit();
} else if (mode === "--read") {
  const file = process.argv[3];
  const expected = Number(process.argv[4]);
  const start = performance.now();
  const initial = process.memoryUsage().rss;
  let peak = initial;
  let calls = 0;
  const stream = await openRowStream(file, {
    progress: () => {
      calls++;
      peak = Math.max(peak, process.memoryUsage().rss);
    },
  });
  let rows = 0;
  for await (const row of stream.rows) {
    if (!rows && row.cells[0] !== "000000000")
      throw new Error("First row mismatch");
    rows++;
    if (rows % 1000 === 0) peak = Math.max(peak, process.memoryUsage().rss);
  }
  if (rows !== expected) throw new Error("Row count mismatch");
  console.log(
    JSON.stringify({
      rows,
      seconds: Number(((performance.now() - start) / 1000).toFixed(2)),
      inputBytes: fs.statSync(file).size,
      initialRssMiB: Math.round(initial / 1024 ** 2),
      peakRssMiB: Math.round(peak / 1024 ** 2),
      progressEvents: calls,
    }),
  );
} else {
  const count = Number(process.argv[2] ?? 200000);
  if (!Number.isSafeInteger(count) || count < 1 || count > 1048575)
    throw new Error("Rows must be 1..1048575");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-bench-xlsx-"));
  const file = path.join(root, "large.xlsx");
  const run = (args: string[]) =>
    new Promise<string>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ["--import", "tsx", "scripts/bench-xlsx.ts", ...args],
        { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
      );
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.once("error", reject);
      child.once("exit", (code) =>
        code === 0 ? resolve(out) : reject(new Error(err)),
      );
    });
  try {
    await run(["--generate", file, String(count)]);
    console.log((await run(["--read", file, String(count)])).trim());
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
