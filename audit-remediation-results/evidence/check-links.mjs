// Проверка относительных ссылок в отчётах папки audit-remediation-results и упоминаний файлов в обратных кавычках.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = path.join(root, "audit-remediation-results");
const docs = fs.readdirSync(dir).filter((f) => f.endsWith(".md"));
let bad = 0;
for (const doc of docs) {
  const text = fs.readFileSync(path.join(dir, doc), "utf8");
  for (const m of text.matchAll(/\]\(([^)#\s]+)\)/g)) {
    const target = m[1];
    if (/^https?:/.test(target)) continue;
    const full = path.resolve(dir, target);
    if (!fs.existsSync(full)) { console.log(`${doc}: ссылка не найдена: ${target}`); bad++; }
  }
  for (const m of text.matchAll(/`((?:src|test|docs|scripts|audit-evidence|audit-remediation-results)\/[A-Za-z0-9_./\-]+\.[a-z]{2,4})`/g)) {
    const full = path.join(root, m[1]);
    if (!fs.existsSync(full)) { console.log(`${doc}: файл не найден: ${m[1]}`); bad++; }
  }
}
console.log(bad ? `проблем: ${bad}` : "все ссылки и упомянутые файлы существуют");
