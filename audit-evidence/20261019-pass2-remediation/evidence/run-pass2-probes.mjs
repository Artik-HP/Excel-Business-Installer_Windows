// Проход 2: перепрогон проб САМОГО ПРОХОДА 2 на итоговом коде (по одной, последовательно). Код выхода 0 = проба довольна.
// Пробы без кода выхода (table-read-limits, error-prefix) только печатают: их вывод сохраняется для сравнения с прежним журналом.
// Электронные пробы используют собранный `dist` и временные папки данных; рабочую базу не открывают.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const tsx = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const out = path.join(here, "logs", "final-probes");
fs.mkdirSync(out, { recursive: true });
const rel = "audit-evidence/20261019-pass2-remediation/evidence/probes/";
const probes = [
  ["tsx", "d9-cloud-csv-repro.mts", "D-9: загрузка из облака в CSV/TSV по настройкам (13 случаев)"],
  ["tsx", "d9-locked-destination-probe.mts", "D-9: занятый файл — понятный текст, данные целы"],
  ["tsx", "regex-long-cell-probe.mts", "N-1: регулярное выражение по длинной ячейке"],
  ["tsx", "regex-guard-probe.mts", "AUDIT-REGEX-01: таймер прерывает выполнение"],
  ["tsx", "list-limits-probe.mts", "N-4…N-7: итоги и пределы списков в ядре"],
  ["tsx", "table-read-limits-probe.mts", "границы чтения таблиц (информационная)"],
  // импортирует src/core/service.ts напрямую, поэтому запускается через tsx, а не голым node (первая попытка 23:52 упала на разборе TypeScript)
  ["tsx", "o15-startup-dialog-probe.mjs", "O15/N-9: запуск на пяти видах повреждённой базы"],
  // o15-after-dialog-probe.mjs сюда не входит: это проба ДО исправления (читает окно программы, которое оставалось открытым после окна
  // ошибки). На исправленном коде программа закрывается сама, окно читать нечего — проба «падает» по своему устройству (журнал первой попытки).
  ["node", "error-prefix-probe.mjs", "N-10: текст ошибки без приставки Electron (информационная)"],
  ["tsx", "crash-transfer-probe.mts", "F128: остановка процесса посреди записи результата переноса"],
  ["node", "crash-ledger-probe.mjs", "F128: остановка процесса посреди серии продаж"],
];
const only = process.argv.slice(2);
const results = [];
for (const [runner, file, title] of probes) {
  if (only.length && !only.some((o) => file.includes(o))) continue;
  const name = file.replace(/\.\w+$/, "");
  const args = runner === "tsx" ? [tsx, rel + file] : [rel + file];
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
