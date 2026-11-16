import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
const stage = path.resolve("local-work/stages/20261102-license-system");
const results = [];
for (const name of ["win-unpacked/StoreFlow Business Manager.exe", "StoreFlow-Portable-5.5.0.exe"]) {
  const directory = path.resolve("local-work/profiles/smoke-" + randomUUID()); fs.mkdirSync(directory);
  const runId = randomUUID(), file = path.join(stage, "client-release", name);
  const exitCode = await new Promise((resolve, reject) => {
    const env = { ...process.env, TEMP: directory, TMP: directory, STOREFLOW_SMOKE_RUN_ID: runId }; delete env.ELECTRON_RUN_AS_NODE; delete env.NODE_OPTIONS;
    const log = fs.openSync(path.join(directory, "process.log"), "wx");
    const child = spawn(file, ["--smoke"], { windowsHide: true, stdio: ["ignore", log, log], env });
    const timer = setTimeout(() => { child.kill(); reject(Error("Smoke timeout; only its own launcher was stopped")); }, 60000);
    child.on("error", error => { clearTimeout(timer); fs.closeSync(log); reject(error); });
    child.on("exit", code => { clearTimeout(timer); fs.closeSync(log); resolve(code); });
  });
  assert.equal(exitCode, 0);
  const records = fs.readdirSync(directory).filter(n => n.startsWith("storeflow-smoke-")).map(n => path.join(directory, n, "smoke.json")).filter(n => fs.existsSync(n));
  const receipts = records.map(n => ({ file: n, ...JSON.parse(fs.readFileSync(n)) })).filter(n => n.runId === runId);
  assert.equal(receipts.length, 1); assert.equal(receipts[0].ok, true); assert(fs.statSync(receipts[0].screenshot).size > 0);
  results.push({ artifact: name, exitCode, runId, receipt: receipts[0].file, screenshot: receipts[0].screenshot, ownTemporaryProfile: true });
}
const result = { ok: true, checkedAt: new Date().toISOString(), results };
fs.writeFileSync(path.join(stage, "SMOKE.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
