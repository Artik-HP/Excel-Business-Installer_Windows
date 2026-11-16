import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
/** Системные программы запускаются по полному пути из System32, а не по имени (порядок поиска CreateProcess). */
const systemExe = (name: string) =>
  process.platform === "win32"
    ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", name)
    : name;
const xml = (text: string) =>
  text.replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
export function taskXml(executable: string, identity: string) {
  return `<?xml version="1.0" encoding="UTF-16"?><Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><RegistrationInfo><Description>StoreFlow background workflows for the current Windows user</Description></RegistrationInfo><Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${xml(identity)}</UserId></LogonTrigger></Triggers><Principals><Principal id="Author"><UserId>${xml(identity)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals><Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><StartWhenAvailable>true</StartWhenAvailable><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Hidden>true</Hidden><RestartOnFailure><Interval>PT1M</Interval><Count>3</Count></RestartOnFailure></Settings><Actions Context="Author"><Exec><Command>${xml(executable)}</Command><Arguments>--background --background-worker</Arguments><WorkingDirectory>${xml(path.dirname(executable))}</WorkingDirectory></Exec></Actions></Task>`;
}
export class BackgroundSettings {
  private file: string;
  readonly taskName: string;
  constructor(
    private directory: string,
    private executable: string,
    private installed: boolean,
    private command = async (exe: string, args: string[]) => {
      const result = await exec(systemExe(exe), args, {
        windowsHide: true,
        timeout: 30000,
      });
      return result.stdout;
    },
  ) {
    this.file = path.join(directory, "background.json");
    this.taskName =
      "StoreFlow Background " +
      createHash("sha256")
        .update(directory.toLowerCase())
        .digest("hex")
        .slice(0, 12);
  }
  get enabled() {
    try {
      return JSON.parse(fs.readFileSync(this.file, "utf8")).enabled === true;
    } catch {
      return false;
    }
  }
  status() {
    return {
      enabled: this.enabled,
      available: this.installed && process.platform === "win32",
      taskName: this.taskName,
    };
  }
  /** Есть ли наша задача в планировщике (проверка не зависит от языка сообщений Windows). */
  private async taskExists(): Promise<boolean> {
    try {
      await this.command("schtasks.exe", ["/Query", "/TN", this.taskName]);
      return true;
    } catch {
      return false;
    }
  }
  async set(enabled: boolean) {
    // Выключение не должно зависеть от файла настроек и от того, что задачу кто-то уже удалил.
    if (
      !enabled &&
      !this.enabled &&
      !(this.installed && process.platform === "win32" && (await this.taskExists()))
    )
      return this.status();
    if (!this.installed || process.platform !== "win32")
      throw new Error(
        "Фоновый автозапуск доступен в установленной Windows-версии; Portable и dev-режим не регистрируют задания",
      );
    if (enabled) {
      const identity = (await this.command("whoami.exe", [])).trim();
      if (!identity || identity.length > 300)
        throw new Error("Не удалось определить пользователя Windows");
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-task-"));
      const file = path.join(folder, "task.xml");
      try {
        fs.writeFileSync(
          file,
          "\ufeff" + taskXml(this.executable, identity),
          "utf16le",
        );
        await this.command("schtasks.exe", [
          "/Create",
          "/TN",
          this.taskName,
          "/XML",
          file,
          "/F",
        ]);
      } finally {
        fs.rmSync(folder, { recursive: true, force: true });
      }
    } else if (await this.taskExists()) {
      await this.command("schtasks.exe", [
        "/Delete",
        "/TN",
        this.taskName,
        "/F",
      ]);
    }
    fs.mkdirSync(this.directory, { recursive: true });
    const temp = this.file + "." + randomUUID() + ".tmp";
    try {
      fs.writeFileSync(
        temp,
        JSON.stringify({
          enabled,
          taskName: this.taskName,
          executable: this.executable,
        }),
      );
      fs.renameSync(temp, this.file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
    return this.status();
  }
}
