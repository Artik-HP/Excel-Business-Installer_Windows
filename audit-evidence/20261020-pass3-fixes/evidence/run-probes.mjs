// Проход 3: перепрогон проб на итоговом коде — пробы прохода 2 (из его папки) и прохода 3, по одной, последовательно.
// Журналы пишутся в папку прохода 3 (evidence/logs/final-probes/), журналы прохода 2 не перезаписываются. Код выхода 0 = проба довольна;
// пробы без кода выхода (table-read-limits, error-prefix) только печатают — их вывод сохраняется для сравнения.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const tsx = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const out = path.join(here, "logs", "final-probes");
fs.mkdirSync(out, { recursive: true });
const p2 = "audit-evidence/20261019-pass2-remediation/evidence/probes/";
const p3 = "audit-evidence/20261020-pass3-fixes/evidence/probes/";
const probes = [
  ["tsx", p2 + "d9-cloud-csv-repro.mts", "D-9: загрузка из облака в CSV/TSV по настройкам (13 случаев)"],
  ["tsx", p2 + "d9-locked-destination-probe.mts", "D-9: занятый файл — понятный текст, данные целы"],
  ["tsx", p2 + "regex-long-cell-probe.mts", "N-1: регулярное выражение по длинной ячейке"],
  ["tsx", p2 + "regex-guard-probe.mts", "AUDIT-REGEX-01: таймер прерывает выполнение"],
  ["tsx", p2 + "list-limits-probe.mts", "N-4…N-7: итоги и пределы списков в ядре"],
  ["tsx", p2 + "table-read-limits-probe.mts", "границы чтения таблиц (информационная)"],
  ["tsx", p2 + "o15-startup-dialog-probe.mjs", "O15/N-9: запуск на пяти видах повреждённой базы"],
  ["node", p2 + "error-prefix-probe.mjs", "N-10: текст ошибки без приставки Electron (информационная)"],
  ["tsx", p2 + "crash-transfer-probe.mts", "F128: остановка процесса посреди записи результата переноса"],
  ["node", p2 + "crash-ledger-probe.mjs", "F128: остановка процесса посреди серии продаж"],
  ["tsx", p3 + "crash-transfer-cleanup-probe.mts", "проход 3: следы прерванного переноса убираются следующей записью"],
  ["tsx", p3 + "parse-loose-equivalence.mts", "проход 3: быстрый путь разбора чисел = прежняя реализация (3 млн строк)"],
];
const only = process.argv.slice(2);
const results = [];
for (const [runner, file, title] of probes) {
  if (only.length && !only.some((o) => file.includes(o))) continue;
  const name = path.basename(file).replace(/\.\w+$/, "");
  const args = runner === "tsx" ? [tsx, file] : [file];
  const started = Date.now();
  const run = await new Promise((resolve) => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(process.execPath, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let text = "";
    child.stdout.on("data", (b) => (text += b));
    child.stderr.on("data", (b) => (text += b));
    const timer = setTimeout(() => child.kill(), 900000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, text });
    });
  });
  fs.writeFileSync(path.join(out, name + ".log"), run.text);
  const seconds = Math.round((Date.now() - started) / 1000);
  results.push({ name, title, code: run.code, seconds });
  console.log(`${run.code === 0 ? "PASS" : "FAIL"} ${name} (${seconds} с) — ${title}`);
}
fs.writeFileSync(path.join(out, "summary.json"), JSON.stringify(results, null, 1));
const bad = results.filter((r) => r.code !== 0);
console.log(bad.length ? `\nИТОГ: код выхода не 0 у ${bad.length} из ${results.length}: ${bad.map((b) => b.name).join(", ")}` : `\nИТОГ: все ${results.length} проб завершились с кодом 0`);
process.exit(bad.length ? 1 : 0);
