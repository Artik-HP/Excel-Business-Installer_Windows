// Замер из аудита 16.10 (раздел 4.1): чтение XLSX с уникальными артикулами и названиями.
// Тогда 270 тыс. строк (540 тыс. уникальных строк текста) читались 165 с (1,6 тыс. строк/с).
// Запуск: npx tsx audit-remediation-results/evidence/probes/xlsx-unique-bench.mts [строк]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { openRowStream } = await import(src + "core/table/formats.ts");
const rows = Number(process.argv[2] ?? 270_000);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-xlsx-bench-"));
const file = path.join(dir, "unique.xlsx");
try {
  let t = performance.now();
  const writer = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: file, useSharedStrings: true });
  const sheet = writer.addWorksheet("Data");
  sheet.addRow(["SKU", "Название", "Цена"]).commit();
  for (let i = 0; i < rows; i++) sheet.addRow([`SKU-${String(i).padStart(7, "0")}-${(i * 7919) % 100003}`, `Товар уникальный номер ${i} серия ${(i * 31) % 9973}`, i % 1000]).commit();
  await sheet.commit();
  await writer.commit();
  console.log(`файл создан за ${((performance.now() - t) / 1000).toFixed(1)} с, ${(fs.statSync(file).size / 1048576).toFixed(1)} МБ, строк ${rows}`);
  t = performance.now();
  const stream = await openRowStream(file);
  let count = 0;
  let first: unknown;
  for await (const row of stream.rows) {
    if (!count) first = row.cells;
    count++;
  }
  const seconds = (performance.now() - t) / 1000;
  console.log(`прочитано строк ${count} за ${seconds.toFixed(1)} с (${Math.round(count / seconds)} строк/с); первая: ${JSON.stringify(first)}`);
  console.log(seconds < 60 ? "ПРОЙДЕНО: обрыва скорости нет" : "ПРОВАЛ: обрыв скорости остаётся");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
