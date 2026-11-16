import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
  type Locator,
} from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import ExcelJS from "exceljs";
import { Service } from "../../src/core/service";
import type { Snapshot } from "../../src/shared/contracts";
import type { TradeTransferBatch } from "../../src/shared/trading";
let root: string,
  app: ElectronApplication,
  page: Page,
  storeA: string,
  product: string;
async function start() {
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (x): x is [string, string] => x[1] !== undefined,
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
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-next-ui-"));
  const svc = new Service(path.join(root, "data"));
  try {
    const stores = ["A", "B", "C"].map((name) =>
      svc.ledger.saveStore({ name, address: "", contact: "", active: true }),
    );
    storeA = stores[0].id;
    product = svc.ledger.saveProduct({
      sku: "001",
      name: "Synthetic",
      unit: "pcs",
      price: 200,
      cost: 100,
    }).id;
    svc.ledger.post({
      id: randomUUID(),
      kind: "receipt",
      store: storeA,
      lines: [{ product, qty: 10000 }],
    });
  } finally {
    svc.workflow.dispose();
    svc.db.close();
  }
  await start();
});
test.afterEach(async () => {
  await app?.close();
  const target = path.resolve(root);
  if (
    path.dirname(target).toLowerCase() !==
      path.resolve(os.tmpdir()).toLowerCase() ||
    !path.basename(target).startsWith("sf-next-ui-")
  )
    throw new Error("Unsafe next-stage test cleanup");
  fs.rmSync(target, {
    recursive: true,
    force: true,
    maxRetries: 15,
    retryDelay: 200,
  });
});
async function choose(source: string, output: string) {
  await app.evaluate(
    ({ dialog }, input) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [input.source],
      });
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: input.output,
      });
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
async function open(source: string, output: string) {
  await choose(source, output);
  const modal = await workspace();
  await modal
    .getByRole("button", { name: "Открыть торговые файлы", exact: true })
    .click();
  await expect(
    modal.getByRole("tab", { name: "Планирование перемещений", exact: true }),
  ).toBeVisible();
  return modal;
}
async function book(rows: (string | number)[][]) {
  const file = path.join(root, "synthetic.xlsx"),
    b = new ExcelJS.Workbook();
  b.addWorksheet("Data").addRows(rows);
  await b.xlsx.writeFile(file);
  return file;
}
async function confirm(modal: Locator, text: string) {
  await page
    .getByRole("dialog")
    .filter({ hasText: text })
    .last()
    .getByRole("button", { name: "Подтверждение", exact: true })
    .click();
  await expect(modal).toBeVisible();
}
const snap = () =>
  page.evaluate(() => window.storeflow.call<Snapshot>("snapshot", {}));

test("autosave restores the receipt calculation date and monthly mappings after an abrupt exit", async () => {
  const source = await book([
    [
      "SKU",
      "Store",
      "Stock",
      "Incoming",
      "Received",
      "Due date",
      "2025-01",
      "2025-02",
      "2025-03",
    ],
    ["001", "A", 3, 8, 3, "2026-10-25", 1, 2, 3],
  ]);
  let modal = await open(source, path.join(root, "unused.xlsx"));
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await modal
    .getByLabel("Дата расчёта поступлений", { exact: true })
    .fill("2026-10-24");
  let history = modal.getByTestId("trade-history");
  await history.locator(":scope > summary").click();
  await history
    .getByRole("button", { name: "Сопоставить столбцы ГГГГ-ММ", exact: true })
    .click();
  await expect(modal.getByTestId("trade-recovery-status")).toContainText(
    "Копия для восстановления записана",
    { timeout: 15000 },
  );
  await expect(modal.getByTestId("trade-recovery-status")).not.toContainText(
    "ожидают",
    { timeout: 15000 },
  );
  const pid = app.process().pid!;
  execFileSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
    windowsHide: true,
    stdio: "ignore",
  });
  fs.unlinkSync(source);
  await start();
  modal = await workspace();
  await modal
    .getByRole("button", { name: /^Копии для восстановления/ })
    .click();
  await page
    .getByRole("dialog", { name: "Копии для восстановления", exact: true })
    .getByRole("button", { name: "Восстановить", exact: true })
    .click();
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await expect(
    modal.getByLabel("Дата расчёта поступлений", { exact: true }),
  ).toHaveValue("2026-10-24");
  history = modal.getByTestId("trade-history");
  await history.locator(":scope > summary").click();
  await expect(history.getByLabel("Месяц 3", { exact: true })).toHaveValue(
    "2025-03",
  );
});

test("UI plan creates durable drafts without movements, then explicitly posts the entire batch once", async () => {
  const source = await book([
      ["SKU", "Store", "Stock"],
      ["001", "A", 10],
      ["001", "B", 0],
      ["001", "C", 0],
    ]),
    before = fs.readFileSync(source);
  let modal = await open(source, path.join(root, "out.xlsx"));
  await modal
    .getByRole("tab", { name: "Планирование перемещений", exact: true })
    .click();
  await modal
    .getByLabel("Магазины-источники (через |; пусто — все)", { exact: true })
    .fill("A");
  await modal
    .getByLabel("Магазины-получатели (через |; пусто — все)", { exact: true })
    .fill("B|C");
  await modal
    .getByLabel("Целевой остаток получателя", { exact: true })
    .fill("4");
  await modal
    .getByRole("button", { name: "Рассчитать перемещения", exact: true })
    .click();
  let ledger = modal.getByTestId("trade-ledger");
  await ledger.locator(":scope > summary").click();
  await ledger
    .getByRole("button", { name: "Предпросмотр черновиков", exact: true })
    .click();
  await ledger
    .getByTestId("trade-ledger-preview")
    .locator("details > summary")
    .first()
    .click();
  await expect(ledger.getByTestId("trade-ledger-preview")).toContainText(
    "Synthetic",
  );
  await ledger
    .getByRole("button", { name: "Сохранить комплект черновиков", exact: true })
    .click();
  await confirm(modal, "Сохранить этот комплект?");
  await expect(ledger.getByTestId("trade-ledger-batch")).toHaveCount(1);
  expect(
    (await snap()).balances.find(
      (x) => x.store === storeA && x.product === product,
    )!.qty,
  ).toBe(10000);
  expect(
    (await snap()).documents.filter((x) => x.kind === "transfer"),
  ).toHaveLength(0);
  await app.close();
  await start();
  modal = await workspace();
  ledger = modal.getByTestId("trade-ledger");
  await ledger.locator(":scope > summary").click();
  await ledger
    .getByRole("button", { name: "Показать мои комплекты", exact: true })
    .click();
  const batch = ledger.getByTestId("trade-ledger-batch");
  await batch.locator(":scope > summary").click();
  await batch
    .getByRole("button", { name: "Провести комплект", exact: true })
    .click();
  await confirm(modal, "Отправить все перемещения комплекта в путь?");
  await expect(batch).toContainText("Отправлен в путь");
  const snapshot = await snap();
  expect(
    snapshot.balances.find((x) => x.store === storeA && x.product === product)!
      .qty,
  ).toBe(2000);
  expect(snapshot.documents.filter((x) => x.kind === "transfer")).toHaveLength(
    2,
  );
  expect(
    snapshot.documents
      .filter((x) => x.kind === "transfer")
      .every((x) => x.status === "transit"),
  ).toBe(true);
  const batches = await page.evaluate(() =>
    window.storeflow.call<TradeTransferBatch[]>("tradeTransferList", {}),
  );
  await page.evaluate(
    (id) => window.storeflow.call("tradeTransferPost", { id, confirm: true }),
    batches[0].id,
  );
  expect(
    (await snap()).balances.find(
      (x) => x.store === storeA && x.product === product,
    )!.qty,
  ).toBe(2000);
  expect(fs.readFileSync(source)).toEqual(before);
});

test("UI dated partial receipts exclude overdue/later quantities and export the whole numeric calculation", async () => {
  const source = await book([
    ["SKU", "Store", "Stock", "Sales", "Incoming", "Received", "Due date"],
    ["001", "A", 3, 10, 8, 3, "2026-10-24"],
    ["001", "B", 3, 10, 8, 3, "2026-10-23"],
    ["001", "C", 3, 10, 8, 3, "2026-11-04"],
  ]);
  const output = path.join(root, "dated.xlsx"),
    modal = await open(source, output);
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await modal.getByLabel("Дней в периоде продаж", { exact: true }).fill("10");
  await modal.getByLabel("Дней покрытия", { exact: true }).fill("10");
  await modal
    .getByLabel("Режим расчёта закупки", { exact: true })
    .selectOption("store");
  await modal
    .getByLabel("Дата расчёта поступлений", { exact: true })
    .fill("2026-10-24");
  await modal
    .getByRole("button", { name: "Рассчитать аналитику", exact: true })
    .click();
  const result = modal.getByTestId("trade-analysis");
  await expect(result).toContainText("получено");
  const rows = result.locator("tbody tr");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("закупка 2");
  await expect(rows.nth(1)).toContainText("закупка 7");
  await expect(rows.nth(2)).toContainText("закупка 7");
  await result
    .getByRole("button", { name: "Экспорт аналитики", exact: true })
    .click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  const exported = new ExcelJS.Workbook();
  await exported.xlsx.readFile(output);
  const sheet = exported.getWorksheet("Товары")!,
    headers = sheet.getRow(1).values as string[];
  expect(sheet.rowCount).toBe(4);
  expect(sheet.getCell(2, headers.indexOf("Уже получено")).value).toBe(3);
  expect(
    sheet.getCell(3, headers.indexOf("Просроченное поступление")).value,
  ).toBe(5);
});

test("monthly XYZ/seasonality export and manual session restore use real observations without source files", async () => {
  const periods = Array.from(
    { length: 24 },
    (_, i) =>
      `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`,
  );
  const source = await book([
      ["SKU", "Store", "Stock", ...periods],
      ["001", "A", 3, ...periods.map((_, i) => (i % 12 === 0 ? 20 : 10))],
    ]),
    session = path.join(root, "work.sftsession"),
    output = path.join(root, "history.xlsx");
  let modal = await open(source, output);
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  let history = modal.getByTestId("trade-history");
  await history.locator(":scope > summary").click();
  await history
    .getByRole("button", { name: "Сопоставить столбцы ГГГГ-ММ", exact: true })
    .click();
  await expect(history.getByLabel("Месяц 24", { exact: true })).toHaveValue(
    "2025-12",
  );
  await history
    .getByRole("button", { name: "Рассчитать XYZ и сезонность", exact: true })
    .click();
  await expect(history.getByTestId("trade-history-result")).toContainText(
    "1.8462",
  );
  await history
    .getByRole("button", { name: "Экспорт XYZ и сезонности", exact: true })
    .click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  const exported = new ExcelJS.Workbook();
  await exported.xlsx.readFile(output);
  expect(exported.worksheets[0].getCell("E2").value).toBe(1.8462);
  expect(typeof exported.worksheets[0].getCell("D2").value).toBe("number");
  await choose(source, session);
  await modal
    .getByRole("button", { name: "Сохранить сеанс", exact: true })
    .click();
  await expect(modal.getByTestId("trade-session-status")).toContainText(
    "Сохранено",
  );
  await app.close();
  fs.unlinkSync(source);
  await start();
  await choose(session, output);
  modal = await workspace();
  await modal
    .getByRole("button", { name: "Открыть сеанс", exact: true })
    .click();
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  history = modal.getByTestId("trade-history");
  await history.locator(":scope > summary").click();
  await expect(history.getByLabel("Месяц 24", { exact: true })).toHaveValue(
    "2025-12",
  );
  await expect(history.getByTestId("trade-history-result")).toHaveCount(0);
  await history
    .getByRole("button", { name: "Рассчитать XYZ и сезонность", exact: true })
    .click();
  await expect(history.getByTestId("trade-history-result")).toContainText(
    "1.8462",
  );
});

test("new controls and history limitations follow English and Ukrainian UI languages", async () => {
  const source = await book([
    ["SKU", "Store", "Stock", "2025-01", "2025-02", "2025-03"],
    ["001", "A", 0, 0, 0, 0],
  ]);
  await page.evaluate(() =>
    window.storeflow.call("settings", {
      language: "en",
      theme: "light",
      currency: "UAH",
      autoBackup: "off",
    }),
  );
  await page.keyboard.press("F5");
  await choose(source, path.join(root, "out.xlsx"));
  await page
    .locator("nav")
    .getByRole("button", { name: "Excel", exact: true })
    .click();
  await page.getByRole("button", { name: "Trade tables", exact: true }).click();
  let modal = page.getByRole("dialog", { name: "Trade tables", exact: true });
  await modal
    .getByRole("button", { name: "Open trade files", exact: true })
    .click();
  await modal
    .getByRole("tab", { name: "Stock and sales analysis", exact: true })
    .click();
  let history = modal.getByTestId("trade-history");
  await history.locator(":scope > summary").click();
  await history
    .getByRole("button", { name: "Map YYYY-MM columns", exact: true })
    .click();
  await history
    .getByRole("button", { name: "Calculate XYZ and seasonality", exact: true })
    .click();
  await expect(history.getByTestId("trade-history-result")).toContainText(
    "No positive mean demand",
  );
  await page.evaluate(() =>
    window.storeflow.call("settings", {
      language: "uk",
      theme: "light",
      currency: "UAH",
      autoBackup: "off",
    }),
  );
  await page.keyboard.press("F5");
  modal = page.getByRole("dialog", { name: "Торгові таблиці", exact: true });
  await expect(
    modal.getByText("XYZ та сезонність за місяцями", { exact: true }),
  ).toBeVisible();
  history = modal.getByTestId("trade-history");
  await expect(history.getByTestId("trade-history-result")).toContainText(
    "Немає додатного середнього попиту",
  );
});
