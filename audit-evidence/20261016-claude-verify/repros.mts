// Независимые воспроизведения находок Codex (свои сценарии, синтетические данные, временные папки).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const root = "file:///D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/src/";
const { runTransfer } = await import(root + "core/table/transfer.ts");
const { transferDefSchema } = await import(root + "shared/transfer.ts");
const { writeTableFile, readTableFile } = await import(root + "core/table/formats.ts");
const { uniqueHeaders } = await import(root + "core/table/sheet.ts");
const ExcelJS = (await import("exceljs")).default;

const out: Record<string, unknown> = {};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sf-claude-verify-"));
const list = (dir: string) => fs.readdirSync(dir).filter((f) => !fs.statSync(path.join(dir, f)).isDirectory()).sort();

async function split(dir: string, input: string, outName = "result.csv") {
  return runTransfer({
    def: transferDefSchema.parse({
      mode: "copy",
      splitBy: "Group",
      columns: [{ source: "SKU", target: "SKU" }, { source: "Group", target: "Group" }],
    }),
    sources: [{ id: "s", name: path.basename(input), path: input }],
    dryRun: false,
    hooks: { cancelled: () => false, progress: () => {} },
    output: { file: path.join(dir, outName), backupDir: path.join(dir, "backups") },
  });
}

// 1. Группы, различающиеся только регистром, и группы с одинаковым началом длиннее 60 символов.
{
  const dir = tmp();
  const long = "x".repeat(70);
  fs.writeFileSync(path.join(dir, "in.csv"), `SKU;Group\n1;Alpha\n2;alpha\n3;${long}1\n4;${long}2\n`);
  const r = await split(dir, path.join(dir, "in.csv"));
  out["1 регистр и обрезка до 60: файлов на диске"] = list(dir).filter((f) => f.startsWith("result"));
  out["1 отчёт переноса: выходов / строк записано"] = [r.outputs.length, r.outputs.map((o: { rows: number }) => o.rows)];
  const rowsOnDisk = list(dir).filter((f) => f.startsWith("result")).map((f) => fs.readFileSync(path.join(dir, f), "utf8").trim().split(/\r?\n/).length - 1);
  out["1 строк реально на диске"] = rowsOnDisk.reduce((a, b) => a + b, 0) + " из 4 исходных";
  fs.rmSync(dir, { recursive: true, force: true });
}
// 2. A/B и A\B (сценарий Codex), но с проверкой потерянных строк.
{
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "in.csv"), "SKU;Group\n1;A/B\n2;A\\B\n3;A_B\n");
  const r = await split(dir, path.join(dir, "in.csv"));
  const files = list(dir).filter((f) => f.startsWith("result"));
  const rowsOnDisk = files.map((f) => fs.readFileSync(path.join(dir, f), "utf8").trim().split(/\r?\n/).length - 1);
  out["2 A/B, A\\B, A_B: файлов / строк на диске / строк в отчёте"] = [files, rowsOnDisk, r.outputs.map((o: { rows: number }) => o.rows)];
  fs.rmSync(dir, { recursive: true, force: true });
}
// 3. Источник совпадает с производным путём: что остаётся от исходного файла.
{
  const dir = tmp();
  const src = path.join(dir, "result - A.csv");
  fs.writeFileSync(src, "SKU;Group;Note\n1;A;ВАЖНАЯ ЗАМЕТКА ПОЛЬЗОВАТЕЛЯ\n2;A;вторая заметка\n");
  let error = "";
  try { await split(dir, src); } catch (e) { error = (e as Error).message; }
  out["3 источник = производный путь: ошибка"] = error || "нет ошибки";
  out["3 источник после переноса"] = fs.readFileSync(src, "utf8");
  out["3 каталог резервных копий"] = fs.existsSync(path.join(dir, "backups")) ? list(path.join(dir, "backups")) : "не создан";
  fs.rmSync(dir, { recursive: true, force: true });
}
// 4. Существующий результат разбиения: заменяется ли и есть ли копия.
{
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "in.csv"), "SKU;Group\n1;A\n");
  fs.writeFileSync(path.join(dir, "result - A.csv"), "СТАРЫЕ ДАННЫЕ ПОЛЬЗОВАТЕЛЯ\n");
  const r = await split(dir, path.join(dir, "in.csv"));
  out["4 существующий файл после переноса"] = fs.readFileSync(path.join(dir, "result - A.csv"), "utf8").slice(0, 40);
  out["4 backup в результате / каталог"] = [r.backup, fs.existsSync(path.join(dir, "backups")) ? list(path.join(dir, "backups")) : "не создан"];
  fs.rmSync(dir, { recursive: true, force: true });
}
// 5. Заголовки: какие именно имена получаются.
out["5 uniqueHeaders(['Price','Price','Price (2)'])"] = uniqueHeaders(["Price", "Price", "Price (2)"], []);
out["5 uniqueHeaders(['A','A','A','A (2)'])"] = uniqueHeaders(["A", "A", "A", "A (2)"], []);
// 6. Текстоподобные значения при записи XLSX через writeTableFile: что превращается в число/логическое.
{
  const dir = tmp();
  const samples = ["007", "5", "12.5", "12.50", "1.10", "-0", "1e5", "0x10", "12,5", "true", "TRUE", "False", "1.2.3", " 12.5", "+7.5", "00.5", "10.0", "1/2", "2026-01-05", "NaN", "Infinity"];
  const file = path.join(dir, "t.xlsx");
  await writeTableFile(file, samples.map((_, i) => "c" + i), [samples]);
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  const row = book.worksheets[0].getRow(2);
  const changed: string[] = [];
  samples.forEach((s, i) => {
    const v = row.getCell(i + 1).value;
    if (typeof v !== "string") changed.push(`${JSON.stringify(s)} → ${typeof v} ${String(v)}`);
  });
  out["6 текст → не-текст в XLSX (writeTableFile)"] = changed;
  const back = await readTableFile(file);
  out["6 прочитано обратно (первые значения)"] = back.sheets[0].rows[0].slice(0, 12);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(JSON.stringify(out, null, 1));
