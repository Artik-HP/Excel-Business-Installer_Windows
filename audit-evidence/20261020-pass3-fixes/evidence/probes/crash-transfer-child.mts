// Дочерний процесс пробы аварийной остановки переноса: пишет результат в существующий файл и завершается сам, если его не убили.
import fs from "node:fs";
import path from "node:path";
import { CsvWriter } from "../../../../src/core/table/csv.ts";
import { runTransfer } from "../../../../src/core/table/transfer.ts";
import { transferDefSchema } from "../../../../src/shared/transfer.ts";

const [dir, rowsArg, outName] = process.argv.slice(2);
const rows = Number(rowsArg);
const src = path.join(dir, "src.csv");
if (!fs.existsSync(src)) {
  const writer = new CsvWriter(src, { delimiter: ";" });
  await writer.write(["Код", "Наименование", "Закупка", "Кол-во"]);
  for (let i = 0; i < rows; i++) await writer.write([String(i).padStart(8, "0"), `Товар ${i}`, `${(i % 997) + 1},50`, String(i % 50)]);
  await writer.close();
}
console.log("READY");
await runTransfer({
  def: transferDefSchema.parse({ mode: "copy", columns: [{ source: "Код", target: "Артикул" }, { source: "Наименование", target: "Товар" }, { source: "Закупка", target: "Себестоимость", type: "number", decimals: 2 }, { source: "Кол-во", target: "Остаток" }] }),
  sources: [{ id: "s", name: "src.csv", path: src }],
  dryRun: false,
  hooks: { cancelled: () => false, progress: () => {} },
  output: { file: path.join(dir, outName), backupDir: path.join(dir, "backups") },
});
console.log("DONE");
