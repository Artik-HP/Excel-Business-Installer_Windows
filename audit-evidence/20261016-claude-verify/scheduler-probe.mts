// Проверка фонового автозапуска настоящим Планировщиком заданий Windows (без прав администратора).
// Задача создаётся с уникальным именем, производным от временной папки, запускает безвредный cmd.exe и удаляется в конце.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
const exec = promisify(execFile);
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { BackgroundSettings } = await import(src + "core/background.ts");
type R = { title: string; status: "PASS" | "FAIL"; detail?: string };
const results: R[] = [];
async function check(title: string, fn: () => Promise<void>) {
  try { await fn(); results.push({ title, status: "PASS" }); } catch (e) { results.push({ title, status: "FAIL", detail: String((e as Error).message ?? e).slice(0, 300) }); }
}
const ok = (c: unknown, m: string) => { if (!c) throw new Error(m); };
const sys = (n: string) => path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", n);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-sched-"));
const exe = sys("cmd.exe");
const bg = new BackgroundSettings(dir, exe, true);
const name: string = bg.taskName;
const exists = async () => { try { await exec(sys("schtasks.exe"), ["/Query", "/TN", name]); return true; } catch { return false; } };
const xmlOf = async () => (await exec(sys("schtasks.exe"), ["/Query", "/TN", name, "/XML"], { maxBuffer: 1 << 20 })).stdout;
try {
  ok(!(await exists()), "перед началом задача с таким именем уже существует: " + name);
  await check("начальное состояние: выключено, доступно, имя задачи зависит от папки данных", async () => {
    const s = bg.status();
    ok(s.enabled === false && s.available === true && /^StoreFlow Background [0-9a-f]{12}$/.test(s.taskName), JSON.stringify(s));
  });
  await check("set(true): задача появляется в Планировщике, статус включён, настройки записаны в background.json", async () => {
    const s = await bg.set(true);
    ok(s.enabled === true, "статус: " + JSON.stringify(s));
    ok(await exists(), "задача не найдена в Планировщике");
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "background.json"), "utf8"));
    ok(saved.enabled === true && saved.taskName === name && saved.executable === exe, "background.json: " + JSON.stringify(saved));
  });
  await check("устройство задачи: запуск при входе текущего пользователя, обычные права, один экземпляр, аргумент --background", async () => {
    const xml = await xmlOf();
    ok(/<LogonTrigger>/.test(xml), "нет триггера входа в систему");
    // Windows не выводит RunLevel=LeastPrivilege в экспортируемом XML (это значение по умолчанию): проверяем отсутствие повышения.
    ok(!/HighestAvailable/.test(xml) && /<LogonType>InteractiveToken<\/LogonType>/.test(xml), "задача запрашивает повышенные права или не интерактивна");
    ok(/<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/.test(xml), "политика экземпляров не IgnoreNew");
    ok(/--background/.test(xml), "нет аргумента --background");
    ok(xml.toLowerCase().includes("cmd.exe"), "команда задачи не указывает на нужный exe");
    ok(/<UserId>[^<]+<\/UserId>/.test(xml), "не указан пользователь задачи");
  });
  await check("повторное set(true) не падает (перезапись задачи)", async () => {
    const s = await bg.set(true);
    ok(s.enabled === true && (await exists()), "после повтора: " + JSON.stringify(s));
  });
  await check("set(false): задача удаляется, статус выключен", async () => {
    const s = await bg.set(false);
    ok(s.enabled === false, "статус: " + JSON.stringify(s));
    ok(!(await exists()), "задача осталась в Планировщике");
  });
  await check("повторное set(false) при отсутствующей задаче не падает", async () => {
    const s = await bg.set(false);
    ok(s.enabled === false, "статус: " + JSON.stringify(s));
  });
  await check("если задачу удалили вручную, set(false) всё равно сбрасывает «включено» (находка N1)", async () => {
    await bg.set(true);
    await exec(sys("schtasks.exe"), ["/Delete", "/TN", name, "/F"]);
    ok(!(await exists()) && bg.enabled === true, "подготовка не удалась");
    const s = await bg.set(false);
    ok(s.enabled === false && bg.enabled === false, "флаг остался включённым: " + JSON.stringify(s));
  });
  await check("не установленная версия (Portable/dev) не регистрирует задачу и объясняет почему", async () => {
    const portable = new BackgroundSettings(fs.mkdtempSync(path.join(os.tmpdir(), "sf-sched2-")), exe, false);
    ok(portable.status().available === false, "доступность должна быть false");
    let message = "";
    try { await portable.set(true); } catch (e) { message = String((e as Error).message); }
    ok(/установленной Windows-версии/.test(message), "ожидался отказ про установленную версию: " + message);
  });
} finally {
  try { await exec(sys("schtasks.exe"), ["/Delete", "/TN", name, "/F"]); } catch { /* задачи уже нет */ }
  fs.rmSync(dir, { recursive: true, force: true });
}
const left = await exists();
console.log(JSON.stringify({ summary: { pass: results.filter((r) => r.status === "PASS").length, fail: results.filter((r) => r.status === "FAIL").length, total: results.length, taskLeftBehind: left }, results }, null, 1));
