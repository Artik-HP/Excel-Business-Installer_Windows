import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { docScreenshot } from "./doc-screenshot";

let root: string, app: ElectronApplication, page: Page;
async function start() {
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (v): v is [string, string] => v[1] !== undefined,
      ),
    ),
    STOREFLOW_TEST_DATA: path.join(root, "data"),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
    env,
  });
  page = await app.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Главная", exact: true }),
  ).toBeVisible();
}
test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-session-ui-"));
  await start();
});
test.afterEach(async () => {
  await app?.close();
  if (root) fs.rmSync(root, { recursive: true, force: true });
});
async function choose(source: string, output: string | null) {
  await app.evaluate(
    ({ dialog }, v) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [v.source],
      });
      dialog.showSaveDialog = async () =>
        v.output
          ? { canceled: false, filePath: v.output }
          : { canceled: true, filePath: "" };
    },
    { source, output },
  );
}
async function workspace() {
  await page
    .locator("nav")
    .getByRole("button", { name: "Excel", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Торговые таблицы", exact: true })
    .click();
  return page.getByRole("dialog", { name: "Торговые таблицы", exact: true });
}
async function sourceFile() {
  const source = path.join(root, "stock.xlsx"),
    book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([
    [
      "SKU",
      "Store",
      "Stock",
      "Sales",
      "Reserve",
      "Pack",
      "Incoming",
      "Maximum",
    ],
    ["001", "A", 20, 0, 0, 1, 0, 100],
    ["001", "B", 0, 10, 0, 1, 0, 100],
  ]);
  await book.xlsx.writeFile(source);
  return source;
}
test("saves settings, fully restarts, restores without original and recalculates the same procurement report", async () => {
  const source = await sourceFile(),
    session = path.join(root, "work.sftsession"),
    output = path.join(root, "report.xlsx");
  await choose(source, session);
  let modal = await workspace();
  await modal
    .getByRole("button", { name: "Открыть торговые файлы", exact: true })
    .click();
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await modal.getByLabel("Дней в периоде продаж", { exact: true }).fill("10");
  await modal.getByLabel("Дней покрытия", { exact: true }).fill("10");
  await modal
    .getByLabel("Режим расчёта закупки", { exact: true })
    .selectOption("store");
  await modal
    .getByRole("button", { name: "Рассчитать аналитику", exact: true })
    .click();
  await expect(modal.getByTestId("trade-analysis")).toContainText("закупка 10");
  await modal
    .getByRole("button", { name: "Сохранить сеанс", exact: true })
    .click();
  await expect(modal.getByTestId("trade-session-status")).toContainText(
    "Сохранено",
  );
  expect(fs.existsSync(session)).toBe(true);
  await choose(session, output);
  await modal.getByRole("button", { name: "Сравнить с сохранённым сеансом" }).click();
  const comparison = page.getByRole("dialog", { name: "Сравнить с сохранённым сеансом" });
  await expect(comparison).toContainText("Настройки и выбранные листы совпадают");
  await expect(comparison.getByRole("row", { name: /stock.xlsx.*Data.*Совпадает/ })).toBeVisible();
  const firstProcess = app.process().pid;
  await app.close();
  fs.unlinkSync(source);
  await start();
  expect(app.process().pid).not.toBe(firstProcess);
  await choose(session, output);
  modal = await workspace();
  await modal
    .getByRole("button", { name: "Открыть сеанс", exact: true })
    .click();
  await expect(modal.getByRole("status")).toContainText(
    "выполните расчёт заново",
  );
  await expect(modal.getByTestId("trade-session-status")).toContainText(
    "work.sftsession · Сохранено",
  );
  await expect(modal.getByTestId("trade-analysis")).toHaveCount(0);
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await expect(
    modal.getByLabel("Дней в периоде продаж", { exact: true }),
  ).toHaveValue("10");
  await expect(
    modal.getByLabel("Режим расчёта закупки", { exact: true }),
  ).toHaveValue("store");
  await modal
    .getByRole("button", { name: "Рассчитать аналитику", exact: true })
    .click();
  await expect(modal.getByTestId("trade-analysis")).toContainText("закупка 10");
  await modal
    .getByTestId("trade-analysis")
    .getByRole("button", { name: "Экспорт аналитики", exact: true })
    .click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  const report = new ExcelJS.Workbook();
  await report.xlsx.readFile(output);
  expect(report.worksheets).toHaveLength(5);
  expect(report.getWorksheet("К закупке")!.getRow(2).values).toContain("001");
  await page.setViewportSize({ width: 1024, height: 850 });
  await modal
    .getByRole("button", { name: "Сохранить сеанс", exact: true })
    .scrollIntoViewIfNeeded();
  await expect(
    modal.getByRole("button", { name: "Сохранить сеанс", exact: true }),
  ).toBeInViewport();
  await modal
    .getByRole("button", { name: "Сохранить сеанс", exact: true })
    .focus();
  await expect(
    modal.getByRole("button", { name: "Сохранить сеанс", exact: true }),
  ).toBeFocused();
  expect(
    await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await page.screenshot({
    path: docScreenshot(
      "audit-evidence/20261022-storeflow-sessions/evidence/restored-1024.png",
    ),
    fullPage: true,
  });
});

test("tracks settings-only changes and cancellation while closing or replacing a workspace", async () => {
  const source = await sourceFile(),
    file = path.join(root, "draft.sftsession");
  await choose(source, file);
  const modal = await workspace();
  await modal
    .getByRole("button", { name: "Открыть торговые файлы", exact: true })
    .click();
  await modal
    .getByRole("button", { name: "Сохранить сеанс", exact: true })
    .click();
  await expect(modal.getByTestId("trade-session-status")).toContainText(
    "Сохранено",
  );
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await modal
    .getByLabel("Режим расчёта закупки", { exact: true })
    .selectOption("store");
  await expect(modal.getByTestId("trade-session-status")).toContainText(
    "Есть несохранённые изменения",
  );
  await modal
    .getByRole("button", { name: "Открыть сеанс", exact: true })
    .click();
  let leave = page.getByRole("dialog", {
    name: "Несохранённый сеанс",
    exact: true,
  });
  await leave.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(
    modal.getByLabel("Режим расчёта закупки", { exact: true }),
  ).toHaveValue("store");
  await choose(source, null);
  await modal.getByRole("button", { name: "×", exact: true }).click();
  leave = page.getByRole("dialog", {
    name: "Несохранённый сеанс",
    exact: true,
  });
  await leave
    .getByRole("button", { name: "Сохранить сеанс", exact: true })
    .click();
  // Existing-file save needs no dialog, so it succeeds and closes.
  await expect(modal).toHaveCount(0);
  const opened = await workspace();
  await choose(file, null);
  await opened
    .getByRole("button", { name: "Открыть сеанс", exact: true })
    .click();
  await expect(opened.getByTestId("trade-session-status")).toContainText(
    "Сохранено",
  );
  await opened
    .getByRole("button", { name: "Сохранить сеанс как…", exact: true })
    .click();
  await expect(opened.getByTestId("trade-session-status")).toContainText(
    "draft.sftsession · Сохранено",
  );
});

test("a cancelled first save and a corrupt import keep the working tables and unfinished mapping", async () => {
  const source = await sourceFile(),
    file = path.join(root, "draft.sftsession"),
    bad = path.join(root, "bad.sftsession");
  await choose(source, null);
  let modal = await workspace();
  await modal
    .getByRole("button", { name: "Открыть торговые файлы", exact: true })
    .click();
  await modal.getByRole("button", { name: "×", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Несохранённый сеанс", exact: true })
    .getByRole("button", { name: "Сохранить сеанс", exact: true })
    .click();
  await expect(modal).toBeVisible();
  await expect(modal.getByTestId("trade-session-status")).toContainText(
    "Есть несохранённые изменения",
  );
  await modal
    .getByRole("tab", { name: "Планирование перемещений", exact: true })
    .click();
  await modal.getByLabel("Артикул / SKU", { exact: true }).selectOption("");
  await choose(source, file);
  await modal
    .getByRole("button", { name: "Сохранить сеанс", exact: true })
    .click();
  await expect(modal.getByTestId("trade-session-status")).toContainText(
    "Сохранено",
  );
  fs.writeFileSync(bad, "corrupt");
  await choose(bad, file);
  await modal
    .getByRole("button", { name: "Открыть сеанс", exact: true })
    .click();
  await expect(modal.getByRole("alert")).toBeVisible();
  await expect(modal.getByLabel("Артикул / SKU", { exact: true })).toHaveValue(
    "",
  );
  await expect(modal.getByTestId("trade-session-status")).toContainText(
    "draft.sftsession · Сохранено",
  );
  await app.close();
  await start();
  await choose(file, null);
  modal = await workspace();
  await modal
    .getByRole("button", { name: "Открыть сеанс", exact: true })
    .click();
  await modal
    .getByRole("tab", { name: "Планирование перемещений", exact: true })
    .click();
  await expect(modal.getByLabel("Артикул / SKU", { exact: true })).toHaveValue(
    "",
  );
});

test("new controls and an invalid-session error use the selected English and Ukrainian language", async () => {
  const bad = path.join(root, "bad.sftsession");
  fs.writeFileSync(bad, "corrupt");
  for (const v of [
    {
      code: "en",
      settings: "Settings",
      title: "Trade tables",
      open: "Open session",
      error: "The session file is damaged or uses an unsupported format",
    },
    {
      code: "uk",
      settings: "Налаштування",
      title: "Торгові таблиці",
      open: "Відкрити сеанс",
      error: "Файл сеансу пошкоджено або він має непідтримуваний формат",
    },
  ]) {
    await page
      .locator("nav")
      .getByRole("button", {
        name: /^(Настройки|Settings|Налаштування)$/,
        exact: true,
      })
      .click();
    await page
      .getByLabel(/^(Язык|Language|Мова)$/)
      .first()
      .selectOption(v.code);
    await expect(
      page.getByRole("heading", { name: v.settings, exact: true }).first(),
    ).toBeVisible();
    await page
      .locator("nav")
      .getByRole("button", { name: "Excel", exact: true })
      .click();
    await page.getByRole("button", { name: v.title, exact: true }).click();
    const modal = page.getByRole("dialog", { name: v.title, exact: true });
    await choose(bad, null);
    await modal.getByRole("button", { name: v.open, exact: true }).click();
    await expect(modal.getByRole("alert")).toContainText(v.error);
    await modal.getByRole("button", { name: "×", exact: true }).click();
  }
});
