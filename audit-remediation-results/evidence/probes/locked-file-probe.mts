// Проба ошибок доступа: файл занят другой программой (так Excel держит открытую книгу).
// Эксклюзивную блокировку держит отдельный процесс PowerShell; проверяем, что пользователь получает понятное сообщение,
// а не «файл повреждён» или сырой текст на английском, и что при отказе ничего не теряется.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { readTableFile } = await import(src + "core/table/formats.ts");
const { runTransfer } = await import(src + "core/table/transfer.ts");
const { transferDefSchema } = await import(src + "shared/transfer.ts");
const { humanizeFileError } = await import(src + "core/errors.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-lock-"));
const locked = path.join(dir, "book.csv");
fs.writeFileSync(locked, "SKU;Name\n007;Чай\n");
const source = path.join(dir, "source.csv");
fs.writeFileSync(source, "SKU;Name\nA-1;Кофе\n");

function hold(file: string) {
  const script = `$f=[IO.File]::Open('${file.replace(/'/g, "''")}','Open','ReadWrite','None'); Write-Output 'locked'; Start-Sleep -Seconds 40; $f.Close()`;
  const child = spawn("powershell.exe", ["-NoProfile", "-Command", script], { stdio: ["ignore", "pipe", "ignore"] });
  return new Promise<{ stop: () => void }>((resolve) => {
    child.stdout.on("data", (d) => {
      if (String(d).includes("locked")) resolve({ stop: () => child.kill() });
    });
  });
}
const lock = await hold(locked);
const show = (title: string, message: string) => console.log(title.padEnd(34), "->", message.slice(0, 200));
try {
  await readTableFile(locked);
  show("чтение занятого файла", "прочитано (блокировка не помешала)");
} catch (e) {
  show("чтение занятого файла", (e as Error).message);
}
try {
  await readTableFile(path.join(dir, "missing.csv"));
} catch (e) {
  show("чтение отсутствующего файла", (e as Error).message);
}
try {
  const r = await runTransfer({
    def: transferDefSchema.parse({ mode: "copy", columns: [{ source: "SKU", target: "SKU" }, { source: "Name", target: "Name" }] }),
    sources: [{ id: "s", name: "source.csv", path: source }],
    dryRun: false,
    hooks: { cancelled: () => false, progress: () => {} },
    output: { file: locked, backupDir: path.join(dir, "backups") },
  });
  show("перенос в занятый файл", "записано без ошибки: " + JSON.stringify(r.outputs.map((o) => o.rows)));
} catch (e) {
  show("перенос в занятый файл (как видит пользователь)", humanizeFileError((e as Error).message) ?? (e as Error).message);
}
lock.stop();
await new Promise((r) => setTimeout(r, 1500));
console.log("содержимое занятого файла после отказа:", JSON.stringify(fs.readFileSync(locked, "utf8")));
console.log("временные файлы рядом:", fs.readdirSync(dir).filter((f) => f.endsWith(".tmp") || f.includes("recovery")).join(", ") || "нет");
fs.rmSync(dir, { recursive: true, force: true });
