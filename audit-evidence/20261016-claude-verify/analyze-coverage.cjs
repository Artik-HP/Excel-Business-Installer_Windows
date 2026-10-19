// Разбор coverage-final.json (v8 → Istanbul): функции, которые не исполняются ни одним тестом.
// Запуск: node analyze-coverage.cjs <путь к coverage-final.json> <куда записать список>
const fs = require("fs");
const path = require("path");
const [, , input, output] = process.argv;
const cov = JSON.parse(fs.readFileSync(input, "utf8"));
const rows = [];
for (const [file, d] of Object.entries(cov)) {
  const rel = file.split(path.sep).join("/").replace(/^.*Excel-Business-Installer_Windows\//, "");
  for (const [id, fn] of Object.entries(d.fnMap)) rows.push({ file: rel, name: fn.name, line: fn.loc.start.line, calls: d.f[id] });
}
const zone = (f) =>
  f.startsWith("src/core/") ? "core" : f.startsWith("src/shared/") ? "shared" : f.startsWith("src/renderer/") ? "renderer" : f === "src/main.ts" || f === "src/preload.ts" ? "main/preload" : "other";
const agg = {};
for (const r of rows) {
  const a = (agg[zone(r.file)] ??= { total: 0, run: 0 });
  a.total++;
  if (r.calls > 0) a.run++;
}
console.log(JSON.stringify(agg));
const unrun = rows.filter((r) => r.calls === 0 && ["core", "shared"].includes(zone(r.file)));
console.log("не исполняются в core+shared:", unrun.length);
const byFile = {};
for (const r of unrun) (byFile[r.file] ??= []).push(r.name + ":" + r.line);
for (const [f, l] of Object.entries(byFile).sort((a, b) => b[1].length - a[1].length))
  console.log(String(l.length).padStart(3), f.replace("src/", ""), "→", l.slice(0, 9).join(", ") + (l.length > 9 ? " …" : ""));
fs.writeFileSync(output, JSON.stringify(unrun, null, 1));
