// Мутация окна: заменить фрагмент, пересобрать, прогнать один UI-тест (ожидается КРАСНЫЙ), вернуть файл, пересобрать, сверить SHA-256.
const fs = require("node:fs");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const root = "D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows";
const [file, from, to, spec, grep] = [
  "src/renderer/Integrations.tsx",
  "setStatus({ ok: r.ok, text: localizedMessage(r.message) });",
  "setStatus({ ok: r.ok, text: r.message });",
  "test/ui/integrations.spec.ts",
  "interface language",
];
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const full = `${root}/${file}`;
const original = fs.readFileSync(full);
if (original.toString("utf8").split(from).length !== 2) throw new Error("фрагмент не найден");
const sh = (cmd) => spawnSync(cmd, { cwd: root, shell: true, encoding: "utf8", timeout: 600000 });
let run;
try {
  fs.writeFileSync(full, original.toString("utf8").replace(from, () => to));
  const b = sh("npm run build");
  if (b.status !== 0) throw new Error("сборка мутанта: " + b.stderr.slice(-500));
  run = sh(`npx playwright test ${spec} -g "${grep}" --reporter=line`);
} finally {
  fs.writeFileSync(full, original);
}
const restored = sha(fs.readFileSync(full)) === sha(original);
const rebuilt = sh("npm run build").status === 0;
const out = (run.stdout || "") + (run.stderr || "");
console.log(`${run.status !== 0 ? "CAUGHT" : "MISSED"} renderer: test result shown without translation — ${(out.match(/\d+ (passed|failed).*/g) || []).join("; ")}; файл возвращён: ${restored}; пересборка: ${rebuilt}`);
process.exit(run.status !== 0 && restored && rebuilt ? 0 : 1);
