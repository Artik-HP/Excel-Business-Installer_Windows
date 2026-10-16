// Чтение XLSX потоком (отдельный процесс): <файл>
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
const file = process.argv[2];
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { openRowStream } = await import(src + "core/table/formats.ts");
let peak = process.memoryUsage().rss;
const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 100);
const base = process.memoryUsage().rss;
const t = Date.now();
const stream = await openRowStream(file, {});
let n = 0;
for await (const _ of stream.rows) n++;
clearInterval(timer);
console.log(JSON.stringify({ rows: n, fileMB: Math.round(fs.statSync(file).size / 1048576), readSec: +((Date.now() - t) / 1000).toFixed(1), baseRssMiB: Math.round(base / 1048576), peakRssMiB: Math.round(peak / 1048576), rowsPerSec: Math.round(n / ((Date.now() - t) / 1000)) }));
