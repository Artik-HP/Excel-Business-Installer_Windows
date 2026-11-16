// Мутационная проверка: временно заменить фрагмент кода, прогнать тесты (ожидается КРАСНЫЙ), вернуть файл и сверить SHA-256.
// Использование: node mutate.cjs <mutations.json>; файл — массив { name, file, from, to, tests: [..] } (пути от корня репозитория).
const fs = require("node:fs");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const root = "D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows";
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const list = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let bad = 0;
for (const m of list) {
  const file = `${root}/${m.file}`;
  const original = fs.readFileSync(file);
  const text = original.toString("utf8");
  if (text.split(m.from).length !== 2) {
    console.log(`SKIP ${m.name}: фрагмент не найден или не единственный`);
    bad++;
    continue;
  }
  fs.writeFileSync(file, text.replace(m.from, () => m.to));
  let run;
  try {
    run = spawnSync(process.execPath, [`${root}/node_modules/vitest/vitest.mjs`, "run", ...m.tests], {
      cwd: root,
      encoding: "utf8",
      timeout: 600000,
    });
  } finally {
    fs.writeFileSync(file, original);
  }
  const restored = sha(fs.readFileSync(file)) === sha(original);
  const out = (run.stdout || "") + (run.stderr || "");
  const failed = run.status !== 0;
  const summary = (out.match(/Tests\s+.*$/m) || ["?"])[0].trim();
  console.log(`${failed ? "CAUGHT" : "MISSED"} ${m.name} — ${summary}; файл возвращён: ${restored}`);
  if (!failed || !restored) bad++;
}
process.exit(bad ? 1 : 0);
