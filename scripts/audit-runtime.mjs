// Isolated packaged smoke check. --smoke creates its own temporary userData.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
const [executable, output] = process.argv.slice(2);
if (!executable || !output) throw new Error("Absolute EXE path and evidence directory required");
const runId = randomUUID();
const env = { ...process.env, STOREFLOW_SMOKE_RUN_ID: runId,
  PATH: `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}` };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(executable, ["--smoke"], { env, windowsHide: true, stdio: "pipe" });
let log = "";
child.stdout.on("data", (chunk) => { log += chunk; });
child.stderr.on("data", (chunk) => { log += chunk; });
const timer = setTimeout(() => child.kill(), 120000);
let exitCode;
try {
  exitCode = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
} finally { clearTimeout(timer); }
if (exitCode !== 0) throw new Error(`Packaged smoke failed (${exitCode}): ${log}`);
let result;
for (const dir of fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("storeflow-smoke-"))) {
  const file = path.join(os.tmpdir(), dir, "smoke.json");
  if (!fs.existsSync(file)) continue;
  const candidate = JSON.parse(fs.readFileSync(file, "utf8"));
  if (candidate.runId === runId) { result = candidate; break; }
}
if (!result?.ok) throw new Error("No matching smoke confirmation");
fs.mkdirSync(output, { recursive: true });
const name = path.basename(executable).includes("Portable") ? "portable" : "unpacked";
fs.copyFileSync(result.screenshot, path.join(output, `${name}.png`));
fs.writeFileSync(path.join(output, `${name}.json`), JSON.stringify({ executable, exitCode,
  developerRuntimesOnPath: false, limitation: "Current host with system-only PATH, not a clean OS", ...result }, null, 2));
console.log(JSON.stringify({ executable, exitCode, ok: result.ok, developerRuntimesOnPath: false }));
