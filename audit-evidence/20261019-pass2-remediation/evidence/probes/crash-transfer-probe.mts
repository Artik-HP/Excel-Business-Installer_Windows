// F128 (проход 2): жёсткая остановка процесса посреди записи результата переноса в уже существующий файл.
// Проверяется атомарность замены: после остановки результат — либо прежний файл, либо полный новый, но не обрывок;
// затем смотрится, какие следы остаются в папке. Это остановка процесса, а не потеря питания (см. оговорку в crash-ledger-probe).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import * as XLSX from "xlsx";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const tsx = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const ROWS = 60000;
const RUNS = Number(process.env.RUNS ?? 12);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-crash-tr-"));
const out = path.join(dir, "result.xlsx");
const sha = (f: string) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const rowCount = (f: string) => { const sheet = XLSX.read(fs.readFileSync(f), { type: "buffer" }); const ws = sheet.Sheets[sheet.SheetNames[0]]; return XLSX.utils.sheet_to_json(ws, { header: 1 }).length - 1; };

// прежний результат: небольшой файл, чтобы отличать его от нового
{
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Артикул", "Товар"], ...Array.from({ length: 500 }, (_, i) => ["OLD-" + i, "Старая строка " + i])]), "Данные");
  fs.writeFileSync(out, XLSX.write(book, { type: "buffer", bookType: "xlsx" }));
}
const oldHash = sha(out);
const oldRows = rowCount(out);
let bad = 0;
const leftovers = new Set<string>();

function run(killAfterMs: number | null) {
  return new Promise<{ killed: boolean; finished: boolean }>((resolve) => {
    const child = spawn(process.execPath, [tsx, path.join(here, "crash-transfer-child.mts"), dir, String(ROWS), "result.xlsx"], { stdio: ["ignore", "pipe", "inherit"], cwd: root, windowsHide: true });
    let ready = false, finished = false, killed = false;
    child.stdout.on("data", (b) => {
      const text = b.toString();
      if (text.includes("DONE")) finished = true;
      if (!ready && text.includes("READY")) {
        ready = true;
        if (killAfterMs !== null) setTimeout(() => { killed = true; child.kill("SIGKILL"); }, killAfterMs);
      }
    });
    child.on("exit", () => resolve({ killed, finished }));
  });
}

// полный прогон без остановки: образец нового результата и оценка времени
const t0 = Date.now();
const full = await run(null);
const fullMs = Date.now() - t0;
const newRows = rowCount(out);
console.log(`полный прогон: ${full.finished ? "завершён" : "НЕ ЗАВЕРШЁН"} за ${fullMs} мс, в результате ${newRows} строк (прежний файл: ${oldRows})`);
if (!full.finished || newRows !== ROWS) { console.log("ПРОБЛЕМА: образцовый прогон не удался"); process.exit(1); }
for (let i = 1; i <= RUNS; i++) {
  // вернуть прежний файл
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Артикул", "Товар"], ...Array.from({ length: 500 }, (_, k) => ["OLD-" + k, "Старая строка " + k])]), "Данные");
  fs.writeFileSync(out, XLSX.write(book, { type: "buffer", bookType: "xlsx" }));
  const before = sha(out);
  const delay = Math.floor(Math.random() * (fullMs * 0.9));
  const r = await run(delay);
  await new Promise((res) => setTimeout(res, 300));
  const after = fs.existsSync(out) ? sha(out) : "(нет файла)";
  let state: string;
  let ok = true;
  if (after === before) state = "прежний файл цел";
  else {
    try {
      const n = rowCount(out);
      state = n === ROWS ? "полный новый файл" : `ОБРЫВОК: ${n} строк`;
      ok = n === ROWS;
    } catch (e) {
      state = "ФАЙЛ НЕ ЧИТАЕТСЯ: " + String(e).slice(0, 80);
      ok = false;
    }
  }
  const extras = fs.readdirSync(dir).filter((f) => !["src.csv", "result.xlsx", "backups"].includes(f));
  for (const f of extras) leftovers.add(f.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<uuid>"));
  console.log(`остановка ${i}: через ${delay} мс ${r.killed && !r.finished ? "(убит до конца)" : "(успел завершиться)"} → ${state}; лишних файлов в папке: ${extras.length}${extras.length ? " (" + extras.map((f) => f.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<uuid>")).join(", ") + ")" : ""}`);
  if (!ok) bad++;
  for (const f of extras) fs.rmSync(path.join(dir, f), { force: true, recursive: true });
}
console.log(bad ? `\nИТОГ: обрывков/нечитаемых файлов ${bad}` : `\nИТОГ: ${RUNS} остановок, результат всегда прежний или полный новый`);
console.log("виды следов в папке после остановки:", [...leftovers].join("; ") || "нет");
fs.rmSync(dir, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
