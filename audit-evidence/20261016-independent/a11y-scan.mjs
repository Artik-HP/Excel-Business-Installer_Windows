// Аудит доступности: обход всех разделов меню на демо-данных, поиск управляющих элементов без доступного имени,
// полей без подписи, картинок без alt, повторяющихся id и плохого порядка заголовков. Запуск из корня проекта:
//   node audit-evidence/20261016-independent/a11y-scan.mjs
import { _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-a11y-"));
const env = { ...process.env, STOREFLOW_TEST_DATA: dir };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ args: ["."], env });
const page = await app.firstWindow();
await page.getByRole("heading", { name: "Главная", exact: true }).waitFor();
await page.evaluate(() => window.storeflow.call("demo", { enabled: true }));
await page.waitForTimeout(600);

const scan = () =>
  page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    };
    const text = (el) => (el.textContent || "").replace(/\s+/g, " ").trim();
    const nameOf = (el) => {
      const aria = el.getAttribute("aria-label");
      if (aria && aria.trim()) return aria.trim();
      const by = el.getAttribute("aria-labelledby");
      if (by) {
        const t = by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
        if (t) return t;
      }
      if (["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) {
        if (el.labels && el.labels.length) {
          const t = [...el.labels].map(text).join(" ").trim();
          if (t) return t;
        }
        const closest = el.closest("label");
        if (closest && text(closest)) return text(closest);
        if (el.getAttribute("title")) return el.getAttribute("title");
        return "";
      }
      const own = text(el);
      if (own) return own;
      const img = el.querySelector("img[alt]");
      if (img && img.getAttribute("alt")) return img.getAttribute("alt");
      return el.getAttribute("title") || "";
    };
    const selector = "button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=checkbox], [role=switch], summary";
    const unnamed = [];
    for (const el of document.querySelectorAll(selector)) {
      if (!visible(el)) continue;
      if (!nameOf(el)) unnamed.push(el.outerHTML.replace(/\s+/g, " ").slice(0, 150));
    }
    const noAlt = [...document.querySelectorAll("img")].filter((i) => visible(i) && !i.hasAttribute("alt")).map((i) => i.outerHTML.slice(0, 120));
    const ids = {};
    for (const el of document.querySelectorAll("[id]")) ids[el.id] = (ids[el.id] || 0) + 1;
    const dupIds = Object.entries(ids).filter(([, n]) => n > 1).map(([id]) => id);
    const levels = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].filter(visible).map((h) => Number(h.tagName[1]));
    const skips = levels.filter((l, i) => i > 0 && l - levels[i - 1] > 1).length;
    const h1 = levels.filter((l) => l === 1).length;
    const tablesNoHeader = [...document.querySelectorAll("table")].filter((t) => visible(t) && !t.querySelector("th")).length;
    const controls = [...document.querySelectorAll(selector)].filter(visible).length;
    return { controls, unnamed, noAlt, dupIds, headingSkips: skips, h1, tablesNoHeader, lang: document.documentElement.lang };
  });

const items = await page.locator("nav button").evaluateAll((els) => els.map((e) => (e.textContent || "").trim()).filter(Boolean));
const report = [];
for (const name of [...new Set(items)]) {
  try {
    await page.locator("nav").getByRole("button", { name, exact: true }).first().click({ timeout: 3000 });
    await page.waitForTimeout(500);
    const r = await scan();
    report.push({ section: name, ...r });
  } catch (e) {
    report.push({ section: name, error: String(e).slice(0, 100) });
  }
}
await app.close();
fs.rmSync(dir, { recursive: true, force: true });
const total = report.reduce((a, r) => a + (r.controls ?? 0), 0);
const unnamed = report.flatMap((r) => (r.unnamed ?? []).map((u) => `${r.section}: ${u}`));
console.log(JSON.stringify({
  sections: report.length, controls: total, unnamedCount: unnamed.length,
  perSection: report.map((r) => ({ s: r.section, controls: r.controls, unnamed: r.unnamed?.length, noAlt: r.noAlt?.length, dupIds: r.dupIds, headingSkips: r.headingSkips, h1: r.h1, tablesNoHeader: r.tablesNoHeader, error: r.error })),
  unnamedSamples: [...new Set(unnamed)].slice(0, 25),
}, null, 1));
