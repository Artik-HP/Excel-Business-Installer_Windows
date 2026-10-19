// Одноразовая правка make-matrix.mjs: отдельный статус для пунктов, проверенных сегодня только чтением кода.
const fs = require("node:fs");
const file = "audit-remediation-results/evidence/make-matrix.mjs";
let s = fs.readFileSync(file, "utf8");
if (!s.includes('CODE: "')) {
  s = s.replace('  PART: "Исправлено частично",', '  CODE: "Исправлено ранее; сегодня проверено только чтением кода",\n  PART: "Исправлено частично",');
}
const ids = ["AUD-04", "F132", "N6", "4.7b", "4.7e"];
for (const id of ids) {
  const start = s.indexOf(`add("${id}",`);
  if (start < 0) throw new Error("нет строки " + id);
  const end = s.indexOf("\n", start);
  const line = s.slice(start, end);
  if (!line.includes('"PRIOR"')) throw new Error("статус не PRIOR у " + id);
  s = s.slice(0, start) + line.replace('"PRIOR"', '"CODE"') + s.slice(end);
}
fs.writeFileSync(file, s);
console.log("ok");
