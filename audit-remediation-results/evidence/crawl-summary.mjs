// Сводка обхода кнопок: сколько нажатий, статусы, технические тексты ошибок, ошибки консоли.
// Запуск: node audit-remediation-results/evidence/crawl-summary.mjs [файл.json]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const file = process.argv[2] ?? path.join(here, "button-crawl-19-10.json");
const rows = JSON.parse(fs.readFileSync(file, "utf8"));
const technical = /SQLITE|constraint failed|TypeError|ReferenceError|undefined|\[object|NaN|Cannot read|is not a function|ERR_|ENOENT|EACCES|at .*\(.*:\d+:\d+\)/i;
const by = {};
const sections = {};
let technicalTexts = 0;
let withErrors = 0;
let consoleErrors = 0;
const problems = [];
for (const r of rows) {
  by[r.status] = (by[r.status] ?? 0) + 1;
  sections[r.section] = (sections[r.section] ?? 0) + 1;
  const texts = [...(r.alerts ?? []), ...(r.errors ?? []).map((e) => (typeof e === "string" ? e : JSON.stringify(e)))];
  if ((r.errors ?? []).length) withErrors++;
  for (const t of texts) {
    if (technical.test(String(t))) {
      technicalTexts++;
      problems.push({ section: r.section, view: r.view, text: r.text, message: String(t).slice(0, 200) });
    }
  }
  if (r.consoleErrors?.length) consoleErrors += r.consoleErrors.length;
}
console.log(JSON.stringify({ файл: path.basename(file), нажатий: rows.length, разделов: Object.keys(sections).length, поСтатусам: by, строкСОшибками: withErrors, техническихТекстов: technicalTexts, ошибокКонсоли: consoleErrors, проблем: problems.slice(0, 10) }, null, 1));
