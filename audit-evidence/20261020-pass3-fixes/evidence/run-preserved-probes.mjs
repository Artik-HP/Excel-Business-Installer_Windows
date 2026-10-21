// Проход 3 (копия запускателя прохода 2, журналы — в папку прохода 3): перепрогон проб прохода 1 и аудита 16.10, которые защищают ранее исправленное поведение (ведущие нули в артикулах,
// «шум» чисел Excel, даты, цены из прайс-листа, настройки CSV, атомарность и сохранение стоимости в перемещениях, дружелюбные ошибки
// файлов, фазз-прогон 9 000 операций учёта). Каждая проба запускается как есть (tsx), её код выхода и хвост вывода сохраняются.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const tsx = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const out = path.join(here, "logs", "preserved-probes");
fs.mkdirSync(out, { recursive: true });
const p1 = "audit-remediation-results/evidence/probes/";
const probes = [
  [p1 + "rules-leading-zero.mts", "ведущие нули в артикулах (D-1)"],
  [p1 + "float-noise-probe.mts", "двоичный «шум» чисел из формул Excel (D-2)"],
  [p1 + "date-rules-probe.mts", "даты в условиях отбора"],
  [p1 + "excel-dates-probe.mts", "даты Excel и их круговой обмен"],
  [p1 + "price-parse-probe.mts", "цены из прайс-листа не склеиваются (D-6)"],
  [p1 + "scaled-strict-probe.mts", "строгий разбор чисел"],
  [p1 + "edge-inputs-probe.mts", "граничные значения ввода"],
  [p1 + "ledger-transfers-probe.mts", "перемещения: атомарность, повтор, резерв, стоимость (D-3)"],
  [p1 + "locked-file-probe.mts", "занятый файл: понятная ошибка, ничего не повреждено"],
  [p1 + "service-friendly-errors.mts", "понятные тексты ошибок ядра"],
  [p1 + "trading-filters-fuzz.mts", "фазз условий «Торговых таблиц»"],
  [p1 + "trading-scale-probe.mts", "«Торговые таблицы» на большом объёме"],
  ["audit-evidence/20261016-independent/fuzz-ledger.mts", "9 000 случайных операций учёта с проверкой инвариантов"],
];
const only = process.argv.slice(2);
const results = [];
for (const [file, title] of probes) {
  if (only.length && !only.some((o) => file.includes(o))) continue;
  const name = path.basename(file).replace(/\.\w+$/, "");
  const started = Date.now();
  const run = await new Promise((resolve) => {
    const child = spawn(process.execPath, [tsx, file], { cwd: root, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let text = "";
    child.stdout.on("data", (b) => (text += b));
    child.stderr.on("data", (b) => (text += b));
    const timer = setTimeout(() => child.kill(), 600000);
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
