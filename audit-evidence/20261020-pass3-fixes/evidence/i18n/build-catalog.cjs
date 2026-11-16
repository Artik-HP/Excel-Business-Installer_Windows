// Проход 3: сборка src/shared/error-catalog.ts из таблиц переводов tr-*.tsv («русский\tукраинский\tанглийский»).
// Каждый русский ключ сверяется с текстами, которые извлекает scripts/error-messages.cjs: опечатка в ключе — ошибка сборки,
// а не тихо непереведённое сообщение. Ключи, которых нет в коде (тексты из errors.ts, предопределённые варианты), — «дополнительные»
// и печатаются отдельно для просмотра. Проверяется и то, что места подстановки {n} в переводах те же, что в русском тексте.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../../../..");
const { collectErrorMessages } = require(path.join(root, "scripts/error-messages.cjs"));

const rows = [];
for (const name of fs.readdirSync(__dirname).filter((n) => /^tr-\d+\.tsv$/.test(n)).sort()) {
  const lines = fs.readFileSync(path.join(__dirname, name), "utf8").split(/\r?\n/);
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    const cols = line.split("\t");
    if (cols.length !== 3 || cols.some((c) => !c.trim())) throw new Error(`${name}:${i + 1}: нужно три непустых столбца, найдено ${cols.length}`);
    rows.push({ ru: cols[0], uk: cols[1], en: cols[2], where: `${name}:${i + 1}` });
  });
}
const holes = (s) => [...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(",");
const problems = [];
const seen = new Map();
for (const r of rows) {
  if (seen.has(r.ru)) problems.push(`повтор ключа ${JSON.stringify(r.ru)} (${seen.get(r.ru)} и ${r.where})`);
  seen.set(r.ru, r.where);
  for (const lang of ["uk", "en"])
    if (holes(r[lang]) !== holes(r.ru)) problems.push(`${r.where}: подстановки ${lang} «${holes(r[lang])}» ≠ ru «${holes(r.ru)}»`);
  if (/[А-Яа-яЁё]/.test(r.en.replace(/«[^»]*»/g, ""))) problems.push(`${r.where}: в английском переводе кириллица: ${r.en}`);
}
const extracted = new Map();
for (const m of collectErrorMessages()) if (!extracted.has(m.message)) extracted.set(m.message, `${m.file}:${m.line}`);
const missing = [...extracted.keys()].filter((k) => !seen.has(k));
const extra = rows.filter((r) => !extracted.has(r.ru)).map((r) => r.ru);
for (const k of missing) problems.push(`нет перевода: ${JSON.stringify(k)} (${extracted.get(k)})`);
console.log(`переводов: ${rows.length}; сообщений в коде: ${extracted.size}; без перевода: ${missing.length}; дополнительных ключей: ${extra.length}`);
if (extra.length) console.log("дополнительные (нет в извлечённом списке — проверьте, что это не опечатка):\n  " + extra.join("\n  "));
if (problems.length) {
  console.error("\nПРОБЛЕМЫ:\n  " + problems.join("\n  "));
  process.exit(1);
}
const q = (s) => JSON.stringify(s);
const body = rows.map((r) => `  [${q(r.ru)}, ${q(r.uk)}, ${q(r.en)}],`).join("\n");
const out = `// Переводы сообщений об ошибках ядра для украинского и английского интерфейса (замечание O7 аудитов; проход 3, 20.10.2026).
// Ключ — русский текст в точности как в коде; «{0}», «{1}»… — места подстановки (порядок в переводе может отличаться).
// Файл собран из таблиц audit-evidence/20261020-pass3-fixes/evidence/i18n/tr-*.tsv; дальше его можно править прямо здесь.
// Полноту проверяет test/error-i18n.test.ts: русское сообщение в new Error(...) без строки здесь — красный тест
// (список недостающих печатает \`node scripts/error-messages.cjs\`).
export const ERROR_CATALOG: readonly (readonly [ru: string, uk: string, en: string])[] = [
${body}
];
`;
fs.writeFileSync(path.join(root, "src/shared/error-catalog.ts"), out);
console.log(`записано: src/shared/error-catalog.ts (${rows.length} строк)`);
