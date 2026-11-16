// Проба граничных входов: пустой файл, только заголовок, только BOM, дубли заголовков, отсутствующий столбец, файл-папка, огромная строка.
// Ожидание: понятное сообщение по-русски или корректный результат; никаких технических текстов (TypeError, undefined, SQLITE, stack).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { readTableFile } = await import(src + "core/table/formats.ts");
const { runTransfer } = await import(src + "core/table/transfer.ts");
const { transferDefSchema } = await import(src + "shared/transfer.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-edge-"));
const technical = /TypeError|ReferenceError|undefined|SQLITE|\[object|NaN|Cannot read|is not a function|at .*\(.*:\d+:\d+\)/;
let bad = 0;
const hooks = { cancelled: () => false, progress: () => {} };
const write = (name: string, content: string | Buffer) => {
  const p = path.join(dir, name);
  fs.writeFileSync(p, content);
  return p;
};
const report = (title: string, ok: boolean, detail: string) => {
  if (!ok) bad++;
  console.log(`${ok ? "OK  " : "ПЛОХО"} ${title.padEnd(44)} ${detail.slice(0, 110)}`);
};
async function reading(title: string, file: string) {
  try {
    const r = await readTableFile(file);
    report(title, true, `прочитано: листов ${r.sheets.length}, строк ${r.sheets[0]?.rows.length ?? 0}, заголовки ${JSON.stringify(r.sheets[0]?.headers ?? [])}`);
  } catch (e) {
    const m = (e as Error).message;
    report(title, !technical.test(m) && /[А-Яа-я]/.test(m), "отказ: " + m);
  }
}
await reading("пустой CSV (0 байт)", write("empty.csv", ""));
await reading("только перевод строки", write("nl.csv", "\n\n"));
await reading("только BOM", write("bom.csv", Buffer.from([0xef, 0xbb, 0xbf])));
await reading("только заголовок", write("header.csv", "SKU;Name;Qty\n"));
await reading("дубли заголовков", write("dups.csv", "A;A;A\n1;2;3\n"));
await reading("пустые заголовки", write("blank-headers.csv", ";;\n1;2;3\n"));
await reading("строка длиннее столбцов", write("ragged.csv", "A;B\n1;2;3;4\n5\n"));
await reading("огромная ячейка (300 тыс. символов)", write("huge.csv", "A;B\n" + "x".repeat(300_000) + ";1\n"));
await reading("не таблица (случайные байты)", write("junk.xlsx", Buffer.from(Array.from({ length: 2000 }, (_, i) => (i * 37) % 256))));
await reading("папка вместо файла", dir);
await reading("файла нет", path.join(dir, "missing.csv"));

async function transferring(title: string, columns: { source: string; target: string }[], file: string) {
  try {
    const r = await runTransfer({
      def: transferDefSchema.parse({ mode: "copy", columns }),
      sources: [{ id: "s", name: path.basename(file), path: file }],
      dryRun: true,
      hooks,
    });
    report(title, true, `пробный запуск: отобрано ${r.plan.selected}, ошибок ${r.plan.errors}`);
  } catch (e) {
    const m = (e as Error).message;
    report(title, !technical.test(m) && /[А-Яа-я]/.test(m), "отказ: " + m);
  }
}
await transferring("перенос: столбца нет в файле", [{ source: "Нет такого", target: "X" }], path.join(dir, "header.csv"));
await transferring("перенос: пустой файл", [{ source: "SKU", target: "SKU" }], path.join(dir, "empty.csv"));
await transferring("перенос: только заголовок", [{ source: "SKU", target: "SKU" }], path.join(dir, "header.csv"));
await transferring("перенос: рваные строки", [{ source: "A", target: "A" }, { source: "B", target: "B" }], path.join(dir, "ragged.csv"));
fs.rmSync(dir, { recursive: true, force: true });
console.log(bad ? `\nпроблем: ${bad}` : "\nвсе граничные входы обработаны понятно");
process.exit(bad ? 1 : 0);
