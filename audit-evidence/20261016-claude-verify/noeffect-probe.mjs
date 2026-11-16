// Проверка 11 «без эффекта»: выбрана ли кнопка уже (aria-pressed/selected/active) в момент нажатия.
import { _electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const targets = [["Главная","За всё время"],["Склады и остатки","За всё время"],["Продажи","За всё время"],["Закупки","Расчёт закупки"],["Прайс-листы","Импорт прайса"],["Конструктор переноса","1. Источник"],["Аналитика","За всё время"],["Аналитика","Обзор"],["Отчёты","За всё время"],["Документы","Сформировать"],["Автоматизация","Сценарии"]];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-probe-"));
const env = { ...process.env, STOREFLOW_TEST_DATA: dir }; delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ args: ["."], env });
const page = await app.firstWindow();
await page.getByRole("heading", { name: "Главная", exact: true }).waitFor();
await page.evaluate(() => window.storeflow.call("demo", { enabled: true }));
await page.waitForTimeout(600);
for (const [section, label] of targets) {
  await page.locator("nav").getByRole("button", { name: section, exact: true }).first().click();
  await page.waitForTimeout(400);
  const info = await page.evaluate((label) => {
    const b = [...document.querySelectorAll("button")].find((x) => !x.closest("nav") && (x.textContent || "").trim() === label);
    if (!b) return "кнопка не найдена";
    return { ariaPressed: b.getAttribute("aria-pressed"), ariaSelected: b.getAttribute("aria-selected"), ariaCurrent: b.getAttribute("aria-current"), cls: b.className, role: b.getAttribute("role") };
  }, label);
  console.log(section, "›", label, JSON.stringify(info));
}
await app.close();
fs.rmSync(dir, { recursive: true, force: true });
