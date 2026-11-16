// Запуск portable-сборки с --smoke и поиск результата по идентификатору запуска (STOREFLOW_SMOKE_RUN_ID) в smoke.json.
// Обёртка portable не пробрасывает стандартный вывод дочернего процесса, поэтому разбор вывода, как в post-run.ps1, ложно сообщает
// о сбое (так было и в проходе 1). В отличие от scripts/smoke.mjs, снимок НЕ копируется в отслеживаемые docs/screenshots.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const exe = process.argv[2];
const out = process.argv[3];
if (!exe) throw new Error("Укажите полный путь к EXE");
const before = new Set(fs.readdirSync(os.tmpdir()).filter((s) => s.startsWith("storeflow-smoke-")));
const runId = randomUUID();
const env = { ...process.env, STOREFLOW_SMOKE_RUN_ID: runId };
delete env.ELECTRON_RUN_AS_NODE;
const started = Date.now();
const child = spawn(exe, ["--smoke"], { env, windowsHide: true, stdio: "pipe" });
let output = "";
child.stdout.on("data", (d) => (output += d));
child.stderr.on("data", (d) => (output += d));
const code = await new Promise((resolve, reject) => {
  child.on("error", reject);
  child.on("exit", resolve);
});
let result;
for (let i = 0; i < 100 && !result; i++) {
  for (const dir of fs.readdirSync(os.tmpdir()).filter((s) => s.startsWith("storeflow-smoke-") && !before.has(s))) {
    const file = path.join(os.tmpdir(), dir, "smoke.json");
    if (fs.existsSync(file)) {
      const candidate = JSON.parse(fs.readFileSync(file, "utf8"));
      if (candidate.runId === runId) result = { ...candidate, dir: path.join(os.tmpdir(), dir) };
    }
  }
  if (!result) await new Promise((resolve) => setTimeout(resolve, 200));
}
const summary = { exe, exitCode: code, ok: Boolean(result?.ok), seconds: Math.round((Date.now() - started) / 100) / 10, platform: result?.platform, electron: result?.versions?.electron, node: result?.versions?.node };
if (out && result?.screenshot && fs.existsSync(result.screenshot)) {
  fs.copyFileSync(result.screenshot, out.replace(/\.json$/, ".png"));
  summary.screenshot = out.replace(/\.json$/, ".png");
}
if (out) fs.writeFileSync(out, JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
// каталог smoke этого запуска — временный, наш: убираем
if (result?.dir && path.basename(result.dir).startsWith("storeflow-smoke-")) fs.rmSync(result.dir, { recursive: true, force: true });
process.exit(summary.ok && code === 0 ? 0 : 1);
