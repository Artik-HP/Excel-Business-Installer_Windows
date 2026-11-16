// Замер производительности переноса и чтения таблиц: npm run bench:transfer [размеры через запятую]
// Результаты печатаются и сохраняются в bench-results.json (файл не коммитится).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CsvWriter } from "../src/core/table/csv";
import { runTransfer, MAX_KEYED_ROWS } from "../src/core/table/transfer";
import {
  transferDefSchema,
  type TransferDefInput,
} from "../src/shared/transfer";

const sizes = (process.argv[2] ?? "10000,100000,500000,1000000")
  .split(",")
  .map(Number);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-bench-"));
let peak = 0;
const timer = setInterval(() => {
  peak = Math.max(peak, process.memoryUsage().rss);
}, 100);
const mb = (n: number) => Math.round(n / 1024 / 1024);

async function generate(file: string, rows: number) {
  const writer = new CsvWriter(file, { delimiter: ";" });
  await writer.write([
    "Код",
    "Наименование",
    "Закупка",
    "Кол-во",
    "Категория",
    "Дата",
    "Штрихкод",
    "Заметка",
  ]);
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
}
const hooks = { cancelled: () => false, progress: () => {} };
const mapping: TransferDefInput["columns"] = [
  { source: "Код", target: "Артикул" },
  { source: "Наименование", target: "Товар" },
  { source: "Закупка", target: "Себестоимость", type: "number", decimals: 2 },
  { expression: "ROUND([Закупка] * 1.25, 2)", target: "Цена" },
  { source: "Дата", target: "Дата", type: "date", dateFormat: "YYYY-MM-DD" },
  { source: "Кол-во", target: "Остаток" },
];
const results: Record<string, unknown>[] = [];
async function timed(
  label: string,
  rows: number,
  fn: () => Promise<Record<string, unknown> | void>,
) {
  const before = peak;
  peak = process.memoryUsage().rss;
  const started = Date.now();
  const extra = (await fn()) ?? {};
  const seconds = (Date.now() - started) / 1000;
  const row = {
    label,
    rows,
    seconds: Number(seconds.toFixed(2)),
    rowsPerSec: Math.round(rows / seconds),
    peakRssMB: mb(peak),
    ...extra,
  };
  results.push(row);
  console.log(JSON.stringify(row));
  peak = Math.max(before, peak);
}

try {
for (const rows of sizes) {
  const src = path.join(dir, `src-${rows}.csv`);
  const started = Date.now();
  await generate(src, rows);
  console.log(
    `generated ${rows} rows in ${((Date.now() - started) / 1000).toFixed(1)}s (${mb(fs.statSync(src).size)} MB)`,
  );
  await timed("csv→csv copy+map+convert+compute", rows, async () => {
    const r = await runTransfer({
      def: transferDefSchema.parse({ mode: "copy", columns: mapping }),
      sources: [{ id: "s", name: "src.csv", path: src }],
      dryRun: false,
      hooks,
      output: {
        file: path.join(dir, `out-${rows}.csv`),
        backupDir: path.join(dir, "b"),
      },
    });
    return { inserted: r.plan.inserted, errors: r.plan.errors };
  });
  await timed("csv→csv with nested filter (dry run)", rows, async () => {
    const r = await runTransfer({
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
    });
    return { selected: r.plan.selected };
  });
  if (rows <= 1_000_000) {
    await timed("csv→xlsx (streaming writer)", rows, async () => {
      const r = await runTransfer({
        def: transferDefSchema.parse({ mode: "copy", columns: mapping }),
        sources: [{ id: "s", name: "src.csv", path: src }],
        dryRun: false,
        hooks,
        output: {
          file: path.join(dir, `out-${rows}.xlsx`),
          backupDir: path.join(dir, "b"),
        },
      });
      return { inserted: r.plan.inserted };
    });
  }
  if (rows <= MAX_KEYED_ROWS) {
    await timed("update by key (target in memory)", rows, async () => {
      const r = await runTransfer({
        def: transferDefSchema.parse({
          mode: "update",
          columns: [
            { source: "Код", target: "Код" },
            { source: "Закупка", target: "Закупка" },
          ],
          key: [{ source: "Код", target: "Код" }],
          conflict: "useSource",
        }),
        sources: [{ id: "s", name: "src.csv", path: src }],
        target: { name: "t.csv", path: src },
        dryRun: true,
        hooks,
      });
      return { updated: r.plan.updated, unchanged: r.plan.unchanged };
    });
  } else {
    await timed("keyed target above limit (expected rejection)", rows, async () => {
      try {
        await runTransfer({ def: transferDefSchema.parse({ mode: "update", columns: [{ source: "Код", target: "Код" }], key: [{ source: "Код", target: "Код" }] }),
          sources: [{ id: "s", name: "src.csv", path: src }], target: { name: "target.csv", path: src }, dryRun: true, hooks });
      } catch (error) {
        if (error instanceof Error && error.message.includes(`больше ${MAX_KEYED_ROWS}`)) return { status: "EXPECTED_REJECTION", limit: MAX_KEYED_ROWS };
        throw error;
      }
      throw new Error("Keyed limit was not enforced");
    });
  }
  fs.rmSync(src, { force: true });
  for (const f of fs.readdirSync(dir))
    if (f.startsWith("out-")) fs.rmSync(path.join(dir, f), { force: true });
}
} finally {
clearInterval(timer);
fs.writeFileSync(
  "bench-results.json",
  JSON.stringify(
    {
      node: process.version,
      platform: process.platform,
      cpus: os.cpus().length,
      results,
    },
    null,
    2,
  ),
);
fs.rmSync(dir, { recursive: true, force: true });
console.log("saved bench-results.json");
}
