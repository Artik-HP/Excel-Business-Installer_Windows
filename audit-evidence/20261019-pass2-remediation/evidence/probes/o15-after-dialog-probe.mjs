// O15 (проход 2), часть 2: что происходит ПОСЛЕ окна ошибки запуска на повреждённой базе — в настоящем окне программы.
// Родное окно подменено (`-r o15-dialog-stub.cjs`), окно приложения управляется Playwright. Для каждого случая снимается:
// текст окна приложения, можно ли закрыть его обычным способом и сколько секунд процесс завершается после закрытия окна,
// остаётся ли файл базы и папка данных нетронутыми, не остаются ли «зависшие» процессы.
import { _electron } from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const stub = path.join(here, "o15-dialog-stub.cjs");
const root = path.resolve(here, "../../../..");
const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

const cases = [
  { title: "мусор вместо базы", make: (dir) => fs.writeFileSync(path.join(dir, "storeflow.sqlite"), Buffer.from("это совсем не база данных ".repeat(300))) },
  { title: "обрезанная база", make: (dir) => { const f = path.join(dir, "storeflow.sqlite"); fs.writeFileSync(f, Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(4080, 7), Buffer.alloc(4096, 9)])); } },
];

let bad = 0;
for (const c of cases) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-o15b-"));
  c.make(dir);
  const file = path.join(dir, "storeflow.sqlite");
  const before = sha(file);
  const log = path.join(os.tmpdir(), `sf-o15b-dialogs-${process.pid}.json`);
  fs.rmSync(log, { force: true });
  const env = { ...process.env, STOREFLOW_TEST_DATA: dir, SF_DIALOG_LOG: log };
  delete env.ELECTRON_RUN_AS_NODE;
  const t0 = Date.now();
  const app = await _electron.launch({ args: ["-r", stub, "."], env, cwd: root });
  const child = app.process();
  let exitedAt = null;
  child.on("exit", () => (exitedAt = Date.now()));
  let text = "(окно не появилось)";
  let windowAt = null;
  try {
    const page = await app.firstWindow({ timeout: 20000 });
    windowAt = Date.now() - t0;
    await page.waitForTimeout(3000);
    text = (await page.evaluate(() => document.body.innerText)).trim().slice(0, 400);
    const buttons = await page.evaluate(() => [...document.querySelectorAll("button")].map((b) => b.textContent?.trim()).filter(Boolean));
    console.log(`\n=== ${c.title}`);
    console.log(`окно появилось через ${windowAt} мс; текст окна: «${text.replace(/\n/g, " ⏎ ")}»; кнопки: ${JSON.stringify(buttons)}`);
    // обычное закрытие окна пользователем
    const closeStart = Date.now();
    await page.close({ runBeforeUnload: false }).catch(() => {});
    const waitUntil = Date.now() + 60000;
    while (exitedAt === null && Date.now() < waitUntil) await new Promise((r) => setTimeout(r, 200));
    const quitMs = exitedAt === null ? null : exitedAt - closeStart;
    console.log(`после закрытия окна процесс ${quitMs === null ? "НЕ завершился за 60 с" : "завершился через " + (quitMs / 1000).toFixed(1) + " с"}`);
    const dialogs = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, "utf8")) : [];
    console.log(`окон ошибки ОС: ${dialogs.filter((d) => d.api === "showErrorBox").length}`);
    const problems = [];
    if (quitMs === null) problems.push("процесс не завершается после закрытия окна");
    else if (quitMs > 10000) problems.push(`процесс завершается ${(quitMs / 1000).toFixed(0)} с после закрытия окна (невидимый, держит блокировку запуска)`);
    if (sha(file) !== before) problems.push("файл базы изменён");
    if (!/перезапустите|повреж|ошибк|не удаётся/i.test(text)) problems.push("в окне нет понятного объяснения");
    console.log(problems.length ? "ПРОБЛЕМЫ: " + problems.join("; ") : "PASS");
    if (problems.length) bad++;
  } catch (e) {
    console.log(`\n=== ${c.title}\nСБОЙ ПРОБЫ: ${String(e).slice(0, 300)}`);
    bad++;
  } finally {
    if (exitedAt === null) child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(log, { force: true });
  }
}
console.log(`\nИТОГ: случаев ${cases.length}, с проблемами ${bad}`);
process.exit(bad ? 1 : 0);
