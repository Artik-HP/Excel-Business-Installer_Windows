import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import ExcelJS from "exceljs";
import { formulaProviders } from "../../src/shared/excel-compatibility";
let app: ElectronApplication, page: Page, root: string;
test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-formula-ui-"));
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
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
  await page
    .locator("nav")
    .getByRole("button", { name: "Excel", exact: true })
    .click();
});
test.afterEach(async () => {
  try {
    await app?.evaluate(async ({ clipboard, ClipboardItem }) => {
      const items = (
        globalThis as unknown as {
          savedFormulaClipboard?: Awaited<ReturnType<typeof clipboard.read>>;
        }
      ).savedFormulaClipboard;
      if (items) {
        // Элемент буфера без единого типа данных (например, скопированные в Проводнике файлы) восстановить нельзя:
        // ClipboardItem без типов бросает исключение и ронял бы весь тест уже после его успешного завершения.
        const copies = await Promise.all(
          items
            .filter((item) => item.types.length)
            .map(
            async (item) =>
              new ClipboardItem(
                Object.fromEntries(
                  await Promise.all(
                    item.types.map(async (type) => [
                      type,
                      await item.getType(type),
                    ]),
                  ),
                ),
              ),
          ),
        );
        if (copies.length) await clipboard.write(copies);
      }
    });
  } finally {
    await app?.close();
    if (root) {
      const real = fs.realpathSync(root),
        temp = fs.realpathSync(os.tmpdir());
      if (
        !real.startsWith(temp + path.sep) ||
        !path.basename(real).startsWith("sf-formula-ui-")
      )
        throw new Error("Unexpected test directory");
      fs.rmSync(real, { recursive: true, force: true });
    }
  }
});
async function formulas() {
  await page
    .getByRole("button", { name: "Формулы и совместимость Excel", exact: true })
    .click();
  return page.getByRole("dialog", {
    name: "Формулы и совместимость Excel",
    exact: true,
  });
}
test("formula sites, clipboard prompt and version filtering work through actual IPC", async () => {
  await app.evaluate(async ({ clipboard }) => {
    (
      globalThis as unknown as {
        savedFormulaClipboard: Awaited<ReturnType<typeof clipboard.read>>;
      }
    ).savedFormulaClipboard = await clipboard.read();
  });
  await app.evaluate(({ shell }) => {
    const state = globalThis as unknown as { formulaUrls: string[] };
    state.formulaUrls = [];
    shell.openExternal = async (url) => {
      state.formulaUrls.push(url);
    };
  });
  const modal = await formulas();
  await expect(
    modal.getByLabel("Версия Excel", { exact: true }).locator("option"),
  ).toHaveCount(6);
  await modal
    .getByRole("button", { name: "Подготовить запрос", exact: true })
    .click();
  await expect(
    modal.getByLabel("Запрос для выбранного сайта", { exact: true }),
  ).toContainText("Target: Excel 2007");
  await modal
    .getByRole("button", { name: "Скопировать запрос", exact: true })
    .click();
  await expect(
    modal.getByText("Запрос скопирован. Вставьте его на выбранном сайте.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await app.evaluate(async ({ clipboard }) =>
      (await clipboard.readText()).includes("Target: Excel 2007"),
    ),
  ).toBe(true);
  await modal
    .getByRole("button", { name: "Открыть сайт · OreateAI", exact: true })
    .click();
  await modal
    .getByLabel("Сервис для формулы", { exact: true })
    .selectOption("kooko");
  await modal
    .getByRole("button", { name: "Открыть сайт · Kooko", exact: true })
    .click();
  expect(
    await app.evaluate(
      () => (globalThis as unknown as { formulaUrls: string[] }).formulaUrls,
    ),
  ).toEqual([formulaProviders.oreate.url, formulaProviders.kooko.url]);
  await modal
    .getByLabel("Полученная Excel-формула", { exact: true })
    .fill("=XLOOKUP(A1,B1:B3,C1:C3)");
  await modal.getByLabel("Версия Excel", { exact: true }).selectOption("2019");
  await modal
    .getByRole("button", { name: "Проверить формулу", exact: true })
    .click();
  await expect(
    modal.getByText("Функции недоступны в выбранной версии", { exact: true }),
  ).toBeVisible();
  await expect(
    modal.getByRole("button", {
      name: "Вставить в копию и сохранить XLSX",
      exact: true,
    }),
  ).toBeDisabled();
  await modal.getByLabel("Версия Excel", { exact: true }).selectOption("2021");
  await modal
    .getByRole("button", { name: "Проверить формулу", exact: true })
    .click();
  await expect(
    modal.getByText("Проверка версии и структуры пройдена", { exact: true }),
  ).toBeVisible();
  await expect(
    modal.getByRole("button", {
      name: "Вставить в копию и сохранить XLSX",
      exact: true,
    }),
  ).toBeEnabled();
  const shot = process.env.STOREFLOW_COMPAT_EVIDENCE_DIR;
  if (shot)
    await page.screenshot({
      path: path.join(shot, "formula-assistant.png"),
      fullPage: true,
    });
});
test("formula insertion exports a source-preserving XLSX copy and leaves source unchanged", async () => {
  const source = path.join(root, "source.xlsx"),
    output = path.join(root, "formula.xlsx"),
    book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Data");
  sheet.addRows([
    ["SKU", "Stock", "Existing"],
    ["007", 3, { formula: "B2*2", result: 6 }],
  ]);
  sheet.getCell("C2").numFmt = "0.00";
  await book.xlsx.writeFile(source);
  const before = fs.readFileSync(source);
  await app.evaluate(
    ({ dialog }, { source, output }) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [source],
      });
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: output,
      });
    },
    { source, output },
  );
  await page
    .getByRole("button", { name: "Открыть таблицу", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "source.xlsx", exact: true }),
  ).toBeVisible();
  const modal = await formulas();
  await modal
    .getByLabel("Полученная Excel-формула", { exact: true })
    .fill("=SUM(B2,4)");
  await modal
    .getByRole("button", { name: "Проверить формулу", exact: true })
    .click();
  await modal
    .getByRole("button", {
      name: "Вставить в копию и сохранить XLSX",
      exact: true,
    })
    .click();
  await expect(
    modal.getByText("XLSX сохранён. Откройте его в Excel для пересчёта.", {
      exact: true,
    }),
  ).toBeVisible();
  const result = new ExcelJS.Workbook();
  await result.xlsx.readFile(output);
  expect(result.getWorksheet("Data")!.getCell("D2").formula).toBe("SUM(B2,4)");
  expect(result.getWorksheet("Data")!.getCell("C2").formula).toBe("B2*2");
  expect(result.getWorksheet("Data")!.getCell("C2").numFmt).toBe("0.00");
  expect(result.getWorksheet("Data")!.getCell("A2").value).toBe("007");
  expect(fs.readFileSync(source)).toEqual(before);
  const evidence = process.env.STOREFLOW_COMPAT_EVIDENCE_DIR;
  if (evidence) {
    fs.copyFileSync(output, path.join(evidence, "ui-formula-copy.xlsx"));
    await page.screenshot({
      path: path.join(evidence, "formula-export.png"),
      fullPage: true,
    });
  }
});
test("trading workbook compatibility detects an unsupported formula before original export", async () => {
  const source = path.join(root, "modern.xlsx"),
    book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows([
    ["SKU", "Formula"],
    ["007", { formula: "_xlfn.XLOOKUP(A2,A2:A2,A2:A2)", result: "007" }],
  ]);
  await book.xlsx.writeFile(source);
  await app.evaluate(({ dialog }, source) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [source],
    });
  }, source);
  await page
    .getByRole("button", { name: "Торговые таблицы", exact: true })
    .click();
  const modal = page.getByRole("dialog", {
    name: "Торговые таблицы",
    exact: true,
  });
  await modal
    .getByRole("button", { name: "Открыть торговые файлы", exact: true })
    .click();
  await modal
    .getByRole("button", { name: "Проверить совместимость книги", exact: true })
    .click();
  await expect(modal.getByTestId("excel-compatibility")).toContainText(
    "XLOOKUP · Excel 2021+",
  );
  await modal.getByLabel("Версия Excel", { exact: true }).selectOption("2021");
  await modal
    .getByRole("button", { name: "Проверить совместимость книги", exact: true })
    .click();
  await expect(modal.getByTestId("excel-compatibility")).toContainText(
    "Несовместимые функции из справочника не найдены",
  );
});
