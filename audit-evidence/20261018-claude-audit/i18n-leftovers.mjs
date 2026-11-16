// Непереведённый текст интерфейса: в английском режиме не должно быть кириллицы, в украинском — русских слов,
// кроме данных пользователя (названия товаров, точек, поставщиков из демо-набора).
// Обходит разделы и вкладки на временных данных; кнопки не нажимает (кроме переключения вкладок).
// Запуск: node audit-evidence/20261018-claude-audit/i18n-leftovers.mjs [en|uk]
import { _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const languages = process.argv.slice(2).length ? process.argv.slice(2) : ["en", "uk"];
const out = new URL("./i18n-leftovers.json", import.meta.url);
const report = {};
for (const lang of languages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-i18n-"));
  const env = { ...process.env, STOREFLOW_TEST_DATA: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.STOREFLOW_PACKAGED_EXE;
  const app = await _electron.launch({ args: ["."], env });
  const page = await app.firstWindow();
  await page.getByRole("heading", { name: "Главная", exact: true }).waitFor({ timeout: 20000 });
  await page.evaluate(() => window.storeflow.call("demo", { enabled: true }));
  await page.waitForTimeout(600);
  // данные демо — их кириллица не считается ошибкой перевода
  const corpus = await page.evaluate(async () => {
    const snap = await window.storeflow.call("snapshot", {});
    const words = new Set();
    const add = (s) => String(s ?? "").toLowerCase().match(/[\p{L}]+/gu)?.forEach((w) => words.add(w));
    for (const p of snap.products) { add(p.name); add(p.category); add(p.brand); add(p.description); add(p.manufacturer); add(p.location); }
    for (const s of [...snap.stores, ...snap.suppliers]) { add(s.name); add(s.address); add(s.contact); }
    for (const c of snap.categories) add(c);
    for (const d of snap.documents) add(d.note);
    return [...words];
  });
  const known = new Set(corpus);
  await page.evaluate((l) => window.storeflow.call("settings", { language: l, theme: "light", currency: "UAH", autoBackup: "off" }), lang);
  await page.waitForTimeout(900);
  const sections = await page.locator("nav button").evaluateAll((els) => els.map((e) => (e.textContent || "").trim()).filter(Boolean));
  const found = {};
  const scan = async (where) => {
    const text = await page.evaluate(() => {
      const skip = "td, option, code, input, textarea, [data-user], .brand-mark";
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const parts = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement;
        if (!el || el.closest(skip) || !el.offsetParent) continue;
        const t = (n.textContent || "").trim();
        if (t) parts.push(t);
      }
      return parts;
    });
    for (const part of text) {
      const words = part.toLowerCase().match(/[\p{L}]+/gu) ?? [];
      for (const w of words) {
        if (known.has(w)) continue;
        const cyrillic = /[А-Яа-яЁёІіЇїЄєҐґ]/.test(w);
        const russianOnly = /[ыэъё]/.test(w);
        const bad = lang === "en" ? cyrillic : lang === "uk" ? russianOnly : false;
        if (bad) (found[w] ??= new Set()).add(where + " ← «" + part.slice(0, 70) + "»");
      }
    }
  };
  for (let i = 0; i < sections.length; i++) {
    const name = (await page.locator("nav button").nth(i).textContent())?.trim();
    await page.locator("nav button").nth(i).click();
    await page.waitForTimeout(500);
    await scan(name);
    const tabs = await page.evaluate(() => [...document.querySelectorAll("[role=tab]")].map((t) => (t.textContent || "").trim()));
    for (let k = 0; k < tabs.length; k++) {
      await page.locator("[role=tab]").nth(k).click().catch(() => {});
      await page.waitForTimeout(450);
      await scan(name + " › " + tabs[k]);
    }
  }
  report[lang] = Object.fromEntries(Object.entries(found).map(([w, where]) => [w, [...where].slice(0, 3)]));
  console.log(`\n=== ${lang}: подозрительных слов ${Object.keys(found).length}`);
  for (const [w, where] of Object.entries(report[lang]).slice(0, 80)) console.log(`  ${w}  ← ${where[0]}`);
  await app.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
fs.writeFileSync(out, JSON.stringify(report, null, 1));
process.exit(0);
