// Аудит: мутационный фаззинг читателей файлов. Исходные образцы строятся в памяти, затем портятся (обрезка, замена,
// вставка и удаление байтов). Допустимый исход — успех или понятная ошибка; внутренние ошибки и медленные
// файлы (> 3 с) — дефекты. Рабочие файлы пользователя не используются.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import * as XLSX from "xlsx";
const root = "file:///D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/src/core/table/";
const { readTableFile, writeTableFile } = await import(root + "formats.ts");

function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-fuzz-formats-"));
const rows = Array.from({ length: 60 }, (_, i) => [`SKU-${i}`, `Товар ${i} <&> "q"`, String(i * 1.5), i % 2 ? "true" : "", `2026-01-${String((i % 28) + 1).padStart(2, "0")}`]);
const headers = ["SKU", "Название", "Цена", "Флаг", "Дата"];
const samples: { ext: string; bytes: Buffer }[] = [];

// XLSX с общими строками (как из Excel) и потоковый
{
  const wb = new ExcelJS.Workbook();
  const sh = wb.addWorksheet("Data");
  sh.addRow(headers);
  rows.forEach((r) => sh.addRow(r));
  const file = path.join(dir, "shared.xlsx");
  await wb.xlsx.writeFile(file);
  samples.push({ ext: ".xlsx", bytes: fs.readFileSync(file) });
  const streamFile = path.join(dir, "stream.xlsx");
  await writeTableFile(streamFile, headers, rows);
  samples.push({ ext: ".xlsx", bytes: fs.readFileSync(streamFile) });
}
// XLS, XLSB, ODS через SheetJS
{
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows.map((r) => [r[0], r[1], Number(r[2]), r[3] === "true", r[4]])]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Data");
  for (const [bookType, ext] of [["biff8", ".xls"], ["xlsb", ".xlsb"], ["ods", ".ods"]] as const)
    samples.push({ ext, bytes: Buffer.from(XLSX.write(wb, { type: "buffer", bookType })) });
}
// текстовые форматы
const csv = [headers.join(";"), ...rows.map((r) => r.map((c) => (c.includes('"') ? `"${c.replaceAll('"', '""')}"` : c)).join(";"))].join("\r\n");
samples.push({ ext: ".csv", bytes: Buffer.from(csv, "utf8") });
samples.push({ ext: ".csv", bytes: Buffer.from("\ufeff" + csv, "utf16le") });
samples.push({ ext: ".tsv", bytes: Buffer.from(csv.replaceAll(";", "\t"), "utf8") });
samples.push({ ext: ".json", bytes: Buffer.from(JSON.stringify(rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]]))))) });
samples.push({ ext: ".xml", bytes: Buffer.from(`<?xml version="1.0"?><rows>${rows.map((r) => `<row>${headers.map((h, i) => `<${h}>${r[i].replace(/[<&]/g, "x")}</${h}>`).join("")}</row>`).join("")}</rows>`) });
samples.push({ ext: ".html", bytes: Buffer.from(`<table><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c.replace(/[<&]/g, "x")}</td>`).join("")}</tr>`).join("")}</table>`) });
samples.push({ ext: ".sql", bytes: Buffer.from(`CREATE TABLE t(a,b,c,d,e);\n${rows.map((r) => `INSERT INTO t VALUES (${r.map((c) => `'${c.replaceAll("'", "''")}'`).join(",")});`).join("\n")}`) });

const internal = /TypeError|RangeError|ReferenceError|Cannot read|is not a function|is not iterable|undefined|Invalid array length|Maximum call stack|heap|\[object/i;
function mutate(src: Buffer, r: () => number): Buffer {
  const b = Buffer.from(src);
  const mode = Math.floor(r() * 6);
  if (mode === 0) return b.subarray(0, Math.floor(r() * b.length));
  if (mode === 1) { for (let i = 0; i < 1 + Math.floor(r() * 20); i++) b[Math.floor(r() * b.length)] = Math.floor(r() * 256); return b; }
  if (mode === 2) { const at = Math.floor(r() * b.length); return Buffer.concat([b.subarray(0, at), Buffer.from(Array.from({ length: 1 + Math.floor(r() * 64) }, () => Math.floor(r() * 256))), b.subarray(at)]); }
  if (mode === 3) { const at = Math.floor(r() * b.length), n = Math.floor(r() * 200); return Buffer.concat([b.subarray(0, at), b.subarray(at + n)]); }
  if (mode === 4) { const at = Math.floor(r() * b.length), n = 1 + Math.floor(r() * 400); return Buffer.concat([b.subarray(0, at), b.subarray(at, at + n), b.subarray(at, at + n), b.subarray(at + n)]); }
  b.fill(0, Math.floor(r() * b.length), undefined); return b;
}
const stats = { total: 0, ok: 0, controlled: 0 };
const bad: { ext: string; kind: string; message: string; ms?: number }[] = [];
const started = Date.now();
let n = 0;
for (const [si, sample] of samples.entries()) {
  const r = rng(1000 + si);
  for (let i = 0; i < 300; i++) {
    const file = path.join(dir, `m${n++}${sample.ext}`);
    fs.writeFileSync(file, mutate(sample.bytes, r));
    stats.total++;
    const t = Date.now();
    try {
      await readTableFile(file, {});
      stats.ok++;
    } catch (e) {
      const message = String((e as Error)?.message ?? e);
      const wrapped = message.startsWith("Не удалось прочитать");
      if (wrapped) { stats.controlled++; const cause = message.split("Техническая причина: ")[1] ?? ""; if (/Cannot read|is not a function|not iterable|RangeError|Maximum call/i.test(cause)) bad.push({ ext: sample.ext, kind: "codebug", message: cause.slice(0, 140) }); }
      else if (internal.test(message) || internal.test((e as Error)?.name ?? "")) bad.push({ ext: sample.ext, kind: "internal", message: message.slice(0, 160) });
      else stats.controlled++;
    }
    const ms = Date.now() - t;
    if (ms > 3000) bad.push({ ext: sample.ext, kind: "slow", message: "", ms });
    fs.rmSync(file, { force: true });
  }
}
fs.rmSync(dir, { recursive: true, force: true });
const groups = new Map<string, number>();
for (const b of bad) groups.set(`${b.ext} ${b.kind}: ${b.message}`, (groups.get(`${b.ext} ${b.kind}: ${b.message}`) ?? 0) + 1);
console.log(JSON.stringify({ seconds: Math.round((Date.now() - started) / 1000), samples: samples.length, ...stats, problems: [...groups.entries()].map(([k, v]) => ({ k, n: v })) }, null, 1));
