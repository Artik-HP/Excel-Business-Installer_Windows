// O7: опись текстов ядра, которые пользователь может увидеть, и заголовков выгрузок. Только чтение исходников.
// Считает вызовы Error(...) со строковым или шаблонным аргументом: сколько на кириллице и сколько без неё, по модулям;
// отдельно — какие модули уже понимают язык (документы, помощник, сценарии) и какие заголовки задают выгрузки.
import fs from "node:fs";
import path from "node:path";
const root = path.resolve("src/core");
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.ts$/.test(e.name)) files.push(p);
  }
})(root);
const cyr = /[А-Яа-яЁёІіЇїЄє]/;
const byModule = new Map();
let total = 0, russian = 0, latin = 0;
const examples = [];
for (const file of files) {
  const text = fs.readFileSync(file, "utf8");
  const module = path.relative(root, file).split(path.sep)[0].replace(/\.ts$/, "");
  const re = /new\s+(?:Error|ExprError|[A-Za-z]*Error)\(\s*([`"'])((?:\\.|(?!\1)[^\\])*)\1/g;
  let m;
  while ((m = re.exec(text))) {
    total++;
    const entry = byModule.get(module) ?? { ru: 0, other: 0 };
    if (cyr.test(m[2])) {
      russian++;
      entry.ru++;
      if (module === "ledger" && examples.length < 8) examples.push(m[2].replace(/\s+/g, " ").slice(0, 90));
    } else {
      latin++;
      entry.other++;
    }
    byModule.set(module, entry);
  }
}
console.log(`Всего вызовов Error(...) со строкой в src/core: ${total}; на кириллице: ${russian}; без кириллицы: ${latin}\n`);
console.log("по модулям (кириллица / прочее):");
for (const [module, v] of [...byModule].sort((a, b) => b[1].ru - a[1].ru).slice(0, 20)) console.log(`  ${module.padEnd(16)} ${String(v.ru).padStart(4)} / ${v.other}`);
console.log("\nпримеры из учётного ядра (то, что увидит продавец):");
for (const e of examples) console.log("  · " + e);
// модули, понимающие язык
const langAware = files.filter((f) => /\b(lang|language)\b/.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(root, f).replaceAll("\\", "/"));
console.log("\nмодули, уже учитывающие язык интерфейса (lang/language): " + langAware.join(", "));
// заголовки отчётов
const analytics = fs.readFileSync(path.join(root, "analytics.ts"), "utf8");
const headers = [...analytics.matchAll(/headers:\s*\[([^\]]*)\]/g)].map((m) => m[1].replace(/\s+/g, " ").slice(0, 120));
console.log(`\nзаголовки выгрузок отчётов в analytics.ts (${headers.length} наборов), примеры:`);
for (const h of headers.slice(0, 5)) console.log("  · " + h);
