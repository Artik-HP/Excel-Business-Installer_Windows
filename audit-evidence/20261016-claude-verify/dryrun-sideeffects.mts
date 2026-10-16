// Пробный прогон (dryRun) с существующими файлами результата не должен ничего создавать, копировать или менять.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const tree = path.resolve(process.argv[2]);
const src = pathToFileURL(path.join(tree, "src") + path.sep).href;
const { runTransfer } = await import(src + "core/table/transfer.ts");
const { transferDefSchema } = await import(src + "shared/transfer.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-dry-"));
fs.writeFileSync(path.join(dir, "in.csv"), "SKU;Group\n1;A\n2;B\n");
fs.writeFileSync(path.join(dir, "result - A.csv"), "СТАРЫЕ ДАННЫЕ\n");
fs.writeFileSync(path.join(dir, "result.csv"), "СТАРЫЙ ОБЩИЙ\n");
const before = Object.fromEntries(fs.readdirSync(dir).map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")]));
for (const splitBy of [undefined, "Group"]) {
  const r = await runTransfer({
    def: transferDefSchema.parse({ mode: "copy", ...(splitBy ? { splitBy } : {}), columns: [{ source: "SKU", target: "SKU" }, { source: "Group", target: "Group" }] }),
    sources: [{ id: "s", name: "in.csv", path: path.join(dir, "in.csv") }],
    dryRun: true,
    hooks: { cancelled: () => false, progress: () => {} },
    output: { file: path.join(dir, "result.csv"), backupDir: path.join(dir, "backups") },
  });
  const after = Object.fromEntries(fs.readdirSync(dir).filter((f) => f !== "backups").map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")]));
  console.log(JSON.stringify({ splitBy: splitBy ?? "нет", файлыДо: Object.keys(before), файлыПосле: fs.readdirSync(dir), содержимоеИзменено: JSON.stringify(before) !== JSON.stringify(after), копииСозданы: fs.existsSync(path.join(dir, "backups")), backupВРезультате: r.backup, выходов: r.outputs.length }));
}
fs.rmSync(dir, { recursive: true, force: true });
