// Кто вызывает функцию в .cpuprofile: для узлов с данным именем печатает цепочку вызывающих и собственное время.
// Использование: node callers-cpuprofile.cjs <файл.cpuprofile> "<имя функции>" [глубина=6]
const fs = require("node:fs");
const [file, name, depthArg] = process.argv.slice(2);
const depth = Number(depthArg ?? 6);
const profile = JSON.parse(fs.readFileSync(file, "utf8"));
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const time = new Map();
for (let i = 0; i < profile.samples.length; i++) time.set(profile.samples[i], (time.get(profile.samples[i]) ?? 0) + (profile.timeDeltas[i] ?? 0));
const label = (n) => `${n.callFrame.functionName || "(anonymous)"} ${(n.callFrame.url || "").replace(/.*?\/(src|node_modules)\//, "$1/")}:${n.callFrame.lineNumber + 1}:${n.callFrame.columnNumber + 1}`;
const chains = new Map();
for (const n of profile.nodes) {
  if ((n.callFrame.functionName || "") !== name) continue;
  const t = time.get(n.id) ?? 0;
  if (!t) continue;
  const chain = [];
  let cur = parent.get(n.id);
  while (cur !== undefined && chain.length < depth) {
    chain.push(label(byId.get(cur)));
    cur = parent.get(cur);
  }
  const key = chain.join("  <-  ");
  chains.set(key, (chains.get(key) ?? 0) + t);
}
for (const [k, t] of [...chains].sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`${(t / 1000).toFixed(0)} мс  ${k}\n`);
