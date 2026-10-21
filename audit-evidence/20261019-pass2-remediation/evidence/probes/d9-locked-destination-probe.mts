// D-9, ошибка записи: файл назначения занят другой программой (так Excel держит открытую книгу).
// Эксклюзивную блокировку держит отдельный процесс PowerShell (настоящая блокировка Windows, а не подмена fs).
// Проверяется загрузка из облака: разовая и по профилю синхронизации. Ожидается понятное сообщение с именем файла,
// прежнее содержимое цело, временных файлов и «пустых» копий нет, журнал профиля фиксирует ошибку понятным текстом.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const { Connections } = await import(src + "core/connections/index.ts");
const { ConnectionStore } = await import(src + "core/connections/store.ts");
const { SyncProfiles } = await import(src + "core/connections/sync.ts");
const { parseTextWriteOptions } = await import(src + "shared/system.ts");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-d9-lock-"));
const data = path.join(root, "profile");
fs.mkdirSync(data);
const svc = new Service(data);
const store = new ConnectionStore(path.join(data, "vault.json"), { available: () => true, encrypt: (s: string) => Buffer.from(s), decrypt: (b: Buffer) => b.toString() });
const id = store.save({ name: "REST", provider: "rest", baseUrl: "http://127.0.0.1:9999/", clientId: "", tenant: "common" }).id;
const connections = new (Connections as any)(
  store,
  async () => new Response(JSON.stringify([{ SKU: "007", Name: "Чай" }]), { headers: { "content-type": "application/json" } }),
  async () => {},
  async (extension: string) => parseTextWriteOptions(await svc.execute("textWriteOptions", { extension })),
);
const profiles = new SyncProfiles(data, connections);
const target = path.join(root, "Остатки.csv");
const original = "прежнее содержимое";
fs.writeFileSync(target, original);
const list = await profiles.save({ id, direction: "download", resource: "data", range: "" }, target);

function hold(file: string) {
  const script = `$f=[IO.File]::Open('${file.replace(/'/g, "''")}','Open','ReadWrite','None'); Write-Output 'locked'; Start-Sleep -Seconds 60; $f.Close()`;
  const child = spawn("powershell.exe", ["-NoProfile", "-Command", script], { stdio: ["ignore", "pipe", "ignore"] });
  return new Promise<{ stop: () => Promise<void> }>((resolve) => {
    child.stdout.on("data", (d) => {
      if (String(d).includes("locked"))
        resolve({
          stop: () =>
            new Promise<void>((done) => {
              child.once("exit", () => done());
              child.kill();
            }),
        });
    });
  });
}
let failures = 0;
const expectTrue = (label: string, value: boolean, detail = "") => {
  if (!value) failures++;
  console.log(`${value ? "PASS" : "FAIL"}  ${label}${detail ? " — " + detail : ""}`);
};
const lock = await hold(target);
let once = "";
try {
  await connections.download(id, "data", "", target);
  once = "(загрузка не отклонена)";
} catch (e) {
  once = (e as Error).message;
}
let viaProfile = "";
try {
  await profiles.run(list[0].id);
  viaProfile = "(запуск профиля не отклонён)";
} catch (e) {
  viaProfile = (e as Error).message;
}
await lock.stop();
console.log("разовая загрузка  ->", once);
console.log("профиль           ->", viaProfile);
expectTrue("разовая загрузка: понятное сообщение с именем файла", /Файл «Остатки\.csv» занят другой программой/.test(once) || /Нет доступа к файлу «Остатки\.csv»/.test(once));
expectTrue("разовая загрузка: нет сырого «EBUSY:/EPERM:» и путей", !/E[A-Z]+: /.test(once) && !once.includes(root));
expectTrue("профиль синхронизации: то же сообщение", /«Остатки\.csv»/.test(viaProfile) && !/E[A-Z]+: /.test(viaProfile));
const lastRun = profiles.list()[0].lastRun;
expectTrue("журнал профиля: ошибка записана понятным текстом", lastRun?.ok === false && /«Остатки\.csv»/.test(lastRun.message) && !/E[A-Z]+: /.test(lastRun.message), lastRun?.message.slice(0, 90));
expectTrue("прежнее содержимое цело", fs.readFileSync(target, "utf8") === original);
const left = fs.readdirSync(root).filter((f) => f.endsWith(".tmp") || f.includes("before-sync"));
expectTrue("нет временных файлов и «пустых» копий", left.length === 0, left.join(", "));
// после снятия блокировки загрузка проходит и пишет по настройкам
await svc.execute("settings", { language: "ru", theme: "light", currency: "UAH", autoBackup: "off", csvDelimiter: "|", csvEncoding: "windows-1251" });
await connections.download(id, "data", "", target);
const bytes = fs.readFileSync(target);
expectTrue("после снятия блокировки файл записан по настройкам (windows-1251, «|»)", bytes.includes(Buffer.from([0xd7, 0xe0, 0xe9])) && bytes.includes(Buffer.from("|")) && !(bytes[0] === 0xef));
console.log(`\nИТОГ: ${failures === 0 ? "PASS" : "FAIL, расхождений: " + failures}`);
svc.workflow.dispose();
svc.db.close();
fs.rmSync(root, { recursive: true, force: true });
process.exit(failures === 0 ? 0 : 1);
