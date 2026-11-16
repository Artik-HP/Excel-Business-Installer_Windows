// Одноразовая правка test/number-loose.test.ts: восстановить строку чтения результата (перенос строки попал внутрь регулярного выражения).
const fs = require("node:fs");
const file = "test/number-loose.test.ts";
let s = fs.readFileSync(file, "utf8");
const marker = 'return fs.readFileSync(result.outputs[0].file, "utf8").replace(';
const positions = [];
for (let i = s.indexOf(marker); i >= 0; i = s.indexOf(marker, i + 1)) positions.push(i);
console.log("вхождений:", positions.length);
// второе вхождение — в повреждённом тесте
const at = positions.at(-1);
const endMarker = ".filter(Boolean);";
const end = s.indexOf(endMarker, at) + endMarker.length;
const fixed =
  'return fs.readFileSync(result.outputs[0].file, "utf8").replace(/^\\ufeff/, "").split(/\\r?\\n/).filter(Boolean);';
s = s.slice(0, at) + fixed + s.slice(end);
fs.writeFileSync(file, s);
console.log("исправлено");
