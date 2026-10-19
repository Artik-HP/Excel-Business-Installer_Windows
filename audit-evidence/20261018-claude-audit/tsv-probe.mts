// TSV через общий писатель с настройками экспорта по умолчанию (как делает конструктор переноса).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { writeTableFile } = await import(src + "core/table/formats.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-tsv-"));
const defaults = { delimiter: ";", encoding: "utf-8", bom: true }; // как writeDefaults при настройках по умолчанию
for (const ext of ["csv", "tsv", "txt"]) {
  const file = path.join(dir, `t.${ext}`);
  await writeTableFile(file, ["A", "B"], [["x", 1.5]], defaults);
  console.log(ext, JSON.stringify(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")));
}
fs.rmSync(dir, { recursive: true, force: true });
