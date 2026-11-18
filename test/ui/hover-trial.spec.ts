import { test, expect, _electron, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
let app: ElectronApplication, page: Page, profile: string;
const stage = path.resolve("local-work/stages/20261101-hover-trial/ui");
const call = <T>(action: string, input: unknown = {}) => page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [action, input] as const);
const nav = (name: string) => page.locator("nav").getByRole("button", { name, exact: true }).click();
async function launch() {
  if (process.env.STOREFLOW_PACKAGED_EXE && !process.env.STOREFLOW_VERIFICATION_ROOT) throw new Error("Packaged mutation tests require a separate verification artifact with embedded isolated anchors");
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined)); delete env.ELECTRON_RUN_AS_NODE;
  env.STOREFLOW_TEST_DATA = profile;
  app = await _electron.launch({ executablePath: process.env.STOREFLOW_PACKAGED_EXE, args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."], env });
  page = await app.firstWindow(); await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
  // Keep native pointer movements on the shared desktop out of this temporary
  // window. Playwright still sends its mouse and keyboard input through CDP.
  // DOM visibility alone does not establish native input focus in Electron.
  const window = await app.browserWindow(page);
  await window.evaluate(win => { win.setIgnoreMouseEvents(true); win.focus(); });
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
  await page.mouse.move(1, 1);
}
function anchorFiles() { const root = process.env.STOREFLOW_PACKAGED_EXE ? path.join(process.env.STOREFLOW_VERIFICATION_ROOT!, createHash("sha256").update(profile).digest("hex")) : profile; return process.env.STOREFLOW_PACKAGED_EXE ? [path.join(root, "a.json"), path.join(root, "b.json")] : [path.join(root, "access-primary.json"), path.join(root, "access-mirror.json")]; }
function nearExpiry(remainingMs: number) {
  for (const file of anchorFiles()) {
    const record = JSON.parse(fs.readFileSync(file, "utf8"));
    record.data.started = Date.now() - 72 * 3600000 + remainingMs; record.data.lastSeen = Date.now(); delete record.data.code;
    record.checksum = createHash("sha256").update(JSON.stringify(record.data)).digest("hex"); fs.writeFileSync(file, JSON.stringify(record));
  }
}
test.beforeEach(async () => { fs.mkdirSync(stage, { recursive: true }); profile = fs.mkdtempSync(path.join(stage, "p-")); await launch(); });
test.afterEach(async () => { await app?.close(); });

test("primary hover delay, one popup, pointer entry, article and command keep their behavior", async () => {
  await nav("Товары"); const add = page.getByRole("button", { name: "Добавить товар", exact: true });
  await add.hover(); await page.waitForTimeout(250); await expect(page.locator(".help-tooltip")).toHaveCount(0);
  await expect(page.locator(".help-tooltip")).toBeVisible(); await expect(page.locator(".help-tooltip")).toContainText("уникальный артикул");
  await page.locator(".help-tooltip").hover(); await page.waitForTimeout(350); await expect(page.locator(".help-tooltip")).toBeVisible();
  await page.keyboard.press("Escape"); await expect(page.locator(".help-tooltip")).toHaveCount(0);
  await add.click(); await expect(page.getByRole("dialog", { name: "Добавить товар", exact: true })).toBeVisible();
  await page.getByLabel("Артикул", { exact: true }).fill("DRAFT-A");
  await page.keyboard.press("F1");
  const popup = page.locator(".help-tooltip"); await expect(popup).toBeVisible();
  await popup.getByRole("button", { name: "Подробнее в справке", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Артикул товара", exact: true })).toBeVisible();
  await page.keyboard.press("Escape"); await expect(page.getByLabel("Артикул", { exact: true })).toHaveValue("DRAFT-A");
  await expect(page.getByLabel("Артикул", { exact: true })).toBeFocused();
});
test("disabled action has a keyboard-focusable explanation and never executes", async () => {
  await nav("Товары"); const next = page.locator('[data-help-id="App.012"]').filter({ has: page.locator("button:disabled") });
  await next.focus(); await expect(page.locator(".help-tooltip")).toBeVisible();
  await expect(page.locator(".help-tooltip")).toContainText("Почему недоступно");
  const before = await call("snapshot"); await page.keyboard.press("Enter"); expect(await call("snapshot")).toEqual(before);
  await page.keyboard.press("Escape"); await expect(page.locator(".help-tooltip")).toHaveCount(0);
});

test("pointer transitions inside a focused disabled control retain its pending keyboard explanation", async () => {
  await nav("Товары");
  const next = page.locator('[data-help-id="App.012"]').filter({ has: page.locator("button:disabled") });
  await next.focus();
  await expect(page.locator(".help-tooltip")).toHaveCount(0);
  await next.evaluate(shell => {
    shell.querySelector("button")!.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: shell }));
  });
  await expect(page.locator(".help-tooltip")).toBeVisible();
  await expect(page.locator(".help-tooltip")).toContainText("Почему недоступно");
});
test("a blur from another control does not cancel the pending hovered explanation", async () => {
  await nav("Товары");
  await page.getByRole("button", { name: "Добавить товар", exact: true }).hover();
  await expect(page.locator(".help-tooltip")).toHaveCount(0);
  await page.locator("nav").getByRole("button", { name: "Главная", exact: true }).evaluate(button => {
    button.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
  });
  await expect(page.locator(".help-tooltip")).toBeVisible();
  await expect(page.locator(".help-tooltip")).toContainText("уникальный артикул");
});
test("file preflight reads locally, explains different operation results and opens its article", async () => {
  const file = path.join(profile, "merged.xlsx"), b = new ExcelJS.Workbook(), sheet = b.addWorksheet("Товары");
  sheet.addRow(["SKU", "Название", "Количество"]); sheet.addRow(["A", "Чай", 2]); sheet.mergeCells("B2:C2"); await b.xlsx.writeFile(file);
  const before = fs.readFileSync(file); await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, file);
  await page.getByRole("button", { name: "Проверить файл", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Проверка файла для операции", exact: true });
  await dialog.getByLabel("Операция проверки", { exact: true }).selectOption("attachment");
  await dialog.getByRole("button", { name: "Выбрать и проверить файл", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Проверенные требования выполнены" })).toBeVisible();
  await dialog.getByLabel("Операция проверки", { exact: true }).selectOption("catalog");
  await dialog.getByRole("button", { name: "Проверить выбранные параметры", exact: true }).click();
  await expect(dialog.getByRole("region", { name: "Результат проверки файла" })).toContainText("Объединённые ячейки");
  await dialog.getByRole("button", { name: "Подробнее в справке", exact: true }).last().click();
  await expect(page.getByRole("dialog", { name: "Почему файл подходит для операции", exact: true })).toBeVisible();
  expect(fs.readFileSync(file)).toEqual(before);
});
test("trial persists, expires while editing, rescues typed work and blocks direct IPC/AI/background", async () => {
  const first = await call<{ startedAt: string }>("licenseStatus"); await app.close(); await launch();
  expect((await call<{ startedAt: string }>("licenseStatus")).startedAt).toBe(first.startedAt);
  await app.close(); nearExpiry(9000); await launch();
  await expect(page.getByRole("region", { name: "Доступ StoreFlow" })).toContainText("Срок скоро закончится");
  await nav("Товары"); await page.getByRole("button", { name: "Добавить товар", exact: true }).click();
  await page.getByLabel("Артикул", { exact: true }).fill("UNSAVED-72"); await page.getByLabel("Название", { exact: true }).fill("Незаписанный труд");
  await expect.poll(async () => (await call<{ status: string }>("licenseStatus")).status, { timeout: 14000 }).toBe("expired");
  await expect.poll(() => fs.existsSync(path.join(profile, "access-recovery")) && fs.readdirSync(path.join(profile, "access-recovery")).some(n => n.startsWith("form-"))).toBe(true);
  const drafts = fs.readdirSync(path.join(profile, "access-recovery")).filter(n => n.startsWith("form-"));
  expect(drafts.some(n => fs.readFileSync(path.join(profile, "access-recovery", n), "utf8").includes("UNSAVED-72"))).toBe(true);
  expect(await call("licenseStatus")).toMatchObject({ writable: false });
  const failures = await page.evaluate(async () => { const results = []; for (const [a, input] of [["productSave", { sku: "BLOCK", name: "Blocked" }], ["assistantChat", { message: "Hello", mode: "auto" }], ["backgroundSet", { enabled: true }]] as const) { try { await window.storeflow.call(a, input); results.push("allowed"); } catch (e) { results.push(String(e)); } } return results; });
  expect(failures.every(s => s.includes("Пробный период завершён"))).toBe(true);
  expect(await call("snapshot")).toBeDefined();
  await page.getByRole("dialog", { name: "Добавить товар", exact: true }).getByRole("button", { name: "Отмена", exact: true }).click();
  await page.getByRole("button", { name: "Активировать", exact: true }).click(); await page.getByLabel("Код активации", { exact: true }).fill("1234");
  await page.getByRole("button", { name: "Проверить и активировать", exact: true }).click();
  await expect(page.getByRole("region", { name: "Доступ StoreFlow" })).toContainText(/Код активации неверен|ключ активации не настроен/);
  expect((await call<{ status: string }>("licenseStatus")).status).toBe("expired");
});
for (const expired of [false, true]) test(`signed code activates ${expired ? "after" : "before"} expiry and survives restart`, async () => {
  test.skip(!process.env.STOREFLOW_ACTIVATION_CODE_FILE, "Signed-key acceptance requires the matching isolated verification artifact");
  if (expired) { await app.close(); nearExpiry(-1); await launch(); }
  const code = fs.readFileSync(process.env.STOREFLOW_ACTIVATION_CODE_FILE!, "utf8").trim();
  await page.getByRole("button", { name: "Активировать", exact: true }).click(); await page.getByLabel("Код активации", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Проверить и активировать", exact: true }).click();
  await expect(page.getByRole("region", { name: "Доступ StoreFlow" })).toContainText("StoreFlow активирован");
  await app.close(); await launch(); expect(await call("licenseStatus")).toMatchObject({ status: "activated", writable: true });
});
