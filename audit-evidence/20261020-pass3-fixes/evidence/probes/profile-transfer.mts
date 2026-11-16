// Проход 3: профиль одного этапа стенда переноса (те же данные и сопоставление, что в scripts/bench-transfer.ts).
// Запуск: node --cpu-prof --cpu-prof-dir=<папка> --import tsx profile-transfer.mts <строк> <copy|filter> [<папка исходников>]
// Третий параметр позволяет профилировать другой снимок кода (например, выгрузку старого коммита) тем же сценарием.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

const rows = Number(process.argv[2] ?? 300000);
const stage = process.argv[3] ?? "copy";
const srcRoot = path.resolve(process.argv[4] ?? path.join(import.meta.dirname, "../../../.."));
const load = (rel: string) => import(pathToFileURL(path.join(srcRoot, rel)).href);
const { CsvWriter } = await load("src/core/table/csv.ts");
const { runTransfer } = await load("src/core/table/transfer.ts");
const { transferDefSchema } = await load("src/shared/transfer.ts");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-prof-"));
const src = path.join(dir, "src.csv");
const writer = new CsvWriter(src, { delimiter: ";" });
await writer.write(["Код", "Наименование", "Закупка", "Кол-во", "Категория", "Дата", "Штрихкод", "Заметка"]);
for (let i = 0; i < rows; i++)
  await writer.write([
    String(i).padStart(8, "0"),
    `Товар ${["чёрный", "зелёный", "красный"][i % 3]} модель ${i} серия ${i % 97}`,
    `${(i % 997) + 1},${String(i % 100).padStart(2, "0")}`,
    String(i % 50),
    ["Чай", "Кофе", "Соки", "Вода"][i % 4],
    `${String((i % 28) + 1).padStart(2, "0")}.${String((i % 12) + 1).padStart(2, "0")}.2026`,
    String(4_820_000_000_000 + i),
    i % 10 === 0 ? "хит" : "",
  ]);
await writer.close();
const mapping = [
  { source: "Код", target: "Артикул" },
  { source: "Наименование", target: "Товар" },
  { source: "Закупка", target: "Себестоимость", type: "number", decimals: 2 },
  { expression: "ROUND([Закупка] * 1.25, 2)", target: "Цена" },
  { source: "Дата", target: "Дата", type: "date", dateFormat: "YYYY-MM-DD" },
  { source: "Кол-во", target: "Остаток" },
];
const hooks = { cancelled: () => false, progress: () => {} };
const started = performance.now();
const result =
  stage === "filter"
    ? await runTransfer({
        def: transferDefSchema.parse({
          mode: "copy",
          columns: mapping,
          filter: {
            type: "group",
            op: "and",
            rules: [
              { type: "cond", field: "Кол-во", op: "gt", value: "10" },
              { type: "cond", field: "Категория", op: "in", value: "Чай|Кофе" },
            ],
          },
        }),
        sources: [{ id: "s", name: "src.csv", path: src }],
        dryRun: true,
        hooks,
      })
    : await runTransfer({
        def: transferDefSchema.parse({ mode: "copy", columns: mapping }),
        sources: [{ id: "s", name: "src.csv", path: src }],
        dryRun: false,
        hooks,
        output: { file: path.join(dir, "out.csv"), backupDir: path.join(dir, "b") },
      });
const ms = performance.now() - started;
console.log(JSON.stringify({ stage, rows, ms: Math.round(ms), selected: result.plan.selected, inserted: result.plan.inserted, errors: result.plan.errors }));
if (stage !== "filter") console.log("output sha256:", createHash("sha256").update(fs.readFileSync(path.join(dir, "out.csv"))).digest("hex"));
fs.rmSync(dir, { recursive: true, force: true });
