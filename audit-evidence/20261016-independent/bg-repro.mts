// Аудит: можно ли выключить фоновый запуск, если задачи в планировщике уже нет (удалена вручную).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const root = "file:///D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows/src/core/";
const { BackgroundSettings } = await import(root + "background.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-bg-"));
const calls: string[] = [];
let taskExists = false;
const command = async (exe: string, args: string[]) => {
  calls.push(`${exe} ${args[0] ?? ""}`);
  if (exe === "whoami.exe") return "DESKTOP\\user\r\n";
  if (args[0] === "/Create") { taskExists = true; return "SUCCESS"; }
  if (args[0] === "/Delete") {
    if (!taskExists) throw new Error("ERROR: The system cannot find the file specified.");
    taskExists = false;
    return "SUCCESS";
  }
  return "";
};
const settings = new BackgroundSettings(dir, "C:\\Program Files\\StoreFlow\\StoreFlow.exe", true, command);
await settings.set(true);
taskExists = false; // пользователь удалил задачу в «Планировщике заданий»
let outcome = "disabled";
try { await settings.set(false); } catch (e) { outcome = "ERROR: " + (e as Error).message; }
console.log(JSON.stringify({ outcome, statusAfter: settings.status(), calls }, null, 1));
fs.rmSync(dir, { recursive: true, force: true });
