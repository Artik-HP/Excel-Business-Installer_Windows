import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
const exec = promisify(execFile);
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { BackgroundSettings } = await import(src + "core/background.ts");
const sys = (n: string) => path.join(process.env.SystemRoot ?? "C:\Windows", "System32", n);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-sched-xml-"));
const bg = new BackgroundSettings(dir, sys("cmd.exe"), true);
try {
  await bg.set(true);
  const xml = (await exec(sys("schtasks.exe"), ["/Query", "/TN", bg.taskName, "/XML"], { maxBuffer: 1 << 20 })).stdout;
  console.log(xml.replace(/></g, ">\n<"));
} finally {
  await bg.set(false).catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
}
