// Сравнение двух снимков dist-manifest: какие файлы совпадают побайтово, какие изменились, добавились или исчезли.
// Использование: node compare-manifests.cjs <до.json> <после.json>
const fs = require("node:fs");

const before = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const after = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
const changed = [];
const added = [];
const removed = [];
let same = 0;
for (const name of names) {
  if (!(name in before)) added.push(name);
  else if (!(name in after)) removed.push(name);
  else if (before[name] !== after[name]) changed.push(name);
  else same++;
}
console.log(JSON.stringify({ total: names.length, identical: same, changed, added, removed }, null, 1));
process.exit(changed.length + added.length + removed.length === 0 ? 0 : 1);
