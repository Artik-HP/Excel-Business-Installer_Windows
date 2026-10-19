// Обход всех кнопок интерфейса на демо-данных во временной папке (изолированно от рабочей базы).
// Для каждой кнопки: что вызвала (IPC-действия и их исход), открыла ли системный диалог, изменила ли страницу,
// показала ли ошибку (и понятна ли она), были ли ошибки консоли/страницы. Запуск из корня проекта:
//   node audit-evidence/20261016-claude-verify/button-crawl.mjs [имя_раздела ...]
// Системные диалоги и openExternal подменены (ничего не открывается и не пишется на диск вне временной папки).
import { _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const only = process.argv.slice(2);
const outFile = new URL("./button-crawl-final-results.json", import.meta.url);
const technical = /SQLITE|constraint failed|TypeError|ReferenceError|undefined|\[object|NaN|Cannot read|is not a function|ERR_|ENOENT|EACCES|at .*\(.*:\d+:\d+\)/i;

const settle = (page, ms) => page.waitForTimeout(ms);

async function launch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-crawl-"));
  const env = { ...process.env, STOREFLOW_TEST_DATA: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ args: ["."], env });
  const page = await app.firstWindow();
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await page.getByRole("heading", { name: "Главная", exact: true }).waitFor({ timeout: 20000 });
  await app.evaluate(({ dialog, shell, ipcMain }) => {
    const log = (globalThis.__sf = { dialogs: [], ipc: [] });
    dialog.showOpenDialog = async () => (log.dialogs.push("open"), { canceled: true, filePaths: [] });
    dialog.showSaveDialog = async () => (log.dialogs.push("save"), { canceled: true, filePath: undefined });
    dialog.showMessageBox = async () => (log.dialogs.push("message"), { response: 0, checkboxChecked: false });
    shell.openExternal = async () => void log.dialogs.push("external");
    shell.openPath = async () => (log.dialogs.push("openPath"), "");
    shell.showItemInFolder = () => void log.dialogs.push("showItem");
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

const peek = (app) =>
  app.evaluate(() => ({ dialogs: [...globalThis.__sf.dialogs], ipc: globalThis.__sf.ipc.map((r) => ({ ...r })) }));
const clear = (app) => app.evaluate(() => void ((globalThis.__sf.dialogs.length = 0), (globalThis.__sf.ipc.length = 0)));

const markButtons = (page) =>
  page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    };
    document.querySelectorAll("[data-crawl]").forEach((e) => e.removeAttribute("data-crawl"));
    const list = [];
    const seenRows = new Set();
    const tables = [...document.querySelectorAll('table')];
    for (const el of document.querySelectorAll("button, [role=button]")) {
      if (el.closest("nav") || el.disabled || !visible(el)) continue;
      const cell = el.closest('tbody td');
      if(cell) {
        const key = `${tables.indexOf(cell.closest('table'))}:${cell.cellIndex}:${[...cell.querySelectorAll('button,[role=button]')].indexOf(el)}`;
        if(seenRows.has(key)) continue;
        seenRows.add(key);
      }
      el.setAttribute("data-crawl", String(list.length));
      const text = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
      list.push({ i: list.length, text });
    }
    return list;
  });

const pageState = (page) =>
  page.evaluate(() => {
    const alerts = [...document.querySelectorAll("[role=alert], .notice, .error, [role=status]")]
      .map((e) => (e.textContent || "").replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 4);
    const dialog = document.querySelector("dialog[open]") ? true : false;
    const body = document.body.innerText || "";
    let h = 0;
    for (let i = 0; i < body.length; i++) h = (h * 31 + body.charCodeAt(i)) | 0;
    return { alerts, dialog, hash: h, len: body.length, nodes: document.getElementsByTagName("*").length, heading: document.querySelector("h1")?.textContent ?? "" };
  });

async function closeOverlay(page) {
  for (let k = 0; k < 3; k++) {
    const open = await page.evaluate(() => !!document.querySelector("dialog[open]"));
    if (!open) return;
    await page.keyboard.press("Escape");
    await settle(page, 150);
    const still = await page.evaluate(() => !!document.querySelector("dialog[open]"));
    if (!still) return;
    const cancel = page.locator("dialog[open] button").filter({ hasText: /Отмена|Cancel|Закрыть|Close|Скасувати|Закрити|Нет|No|×/ }).first();
    if (await cancel.count()) await cancel.click({ timeout: 1500 }).catch(() => {});
    await settle(page, 150);
  }
}

async function sectionNames(page) {
  return page.locator("nav button").evaluateAll((els) => [...new Set(els.map((e) => (e.textContent || "").trim()).filter(Boolean))]);
}

async function goto(page, name) {
  await page.locator("nav").getByRole("button", { name, exact: true }).first().click({ timeout: 4000 });
  await page.waitForFunction(n => document.querySelector('main h1')?.textContent === n, name);
  await settle(page, 100);
}

const report = [];
const probe = await launch();
const sections = (await sectionNames(probe.page)).filter((s) => !only.length || only.includes(s));
await probe.app.close();
fs.rmSync(probe.dir, { recursive: true, force: true });

const CANCEL = /^(×|Отмена|Cancel|Закрыть|Close|Скасувати|Закрити)$/;

async function observe(page, app, consoleErrors, click) {
  await clear(app);
  consoleErrors.length = 0;
  const before = await pageState(page);
  await click();
  for (let w = 0; w < 16; w++) {
    await settle(page, 250);
    const p = await peek(app);
    if (p.ipc.every((r) => r.ok !== undefined)) break;
  }
  await settle(page, 200);
  const after = await pageState(page);
  const p = await peek(app);
  const invalid = await page.evaluate(() => document.querySelectorAll("dialog[open] :invalid, form :invalid").length);
  const rec = {};
  rec.invalid = invalid;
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
const markInner = (page) =>
  page.evaluate(() => {
    document.querySelectorAll("[data-crawl-inner]").forEach((e) => e.removeAttribute("data-crawl-inner"));
    const list = [];
    for (const el of document.querySelectorAll("dialog[open] button")) {
      if (el.disabled) continue;
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) continue;
      el.setAttribute("data-crawl-inner", String(list.length));
      list.push({ j: list.length, text: (el.getAttribute("aria-label") || el.textContent || "").replace(/s+/g, " ").trim().slice(0, 60) });
    }
    return list;
  });

for (const section of sections) {
  let { app, page, dir } = await launch();
  const consoleErrors = [];
  const hook = (p) => {
    p.on("pageerror", (e) => consoleErrors.push("pageerror: " + String(e).slice(0, 160)));
    p.on("console", (m) => m.type() === "error" && consoleErrors.push("console: " + m.text().slice(0, 160)));
  };
  hook(page);
  await goto(page, section);
  const buttons = await markButtons(page);
  const total = buttons.length;
  console.error(`[${section}] кнопок: ${total}`);
  const other = sections.find((s) => s !== section) ?? section;
  const reset = async () => {
    await closeOverlay(page);
    if (other !== section) await goto(page, other);
    await goto(page, section);
    return markButtons(page);
  };
  const recover = async () => {
    try { await app.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
    ({ app, page, dir } = await launch());
    hook(page);
    await goto(page, section);
  };
  for (let i = 0; i < total; i++) {
    const rec = { section, i, text: buttons[i].text, level: 1 };
    let opensDialog = false;
    try {
      const now = await reset();
      if (!now[i] || now[i].text !== buttons[i].text) {
        rec.status = "drift";
        report.push(rec);
        continue;
      }
      Object.assign(rec, await observe(page, app, consoleErrors, () => page.locator(`[data-crawl="${i}"]`).click({ timeout: 3000, noWaitAfter: true })));
      opensDialog = rec.overlay;
    } catch (error) {
      rec.status = "crawl-error";
      rec.err = String(error).slice(0, 160);
      await recover();
    }
    report.push(rec);
    if (!opensDialog) continue;
    // второй уровень: кнопки внутри открывшегося окна
    let inner = [];
    try {
      await reset();
      await page.locator(`[data-crawl="${i}"]`).click({ timeout: 3000, noWaitAfter: true });
      await settle(page, 400);
      inner = await markInner(page);
    } catch { await recover(); continue; }
    for (const b of inner) {
      if (CANCEL.test(b.text)) continue;
      const r2 = { section, i, text: `${buttons[i].text} › ${b.text}`, level: 2 };
      try {
        await reset();
        await page.locator(`[data-crawl="${i}"]`).click({ timeout: 3000, noWaitAfter: true });
        await settle(page, 400);
        const cur = await markInner(page);
        if (!cur[b.j] || cur[b.j].text !== b.text) { r2.status = "drift"; report.push(r2); continue; }
        Object.assign(r2, await observe(page, app, consoleErrors, () => page.locator(`[data-crawl-inner="${b.j}"]`).click({ timeout: 3000, noWaitAfter: true })));
      } catch (error) {
        r2.status = "crawl-error";
        r2.err = String(error).slice(0, 160);
        await recover();
      }
      report.push(r2);
    }
  }
  await app.close().catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
  fs.writeFileSync(outFile, JSON.stringify(report, null, 1));
}

const by = {};
for (const r of report) by[r.status] = (by[r.status] ?? 0) + 1;
console.log(JSON.stringify({ sections: sections.length, clicks: report.length, level1: report.filter((r) => r.level === 1).length, level2: report.filter((r) => r.level === 2).length, byStatus: by }, null, 1));
for (const status of ["no-effect", "technical-error-text", "console-error", "crawl-error", "drift"]) {
  const list = report.filter((r) => r.status === status);
  if (list.length) {
    console.log(`
== ${status} (${list.length}) ==`);
    for (const r of list) console.log(`  [${r.section}] #${r.i} «${r.text}» ${r.rawError ?? r.err ?? (r.errors ?? []).join(" | ")}`);
  }
}
