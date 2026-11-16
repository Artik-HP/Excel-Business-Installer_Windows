// Обход всех кнопок интерфейса 0.4.x на демо-данных во временной папке (изолированно от рабочей базы).
// Отличия от первой версии: каждая вкладка раздела проходится отдельно; на втором уровне нажимаются все кнопки, появившиеся
// после первого нажатия (окна <dialog> и раскрывающиеся панели). Для каждого нажатия фиксируется: вызванные действия ядра и их исход,
// системные диалоги, изменение страницы, текст ошибки (и не технический ли он), ошибки консоли.
// Запуск: node audit-evidence/20261018-claude-audit/button-crawl2.mjs [раздел ...]
import { _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const only = process.argv.slice(2);
const outFile = new URL("./sales-stall-crawl-" + (process.env.LABEL ?? "run") + ".json", import.meta.url);
const LONG = process.env.LONG === "1";
const events = [];
const T0 = Date.now();
const note = (msg) => { const line = `[${((Date.now() - T0) / 1000).toFixed(1)} c] ${msg}`; events.push(line); console.error(line); };
const technical = /SQLITE|constraint failed|TypeError|ReferenceError|undefined|\[object|NaN|Cannot read|is not a function|ERR_|ENOENT|EACCES|at .*\(.*:\d+:\d+\)/i;
const CANCEL = /^(×|Отмена|Cancel|Закрыть|Close|Скасувати|Закрити)$/;
const settle = (page, ms) => page.waitForTimeout(ms);

async function launch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-crawl2-"));
  const env = { ...process.env, STOREFLOW_TEST_DATA: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ args: ["."], env });
  const page = await app.firstWindow();
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await page.getByRole("heading", { name: "Главная", exact: true }).waitFor({ timeout: 20000 });
  await app.evaluate(({ dialog, shell, ipcMain, clipboard }) => {
    const log = (globalThis.__sf = { dialogs: [], ipc: [] });
    dialog.showOpenDialog = async () => (log.dialogs.push("open"), { canceled: true, filePaths: [] });
    dialog.showSaveDialog = async () => (log.dialogs.push("save"), { canceled: true, filePath: undefined });
    dialog.showMessageBox = async () => (log.dialogs.push("message"), { response: 0, checkboxChecked: false });
    shell.openExternal = async () => void log.dialogs.push("external");
    shell.openPath = async () => (log.dialogs.push("openPath"), "");
    shell.showItemInFolder = () => void log.dialogs.push("showItem");
    clipboard.writeText = () => void log.dialogs.push("clipboard");
    const original = ipcMain._invokeHandlers?.get("storeflow:call");
    if (!original) throw new Error("не удалось перехватить канал storeflow:call");
    ipcMain.removeHandler("storeflow:call");
    ipcMain.handle("storeflow:call", async (event, action, input) => {
      const rec = { action };
      log.ipc.push(rec);
      try {
        const result = await original(event, action, input);
        rec.ok = true;
        return result;
      } catch (error) {
        rec.ok = false;
        rec.err = String(error?.message ?? error).slice(0, 220);
        throw error;
      }
    });
  });
  await page.evaluate(() => window.storeflow.call("demo", { enabled: true }));
  await settle(page, 700);
  return { app, page, dir };
}
let current = { section: "", view: "", i: -1, text: "" };
function startWatchdog(getApp, getPage) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    const started = Date.now();
    try {
      const app = getApp(), page = getPage();
      const ping = Promise.race([Promise.all([app.evaluate(() => process.memoryUsage().rss / 1048576 | 0), page.evaluate(() => performance.now() | 0)]), new Promise((_, rej) => setTimeout(() => rej(new Error("нет ответа 10 с")), 10000))]);
      const [rss] = await ping;
      const took = Date.now() - started;
      if (took > 3000) note("МЕДЛЕННЫЙ ОТВЕТ " + took + " мс при «" + current.section + " › " + current.view + " #" + current.i + " " + current.text + "», rss основного процесса " + rss + " МБ");
    } catch (e) {
      note("НЕТ ОТВЕТА: " + String(e.message ?? e).slice(0, 80) + " при «" + current.section + " › " + current.view + " #" + current.i + " " + current.text + "»");
    }
    busy = false;
  }, 3000);
  return () => clearInterval(timer);
}
const peek = (app) => app.evaluate(() => ({ dialogs: [...globalThis.__sf.dialogs], ipc: globalThis.__sf.ipc.map((r) => ({ ...r })) }));
const clear = (app) => app.evaluate(() => void ((globalThis.__sf.dialogs.length = 0), (globalThis.__sf.ipc.length = 0)));

// Размечает кнопки текущего вида (кроме меню и самих вкладок) атрибутом data-crawl=<номер>.
const markButtons = (page) =>
  page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    };
    document.querySelectorAll("[data-crawl]").forEach((e) => e.removeAttribute("data-crawl"));
    const list = [];
    const modal = document.querySelector("dialog[open]");
    for (const el of document.querySelectorAll("button, [role=button]")) {
      if (el.closest("nav") || el.getAttribute("role") === "tab" || el.disabled || !visible(el)) continue;
      if (modal && !modal.contains(el)) continue;
      el.setAttribute("data-crawl", String(list.length));
      const text = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
      list.push({ i: list.length, text });
    }
    return list;
  });
const pageState = (page) =>
  page.evaluate(() => {
    const alerts = [...document.querySelectorAll("[role=alert], .notice, .error, [role=status]")].map((e) => (e.textContent || "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 4);
    const body = document.body.innerText || "";
    let h = 0;
    for (let i = 0; i < body.length; i++) h = (h * 31 + body.charCodeAt(i)) | 0;
    return { alerts, dialog: !!document.querySelector("dialog[open]"), hash: h, nodes: document.getElementsByTagName("*").length, heading: document.querySelector("h1")?.textContent ?? "" };
  });
async function closeOverlay(page) {
  for (let k = 0; k < 3; k++) {
    if (!(await page.evaluate(() => !!document.querySelector("dialog[open]")))) return;
    await page.keyboard.press("Escape");
    await settle(page, 150);
    if (!(await page.evaluate(() => !!document.querySelector("dialog[open]")))) return;
    const cancel = page.locator("dialog[open] button").filter({ hasText: /Отмена|Cancel|Закрыть|Close|Скасувати|Закрити|Нет|No|×/ }).first();
    if (await cancel.count()) await cancel.click({ timeout: 1500 }).catch(() => {});
    await settle(page, 150);
  }
}
const sectionNames = (page) => page.locator("nav button").evaluateAll((els) => [...new Set(els.map((e) => (e.textContent || "").trim()).filter(Boolean))]);
async function goto(page, name) {
  // окно подтверждения, оставшееся от последнего нажатия предыдущего раздела, перехватывает щелчок по меню (так упала попытка 1)
  await closeOverlay(page);
  await page.locator("nav").getByRole("button", { name, exact: true }).first().click({ timeout: 4000 });
  await settle(page, 450);
}
const tabNames = (page) => page.evaluate(() => [...document.querySelectorAll("[role=tab]")].map((t) => (t.textContent || "").trim()));
async function observe(page, app, consoleErrors, click) {
  const t0 = Date.now();
  await clear(app);
  consoleErrors.length = 0;
  const before = await pageState(page);
  await click();
  for (let w = 0; w < 16; w++) {
    await settle(page, 250);
    if ((await peek(app)).ipc.every((r) => r.ok !== undefined)) break;
  }
  await settle(page, 200);
  const after = await pageState(page);
  const p = await peek(app);
  const invalid = await page.evaluate(() => document.querySelectorAll("dialog[open] :invalid, form :invalid").length);
  const rec = { invalid };
  rec.ms = Date.now() - t0;
  if (rec.ms > 20000) note("ДОЛГОЕ НАЖАТИЕ " + rec.ms + " мс: «" + current.text + "»");
  rec.ipc = p.ipc.map((r) => (r.ok === false ? `${r.action}✗(${r.err})` : r.action));
  rec.nativeDialogs = p.dialogs;
  rec.alerts = after.alerts.filter((a) => !before.alerts.includes(a));
  rec.domChanged = before.hash !== after.hash || before.nodes !== after.nodes;
  rec.overlay = after.dialog && !before.dialog;
  rec.errors = [...consoleErrors];
  const failed = p.ipc.filter((r) => r.ok === false);
  const raw = [...rec.alerts, ...failed.map((f) => f.err)].filter((t) => technical.test(t));
  rec.status = rec.errors.length ? "console-error" : raw.length ? "technical-error-text" : failed.length ? "ipc-failed-readable" : p.ipc.length ? "ipc" : p.dialogs.length ? "native-dialog" : rec.domChanged ? "ui-only" : invalid ? "blocked-by-validation" : "no-effect";
  if (raw.length) rec.rawError = raw[0].slice(0, 200);
  return rec;
}

const report = [];
const probe = await launch();
const sections = (await sectionNames(probe.page)).filter((s) => !only.length || only.includes(s));
await probe.app.close();
fs.rmSync(probe.dir, { recursive: true, force: true });

let shared = null;
for (const section of sections) {
  // LONG=1: одно долгоживущее приложение на все разделы (как в исходном полном обходе, где и случилось зависание в «Продажах»)
  let { app, page, dir } = LONG && shared ? shared : await launch();
  if (LONG) shared = { app, page, dir };
  const stopWatchdog = startWatchdog(() => app, () => page);
  note(`раздел «${section}» начат${LONG ? " (общее приложение)" : ""}`);
  const consoleErrors = [];
  const hook = (p) => {
    p.on("pageerror", (e) => consoleErrors.push("pageerror: " + String(e).slice(0, 160)));
    p.on("console", (m) => m.type() === "error" && consoleErrors.push("console: " + m.text().slice(0, 160)));
  };
  hook(page);
  await goto(page, section);
  const tabs = await tabNames(page);
  const views = [null, ...tabs];
  const other = sections.find((s) => s !== section) ?? section;
  const recover = async () => {
    note(`ВОССТАНОВЛЕНИЕ: перезапуск приложения после сбоя обхода «${current.text}»`);
    try { await app.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
    ({ app, page, dir } = await launch());
    if (LONG) shared = { app, page, dir };
    hook(page);
    await goto(page, section);
  };
  // сброс состояния: уходим в другой раздел и возвращаемся; затем выбираем вкладку (если вид — вкладка)
  const reset = async (view) => {
    await closeOverlay(page);
    if (other !== section) await goto(page, other);
    await goto(page, section);
    if (view) {
      await page.locator('[role=tab]').filter({ hasText: view }).first().click({ timeout: 4000 });
      await settle(page, 400);
    }
    return markButtons(page);
  };
  for (const view of views) {
    const label = view ? `${section} › ${view}` : section;
    let buttons = [];
    try { buttons = await reset(view); } catch { await recover(); try { buttons = await reset(view); } catch { continue; } }
    console.error(`[${label}] кнопок: ${buttons.length}`);
    for (let i = 0; i < buttons.length; i++) {
      const rec = { section, view: view ?? "(основной вид)", i, text: buttons[i].text, level: 1 };
      let newButtons = [];
      current = { section, view: view ?? "(основной вид)", i, text: buttons[i].text };
      try {
        const now = await reset(view);
        if (!now[i] || now[i].text !== buttons[i].text) { rec.status = "drift"; report.push(rec); continue; }
        Object.assign(rec, await observe(page, app, consoleErrors, () => page.locator(`[data-crawl="${i}"]`).click({ timeout: 3000, noWaitAfter: true })));
        // кнопки, появившиеся после нажатия (в окне или раскрывшейся панели)
        const after = await markButtons(page);
        const beforeTexts = new Map();
        for (const b of now) beforeTexts.set(b.text, (beforeTexts.get(b.text) ?? 0) + 1);
        newButtons = after.filter((b) => { const left = beforeTexts.get(b.text) ?? 0; if (left > 0) { beforeTexts.set(b.text, left - 1); return false; } return true; });
        rec.revealed = newButtons.length;
      } catch (error) {
        rec.status = "crawl-error";
        rec.err = String(error).slice(0, 160);
        await recover();
      }
      report.push(rec);
      for (const b of newButtons.slice(0, 12)) {
        if (CANCEL.test(b.text)) continue;
        const r2 = { section, view: view ?? "(основной вид)", i, text: `${buttons[i].text} › ${b.text}`, level: 2 };
        current = { section, view: view ?? "(основной вид)", i, text: r2.text };
        try {
          const now = await reset(view);
          if (!now[i] || now[i].text !== buttons[i].text) { r2.status = "drift"; report.push(r2); continue; }
          await page.locator(`[data-crawl="${i}"]`).click({ timeout: 3000, noWaitAfter: true });
          await settle(page, 450);
          const cur = await markButtons(page);
          const target = cur.find((c) => c.text === b.text);
          if (!target) { r2.status = "drift"; report.push(r2); continue; }
          Object.assign(r2, await observe(page, app, consoleErrors, () => page.locator(`[data-crawl="${target.i}"]`).click({ timeout: 3000, noWaitAfter: true })));
        } catch (error) {
          r2.status = "crawl-error";
          r2.err = String(error).slice(0, 160);
          await recover();
        }
        report.push(r2);
      }
    }
  }
  stopWatchdog();
  note(`раздел «${section}» закончен, нажатий всего ${report.length}`);
  if (!LONG || section === sections[sections.length - 1]) {
    await app.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.writeFileSync(outFile, JSON.stringify(report, null, 1));
}
fs.writeFileSync(new URL("./sales-stall-crawl-" + (process.env.LABEL ?? "run") + ".log", import.meta.url), events.join("\n") + "\n");
const slow = report.filter((r) => r.ms).sort((a, b) => b.ms - a.ms).slice(0, 5).map((r) => `${r.ms} мс «${r.section} › ${r.text}»`);
console.log("самые долгие нажатия:\n  " + slow.join("\n  "));
console.log("события сторожа (нет ответа / медленный ответ / долгое нажатие / восстановление): " + events.filter((e) => /НЕТ ОТВЕТА|МЕДЛЕННЫЙ|ДОЛГОЕ|ВОССТАНОВЛЕНИЕ/.test(e)).length);
console.log("общее время: " + ((Date.now() - T0) / 1000).toFixed(0) + " с");

const by = {};
for (const r of report) by[r.status] = (by[r.status] ?? 0) + 1;
console.log(JSON.stringify({ sections: sections.length, clicks: report.length, level1: report.filter((r) => r.level === 1).length, level2: report.filter((r) => r.level === 2).length, byStatus: by }, null, 1));
for (const status of ["no-effect", "technical-error-text", "console-error", "crawl-error", "ipc-failed-readable", "drift"]) {
  const list = report.filter((r) => r.status === status);
  if (list.length) {
    console.log(`\n== ${status} (${list.length}) ==`);
    for (const r of list) console.log(`  [${r.section} › ${r.view}] #${r.i} «${r.text}» ${r.rawError ?? r.err ?? (r.errors ?? []).join(" | ") ?? ""} ${(r.ipc ?? []).filter((x) => x.includes("✗")).join(" ")}`);
  }
}
