// O15 (проход 2, 19.10.2026): что видит пользователь, когда программа запускается на повреждённой базе — в настоящем приложении
// (обычная сборка dist, настоящий Electron), а не только в ядре. Родное окно ошибки подменяется записью в файл ключом `-r`.
// Для каждого случая проверяется: код выхода, число и текст окон, отсутствие технического текста, файл базы не тронут, процесс завершился.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const electron = path.join(root, "node_modules", "electron", "dist", "electron.exe");
const stub = path.join(here, "o15-dialog-stub.cjs");
const sha = (file) => (fs.statSync(file).isFile() ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") : "(папка)");
const listing = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).sort();
const technical = /SQLITE_[A-Z]+|at .*\(.*:\d+:\d+\)|\bundefined\b|\[object|TypeError|ReferenceError/;

const { Service } = await import(pathToFileURL(path.join(root, "src/core/service.ts")).href);
function validDb(dir) {
  const s = new Service(dir);
  s.ledger.saveStore({ name: "Центр", address: "", contact: "", active: true });
  s.workflow.dispose();
  s.db.close();
  return path.join(dir, "storeflow.sqlite");
}

const cases = [
  {
    title: "мусор вместо базы, резервных копий нет",
    make(dir) {
      fs.writeFileSync(path.join(dir, "storeflow.sqlite"), Buffer.from("это совсем не база данных ".repeat(300)));
    },
    expect: [/повреждён|не база/i, /Резервных копий .* не найдено/i, /Файл не изменён и не удалён/],
  },
  {
    title: "мусор вместо базы, но есть резервная копия",
    make(dir) {
      fs.writeFileSync(path.join(dir, "storeflow.sqlite"), Buffer.from("это совсем не база данных ".repeat(300)));
      fs.mkdirSync(path.join(dir, "backups"));
      fs.writeFileSync(path.join(dir, "backups", "storeflow-20261018-120000.sqlite"), "копия");
    },
    expect: [/Резервные копии: найдено 1/, /storeflow-20261018-120000/, /Что сделать/],
  },
  {
    title: "обрезанная база (половина файла)",
    make(dir) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sf-o15-src-"));
      const full = fs.readFileSync(validDb(tmp));
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.writeFileSync(path.join(dir, "storeflow.sqlite"), full.subarray(0, Math.floor(full.length / 2)));
    },
    expect: [/повреждён|не удаётся|ошибка базы/i],
  },
  {
    title: "вместо файла базы — папка с тем же именем",
    make(dir) {
      fs.mkdirSync(path.join(dir, "storeflow.sqlite"));
    },
    expect: [/базу данных|базы данных/i],
  },
  {
    title: "база создана более новой версией программы",
    make(dir) {
      const file = validDb(dir);
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(file);
      // режим журнала не трогаем: настоящая база более новой версии тоже в режиме WAL (в первом прогоне «до» я по ошибке
      // переводил её в DELETE, и «изменение файла» было следствием такой подготовки, а не дефектом)
      db.exec("PRAGMA user_version=9999");
      db.close();
    },
    expect: [/более новой версией/i],
  },
];

import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

function launch(dir, logFile) {
  return new Promise((resolve) => {
    const started = Date.now();
    const env = { ...process.env, STOREFLOW_TEST_DATA: dir, SF_DIALOG_LOG: logFile };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(electron, ["-r", stub, "."], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    const add = (b) => (out += b.toString("utf8"));
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      child.kill();
    }, 45000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, killed, ms: Date.now() - started, out: out.slice(0, 1200) });
    });
  });
}

let bad = 0;
const report = [];
for (const c of cases) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-o15-"));
  c.make(dir);
  const file = path.join(dir, "storeflow.sqlite");
  const logFile = path.join(os.tmpdir(), `sf-o15-dialogs-${process.pid}-${report.length}.json`);
  fs.rmSync(logFile, { force: true });
  const before = { hash: sha(file), files: listing(dir) };
  const run = await launch(dir, logFile);
  const dialogs = fs.existsSync(logFile) ? JSON.parse(fs.readFileSync(logFile, "utf8")) : [];
  const after = { hash: sha(file), files: listing(dir) };
  const errors = dialogs.filter((d) => d.api === "showErrorBox");
  const text = errors.map((d) => d.content).join("\n---\n");
  const problems = [];
  if (run.killed) problems.push("процесс завис (убит по тайм-ауту 45 с)");
  if (run.code === 0) problems.push("код выхода 0 при ошибке запуска");
  if (!errors.length) problems.push("окно ошибки не показано");
  if (errors.length > 1) problems.push(`окон ошибки ${errors.length}, ожидалось одно`);
  for (const re of c.expect) if (!re.test(text)) problems.push("в тексте нет " + re);
  if (technical.test(text)) problems.push("технический текст в окне: " + (technical.exec(text) ?? [])[0]);
  if (before.hash !== after.hash) problems.push("файл базы изменён");
  const extra = after.files.filter((f) => !before.files.includes(f));
  const removed = before.files.filter((f) => !after.files.includes(f));
  if (removed.length) problems.push("удалены файлы: " + removed.join(", "));
  report.push({ title: c.title, exit: run.code, ms: run.ms, dialogs: errors.length, problems, extra });
  console.log(`\n=== ${c.title}`);
  console.log(`код выхода ${run.code}, ${run.ms} мс, окон ошибки: ${errors.length}, новые файлы в папке: ${extra.join(", ") || "нет"}`);
  console.log("текст окна:\n" + text.split("\n").map((l) => "  | " + l).join("\n"));
  console.log(problems.length ? "ПРОБЛЕМЫ: " + problems.join("; ") : "PASS");
  if (problems.length) bad++;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(logFile, { force: true });
}
console.log(`\nИТОГ: случаев ${cases.length}, с проблемами ${bad}`);
fs.writeFileSync(path.join(here, "o15-startup-dialog-result.json"), JSON.stringify(report, null, 1));
process.exit(bad ? 1 : 0);
