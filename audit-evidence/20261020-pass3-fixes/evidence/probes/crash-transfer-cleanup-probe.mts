// Проход 3 (20.10.2026): уборка следов прерванного переноса на настоящем процессе.
// 1) Перенос в существующий файл убивается в случайный момент, пока в папке не появится след прерванной записи
//    («.<uuid>.staged.xlsx» или «….<uuid>.tmp») — так было в проходе 2 (1–2 случая из 12).
// 2) Свежий след НЕ должен убираться следующим переносом (он мог бы принадлежать идущей записи): проверяется.
// 3) След «старится» (время изменения на 2 часа назад), и следующий обычный перенос в ту же папку убирает его;
//    результат при этом полный, файлы пользователя рядом не тронуты.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const tsx = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const ROWS = 60000;
const MAX_KILLS = Number(process.env.MAX_KILLS ?? 40);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-crash-clean-"));
const out = path.join(dir, "result.xlsx");
const userFile = path.join(dir, "мой файл.xlsx");
fs.writeFileSync(userFile, "мои данные");
const own = new Set(["src.csv", "result.xlsx", "backups", "мой файл.xlsx"]);
const rowCount = (f: string) => {
  const book = XLSX.read(fs.readFileSync(f), { type: "buffer" });
  return XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1 }).length - 1;
};
const extras = () => fs.readdirSync(dir).filter((f) => !own.has(f));
const mask = (f: string) => f.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<uuid>");

function run(killAfterMs: number | null) {
  return new Promise<{ killed: boolean; finished: boolean }>((resolve) => {
    const child = spawn(process.execPath, [tsx, path.join(here, "crash-transfer-child.mts"), dir, String(ROWS), "result.xlsx"], {
      stdio: ["ignore", "pipe", "inherit"],
      cwd: root,
      windowsHide: true,
    });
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

let failures = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${text}`);
  if (!ok) failures++;
};

const t0 = Date.now();
const first = await run(null);
const fullMs = Date.now() - t0;
check(first.finished && rowCount(out) === ROWS && extras().length === 0, `образцовый перенос: ${fullMs} мс, ${ROWS} строк, следов нет`);

let kills = 0;
let left: string[] = [];
while (kills < MAX_KILLS && left.length === 0) {
  kills++;
  await run(Math.floor(Math.random() * fullMs * 0.9));
  await new Promise((r) => setTimeout(r, 300));
  left = extras();
}
console.log(`остановок до появления следа: ${kills}; следы: ${left.map(mask).join(", ") || "нет"}`);
if (!left.length) {
  console.log(`за ${MAX_KILLS} остановок след не появился — проба не может проверить уборку (это не ошибка программы)`);
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(2);
}

// свежий след: следующий перенос его не трогает
const second = await run(null);
const afterFresh = extras();
check(second.finished && rowCount(out) === ROWS, "перенос рядом со свежим следом завершён, результат полный");
check(left.every((f) => afterFresh.includes(f)), `свежий след остался (${afterFresh.map(mask).join(", ")})`);

// «старим» следы и запускаем перенос снова
const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
for (const f of left) fs.utimesSync(path.join(dir, f), past, past);
const third = await run(null);
const afterOld = extras();
check(third.finished && rowCount(out) === ROWS, "перенос рядом со старым следом завершён, результат полный");
check(afterOld.length === 0, `старые следы убраны (осталось: ${afterOld.map(mask).join(", ") || "ничего"})`);
check(fs.readFileSync(userFile, "utf8") === "мои данные", "файл пользователя рядом не тронут");

console.log(failures ? `\nИТОГ: проблем ${failures}` : "\nИТОГ: следы прерванного переноса убираются, свежие и чужие файлы целы");
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
