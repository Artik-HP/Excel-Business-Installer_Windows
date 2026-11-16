import { test, expect, _electron } from "@playwright/test";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// Проход 2, 19.10.2026 (O15 → N-9): запуск на повреждённой базе в настоящем приложении. Родное окно ошибки ОС подменяется
// записью в файл (ключ `-r test/helpers/dialog-stub.cjs`), поэтому его текст можно проверить. Раньше после этого окна
// программа оставалась открытой с надписью «Error: Error invoking remote method … file is not a database», а после закрытия
// окна процесс ещё 30 секунд жил невидимым и мешал запустить программу снова.
const require = createRequire(import.meta.url);
const electronPath = require("electron") as unknown as string;
const stub = path.resolve("test/helpers/dialog-stub.cjs");
const sha = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function makeDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-startup-failure-"));
}
type Dialog = { api: string; title?: string; content?: string };
/** Запускает приложение на папке данных и ждёт его завершения (не дольше `limitMs`), не показывая настоящих окон ОС. */
function launch(dir: string, limitMs: number) {
  const log = path.join(dir, "..", `dialogs-${path.basename(dir)}.json`);
  fs.rmSync(log, { force: true });
  const env: NodeJS.ProcessEnv = { ...process.env, STOREFLOW_TEST_DATA: dir, SF_DIALOG_LOG: log };
  delete env.ELECTRON_RUN_AS_NODE;
  return new Promise<{ code: number | null; killed: boolean; ms: number; dialogs: Dialog[] }>((resolve) => {
    const started = Date.now();
    const child = spawn(electronPath, ["-r", stub, "."], { env, stdio: "ignore", windowsHide: true });
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      child.kill();
    }, limitMs);
    child.on("exit", (code) => {
      clearTimeout(timer);
      const dialogs: Dialog[] = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, "utf8")) : [];
      fs.rmSync(log, { force: true });
      resolve({ code, killed, ms: Date.now() - started, dialogs });
    });
  });
}

test.skip(Boolean(process.env.STOREFLOW_PACKAGED_EXE), "подмена окон ОС ключом -r проверяется на обычной сборке");

test("a corrupt database: one readable error window, the program closes itself and the file is untouched", async () => {
  const dir = makeDir();
  try {
    const file = path.join(dir, "storeflow.sqlite");
    fs.writeFileSync(file, Buffer.from("это совсем не база данных ".repeat(300)));
    const before = { hash: sha(file), files: fs.readdirSync(dir).sort() };
    const run = await launch(dir, 30000);
    expect(run.killed, "программа сама закрылась после окна ошибки").toBe(false);
    expect(run.code).toBe(1);
    expect(run.ms).toBeLessThan(25000);
    const errors = run.dialogs.filter((d) => d.api === "showErrorBox");
    expect(errors).toHaveLength(1);
    const text = errors[0].content ?? "";
    expect(text).toContain("Не удаётся открыть базу данных: файл повреждён или это не база StoreFlow");
    expect(text).toContain("Файл не изменён и не удалён");
    expect(text).toContain("Резервных копий в папке «backups» не найдено");
    expect(text).toContain("Подробности: file is not a database");
    expect(text).not.toMatch(/SQLITE_|\bat .*:\d+:\d+|undefined|\[object/);
    // файл и папка данных: базу не трогали, ничего не удалили
    expect(sha(file)).toBe(before.hash);
    expect(fs.readdirSync(dir).filter((f) => before.files.includes(f)).sort()).toEqual(before.files);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a database from a newer version of the program: readable message, the program closes itself, the file is not converted", async () => {
  const dir = makeDir();
  try {
    // настоящая база текущей версии, у которой версия схемы выше известной
    const first = await _electron.launch({ args: ["."], env: { ...Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined)), STOREFLOW_TEST_DATA: dir } });
    await (await first.firstWindow()).getByRole("heading", { name: "Главная", exact: true }).waitFor();
    await first.close();
    const file = path.join(dir, "storeflow.sqlite");
    const db = new DatabaseSync(file);
    db.exec("PRAGMA user_version=9999");
    db.close();
    const before = sha(file);
    const run = await launch(dir, 30000);
    expect(run.killed).toBe(false);
    expect(run.code).toBe(1);
    const errors = run.dialogs.filter((d) => d.api === "showErrorBox");
    expect(errors).toHaveLength(1);
    expect(errors[0].content).toContain("создана более новой версией");
    expect(sha(file)).toBe(before);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
