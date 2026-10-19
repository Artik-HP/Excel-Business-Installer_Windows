import { test, expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";
let root: string, app: ElectronApplication, page: Page;
test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-remediation-ui-"));
  const env: Record<string,string> = { ...Object.fromEntries(Object.entries(process.env).filter((e): e is [string,string] => e[1] !== undefined)), STOREFLOW_TEST_DATA: path.join(root, "data") };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env });
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
});
test.afterEach(async () => { await app?.close(); if (root) fs.rmSync(root, { recursive: true, force: true }); });

test("period selection has a visible accessible state; keyboard search works", async () => {
  expect(await page.evaluate(async () => { try { await window.storeflow.call("telegramRead", {command:"report"}); return "allowed"; } catch { return "denied"; } })).toBe("denied");
  const period = page.locator(".period");
  await expect(period.getByRole("button", {name:"За всё время",exact:true})).toHaveAttribute("aria-pressed", "true");
  await period.getByRole("button", {name:"Сегодня",exact:true}).click();
  await expect(period.getByRole("button", {name:"Сегодня",exact:true})).toHaveAttribute("aria-pressed", "true");
  await period.locator('input[type="date"]').first().fill("2026-01-01");
  await expect(period.locator('button[aria-pressed="true"]')).toHaveCount(0);
  await page.keyboard.press("Control+f");
  await expect(page.getByRole("searchbox")).toBeFocused();
});

test("range editing, sheet operations and full ODS export work through Electron IPC", async () => {
  const source = path.join(root, "source.xlsx"), output = path.join(root, "out.ods");
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["SKU", "Name", "Price"], ["007", "Old", 12.5], ["008", "Second", 18]]), "Data");
  fs.writeFileSync(source, XLSX.write(book, {type:"buffer",bookType:"xlsx"}));
  const before = fs.readFileSync(source);
  await app.evaluate(({dialog}, {source,output}) => {
    dialog.showOpenDialog = async () => ({canceled:false,filePaths:[source]});
    dialog.showSaveDialog = async () => ({canceled:false,filePath:output});
  }, {source,output});
  await page.locator("nav").getByRole("button", {name:"Excel",exact:true}).click();
  await page.getByRole("button", {name:"Открыть таблицу",exact:true}).click();
  await page.getByRole("button", {name:"Редактор таблицы",exact:true}).click();
  const editor = page.getByRole("dialog", {name:"Редактор таблицы",exact:true});
  await editor.getByLabel("Данные диапазона", {exact:true}).fill("009\tChanged\n010\tOther");
  await editor.getByRole("button", {name:"Применить диапазон",exact:true}).click();
  await expect(editor.getByRole("textbox", {name:"2 · SKU",exact:true})).toHaveValue("009");
  await editor.getByLabel("Новое имя листа",{exact:true}).fill("Renamed");
  await editor.getByRole("button",{name:"Переименовать лист",exact:true}).click();
  await expect(editor.getByLabel("Лист",{exact:true})).toHaveValue("Renamed");
  await editor.getByLabel("Новое имя листа",{exact:true}).fill("Copy");
  await editor.getByRole("button",{name:"Дублировать лист",exact:true}).click();
  await expect(editor.getByLabel("Лист",{exact:true})).toHaveValue("Copy");
  await editor.getByRole("button",{name:"Лист раньше",exact:true}).click();
  await editor.getByRole("button",{name:"Сохранить всю книгу",exact:true}).click();
  await expect.poll(() => fs.existsSync(output)).toBe(true);
  const result = XLSX.read(fs.readFileSync(output), {type:"buffer"});
  expect(result.SheetNames).toEqual(["Copy","Renamed"]);
  expect(result.Sheets.Copy.A2.v).toBe("009"); expect(result.Sheets.Copy.C2.v).toBe(12.5);
  expect(fs.readFileSync(source)).toEqual(before);
  fs.mkdirSync("audit-remediation/evidence/screenshots",{recursive:true});
  await page.screenshot({path:"audit-remediation/evidence/screenshots/workbook.png",fullPage:true});
});

test("document read failures are shown instead of a successful empty list", async () => {
  await app.evaluate(({ipcMain}) => {
    const handlers = ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, ...args: unknown[]) => unknown> };
    const entry = [...handlers._invokeHandlers.entries()].find(([name]) => name.includes("call"));
    if (!entry) throw new Error("IPC call handler missing");
    const [name, original] = entry;
    ipcMain.removeHandler(name);
    ipcMain.handle(name, (event, ...args) => args[0] === "docSources" ? Promise.reject(new Error("SYNTHETIC DOCUMENT READ FAILURE")) : original(event, ...args));
  });
  await page.locator("nav").getByRole("button",{name:"Документы",exact:true}).click();
  await expect(page.getByRole("alert").filter({hasText:"SYNTHETIC DOCUMENT READ FAILURE"}).first()).toBeVisible();
});

test("session read failure keeps the app closed and supports a real retry", async () => {
  await app.evaluate(({ipcMain}) => {
    const handlers = ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, ...args: unknown[]) => unknown> };
    const original = handlers._invokeHandlers.get("storeflow:call")!;
    let fail = true;
    ipcMain.removeHandler("storeflow:call");
    ipcMain.handle("storeflow:call", (event, ...args) => {
      if (args[0] === "session" && fail) { fail = false; throw new Error("SYNTHETIC SESSION FAILURE"); }
      return original(event, ...args);
    });
  });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("SYNTHETIC SESSION FAILURE");
  await expect(page.locator("nav")).toHaveCount(0);
  await page.getByRole("button", {name:"Повторить загрузку",exact:true}).click();
  await expect(page.getByRole("heading", {name:"Главная",exact:true})).toBeVisible();
});
