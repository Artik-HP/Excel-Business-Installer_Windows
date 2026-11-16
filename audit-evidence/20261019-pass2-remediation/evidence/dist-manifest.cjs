// Снимок SHA-256 всех файлов каталога dist (результат `npm run build`) в JSON. Нужен, чтобы доказать: правка, сделанная после сборки,
// не изменила собранный код (Vite/esbuild убирают пробелы, значит правка только отступов даёт побайтово ту же сборку).
// Использование: node dist-manifest.cjs <каталог> <файл.json>
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = process.argv[2];
const out = process.argv[3];
if (!root || !out) throw new Error("Использование: node dist-manifest.cjs <каталог> <файл.json>");

function walk(dir, list = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, list);
    else list.push(full);
  }
  return list;
}

const files = walk(root).sort();
const manifest = {};
for (const file of files) {
  manifest[path.relative(root, file).split(path.sep).join("/")] = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
fs.writeFileSync(out, JSON.stringify(manifest, null, 1));
const times = files.map((file) => fs.statSync(file).mtimeMs);
console.log(`files: ${files.length}; newest: ${new Date(Math.max(...times)).toLocaleString("ru-RU")}; oldest: ${new Date(Math.min(...times)).toLocaleString("ru-RU")}`);
