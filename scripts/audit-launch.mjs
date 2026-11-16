import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const files = process.argv.slice(2);
const results = [];
for (const executable of files) {
  const env = {
    ...process.env,
    PATH: `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}`,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(process.execPath, ["scripts/smoke.mjs", executable], {
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "",
    error = "";
  child.stdout.on("data", (s) => {
    output += s;
  });
  child.stderr.on("data", (s) => {
    error += s;
  });
  const code = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", resolve);
  });
  results.push({
    executable,
    exitCode: code,
    externalDeveloperRuntimesOnPath: false,
    output,
    error,
  });
}
const report = {
  limitation:
    "This removes developer runtimes from child PATH; it is not a clean Windows VM",
  results,
};
fs.writeFileSync(
  path.resolve("audit-evidence/20261015-technical/launch-minimal-path.json"),
  JSON.stringify(report, null, 2),
);
console.log(
  JSON.stringify(
    results.map((r) => ({
      executable: r.executable,
      exitCode: r.exitCode,
      developerRuntimesOnPath: false,
    })),
    null,
    2,
  ),
);
if (results.some((r) => r.exitCode !== 0)) process.exitCode = 1;
