// Печатает исходные строки неисполняемых функций (кроме expr.ts и worker.ts) для ручного разбора.
const fs = require("fs");
const list = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const skip = new Set(["src/core/table/expr.ts", "src/core/worker.ts"]);
const cache = {};
const read = (f) => (cache[f] ??= fs.readFileSync(f, "utf8").split(/\r?\n/));
let lastFile = "";
for (const r of list.filter((r) => !skip.has(r.file)).sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1))) {
  if (r.file !== lastFile) { console.log("\n== " + r.file); lastFile = r.file; }
  const lines = read(r.file);
  const text = lines.slice(r.line - 1, r.line + 2).map((l) => l.trim()).join(" ⏎ ").slice(0, 170);
  console.log(`  ${String(r.line).padStart(4)} ${r.name.padEnd(18)} ${text}`);
}
