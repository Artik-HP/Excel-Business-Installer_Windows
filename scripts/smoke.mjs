import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
const exe = process.argv[2];
if (!exe) throw new Error("Укажите полный путь к EXE");
const before = new Set(
  fs.readdirSync(os.tmpdir()).filter((s) => s.startsWith("storeflow-smoke-")),
);
const runId = randomUUID();
const env = { ...process.env, STOREFLOW_SMOKE_RUN_ID: runId };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(exe, ["--smoke"], {
  env,
  windowsHide: true,
  stdio: "pipe",
});
let output = "";
child.stdout.on("data", (d) => (output += d));
child.stderr.on("data", (d) => (output += d));
const code = await new Promise((resolve, reject) => {
  child.on("error", reject);
  child.on("exit", resolve);
});
if (code !== 0) throw new Error("EXE exit " + code + " " + output);
let result;
let resultDir;
for (let i = 0; i < 100; i++) {
  const dirs = fs
    .readdirSync(os.tmpdir())
    .filter((s) => s.startsWith("storeflow-smoke-") && !before.has(s));
  for (const dir of dirs) {
    const file = path.join(os.tmpdir(), dir, "smoke.json");
    if (fs.existsSync(file)) {
      const candidate = JSON.parse(fs.readFileSync(file, "utf8"));
      if (candidate.runId === runId) {
        result = candidate;
        resultDir = path.join(os.tmpdir(), dir);
      }
    }
  }
  if (result) break;
  await new Promise((resolve) => setTimeout(resolve, 200));
}
if (!result?.ok) throw new Error("Нет подтверждения запуска: " + output);
// Снимок — иллюстрация документации (отслеживаемый файл): он обновляется только по запросу
// (STOREFLOW_UPDATE_SCREENSHOTS=1), иначе кладётся в test-results/screenshots, чтобы проверка не меняла рабочее дерево.
const shotDir =
  process.env.STOREFLOW_UPDATE_SCREENSHOTS === "1"
    ? "docs/screenshots"
    : path.join("test-results", "screenshots");
fs.mkdirSync(shotDir, { recursive: true });
const shot = path.join(
  shotDir,
  "packaged-" +
    (path.basename(exe).includes("Portable") ? "portable" : "installed") +
    ".png",
);
fs.copyFileSync(result.screenshot, shot);
console.log(JSON.stringify({ exe, ...result, screenshot: shot }, null, 2));
removeSmokeProfile(resultDir);

// Временный профиль запуска (`--smoke` создаёт его сам: база, кэш Chromium, снимок) после копирования снимка не нужен;
// без уборки каждый запуск оставлял в %TEMP% папку storeflow-smoke-* в ~8 МБ. Удаляется только папка, чей smoke.json
// несёт runId этого запуска. Неудачная уборка проверку не валит: дочерние процессы Chromium могут ещё держать файлы.
function removeSmokeProfile(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (error) {
    console.warn("Не удалось убрать временную папку " + dir + ": " + error.message);
  }
}
