// Сводка .cpuprofile (V8): собственное время по функциям и суммарное (с вызванными) для функций из src/.
// Использование: node summarize-cpuprofile.cjs <файл.cpuprofile> [строк=25]
const fs = require("node:fs");

const file = process.argv[2];
const top = Number(process.argv[3] ?? 25);
const profile = JSON.parse(fs.readFileSync(file, "utf8"));
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
// время каждого образца
const sampleTime = new Map();
const deltas = profile.timeDeltas;
for (let i = 0; i < profile.samples.length; i++) {
  const id = profile.samples[i];
  sampleTime.set(id, (sampleTime.get(id) ?? 0) + (deltas[i] ?? 0));
}
const total = [...sampleTime.values()].reduce((a, b) => a + b, 0);
const key = (n) => {
  const f = n.callFrame;
  const url = (f.url || "").replace(/^file:\/\/\//, "").replace(/.*?\/(src|node_modules)\//, "$1/");
  return `${f.functionName || "(anonymous)"} ${url}:${f.lineNumber + 1}`;
};
const self = new Map();
const inclusive = new Map();
for (const [id, t] of sampleTime) {
  const n = byId.get(id);
  self.set(key(n), (self.get(key(n)) ?? 0) + t);
  // суммарное: по одному разу на ключ вдоль стека
  const seen = new Set();
  let cur = id;
  while (cur !== undefined) {
    const k = key(byId.get(cur));
    if (!seen.has(k)) {
      inclusive.set(k, (inclusive.get(k) ?? 0) + t);
      seen.add(k);
    }
    cur = parent.get(cur);
  }
}
const ms = (us) => (us / 1000).toFixed(0).padStart(7) + " мс";
const pct = (us) => ((us / total) * 100).toFixed(1).padStart(5) + " %";
console.log(`всего ${ms(total)}`);
console.log("\n== собственное время");
for (const [k, t] of [...self].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`${ms(t)} ${pct(t)}  ${k}`);
console.log("\n== суммарное время (функции из src/)");
for (const [k, t] of [...inclusive].filter(([k]) => / src\//.test(k)).sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`${ms(t)} ${pct(t)}  ${k}`);
