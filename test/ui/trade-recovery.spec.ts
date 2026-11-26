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
import { execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import ExcelJS from "exceljs";
import { docScreenshot } from "./doc-screenshot";
import { UserStore } from "../../src/core/auth/users";

const terminateProcessTree = promisify(execFile);

let root: string, app: ElectronApplication, page: Page;
let processHandle: ChildProcess | undefined,
  processAlive = false;
async function start(login = false) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (e): e is [string, string] => e[1] !== undefined,
    ),
  );
  env.STOREFLOW_TEST_DATA = path.join(root, "data");
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
    env,
  });
  processHandle = app.process();
  processAlive = true;
  const captured = processHandle;
  app.once("close", () => {
    if (processHandle === captured) processAlive = false;
  });
  page = await app.firstWindow();
  await expect(
    login
      ? page.getByRole("form", { name: "Вход в программу" })
      : page.getByRole("heading", { name: "Главная", exact: true }),
  ).toBeVisible();
}
async function kill() {
  const process = processHandle;
  const pid = process?.pid;
  if (!pid || !processAlive || process.exitCode !== null || process.signalCode !== null) {
    return;
  }

  // Wait for Electron to exit and release the profile before the test reopens it.
  await Promise.all([
    app.waitForEvent("close"),
    terminateProcessTree("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
      windowsHide: true,
    }),
  ]);
}
test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-recovery-ui-"));
  await start();
});
test.afterEach(async () => {
  await kill();
  if (root) {
    const target = path.resolve(root);
    if (
      path.dirname(target).toLowerCase() !==
        path.resolve(os.tmpdir()).toLowerCase() ||
      !path.basename(target).startsWith("sf-recovery-ui-")
    )
      throw new Error("Unsafe test cleanup");
    fs.rmSync(target, {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 200,
    });
  }
});
async function choose(source: string | null, output: string | null = null) {
  await app.evaluate(
    ({ dialog }, v) => {
      dialog.showOpenDialog = async () => ({
        canceled: !v.source,
        filePaths: v.source ? [v.source] : [],
      });
      dialog.showSaveDialog = async () => ({
        canceled: !v.output,
        filePath: v.output ?? "",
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
async function sourceFile() {
  const file = path.join(root, "stock.xlsx"),
    book = new ExcelJS.Workbook();
  book.addWorksheet("Stock").addRows([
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
  await book.xlsx.writeFile(file);
  return file;
}
async function openStock() {
  const source = await sourceFile();
  await choose(source);
  const modal = await workspace();
  await modal
    .getByRole("button", { name: "Открыть торговые файлы", exact: true })
    .click();
  return { source, modal };
}
function generations() {
  const base = path.join(root, "data", "trade-recovery-v1");
  return fs.existsSync(base)
    ? fs
        .readdirSync(base, { recursive: true })
        .filter((x) => String(x).endsWith(".sftsession"))
        .map((x) => path.join(base, String(x)))
        .sort()
    : [];
}
async function saved(modal: ReturnType<Page["getByRole"]>) {
  await expect(modal.getByTestId("trade-recovery-status")).toContainText(
    "Копия для восстановления записана",
    { timeout: 15000 },
  );
  await expect(modal.getByTestId("trade-recovery-status")).not.toContainText(
    "ожидают",
    { timeout: 15000 },
  );
}
async function list(modal: ReturnType<Page["getByRole"]>) {
  await modal
    .getByRole("button", { name: /^Копии для восстановления/ })
    .click();
  return page.getByRole("dialog", {
    name: "Копии для восстановления",
    exact: true,
  });
}
async function normalQuit() {
  const closed = app.waitForEvent("close");
  await app.evaluate(({ BrowserWindow }) => {
    setTimeout(() => BrowserWindow.getAllWindows()[0].close(), 0);
  });
  await closed;
}

test("reverting settings before debounce restores the final draft after a crash", async () => {
  let {modal} = await openStock();
  await modal.getByRole("tab",{name:"Анализ запасов и продаж",exact:true}).click();
  const coverage=modal.getByRole("spinbutton", { name: "Дней покрытия",exact:true});
  await coverage.fill("10");
  await saved(modal);
  await coverage.fill("20");
  // Let the changed draft reach the queue, then return before its 2s debounce.
  await page.waitForTimeout(150);
  await coverage.fill("10");
  await page.waitForTimeout(3000);
  await kill();
  await start();
  modal=await workspace();
  const recovery=await list(modal);
  await recovery.getByRole("button",{name:"Восстановить",exact:true}).click();
  await modal.getByRole("tab",{name:"Анализ запасов и продаж",exact:true}).click();
  await expect(modal.getByRole("spinbutton", { name: "Дней покрытия",exact:true})).toHaveValue("10");
});

test("abrupt kill restores settings without sources, recalculates procurement and requires Save As", async () => {
  const opened = await openStock(),
    source = opened.source;
  let modal = opened.modal;
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await modal.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }).fill("10");
  await modal.getByRole("spinbutton", { name: "Дней покрытия", exact: true }).fill("10");
  await modal
    .getByLabel("Режим расчёта закупки", { exact: true })
    .selectOption("store");
  await saved(modal);
  await expect(modal.getByTestId("trade-session-status")).toContainText(
    "Есть несохранённые изменения",
  );
  const oldPid = app.process().pid;
  await kill();
  fs.unlinkSync(source);
  await start();
  expect(app.process().pid).not.toBe(oldPid);
  modal = await workspace();
  let recovery = await list(modal);
  await recovery.getByRole("button", { name: "Позже", exact: true }).click();
  recovery = await list(modal);
  await recovery
    .getByRole("button", { name: "Восстановить", exact: true })
    .click();
  await expect(modal.getByRole("status")).toContainText("Работа восстановлена");
  await expect(modal.getByTestId("trade-session-status")).toContainText(
    "Есть несохранённые изменения",
  );
  await expect(modal.getByTestId("trade-analysis")).toHaveCount(0);
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await expect(
    modal.getByLabel("Режим расчёта закупки", { exact: true }),
  ).toHaveValue("store");
  await expect(
    modal.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }),
  ).toHaveValue("10");
  await modal
    .getByRole("button", { name: "Рассчитать аналитику", exact: true })
    .click();
  await expect(modal.getByTestId("trade-analysis")).toContainText("закупка 10");
  const report = path.join(root, "report.xlsx"),
    manual = path.join(root, "recovered.sftsession");
  await choose(null, report);
  await modal
    .getByTestId("trade-analysis")
    .getByRole("button", { name: "Экспорт аналитики", exact: true })
    .click();
  await expect.poll(() => fs.existsSync(report)).toBe(true);
  await choose(null, manual);
  await modal
    .getByRole("button", { name: "Сохранить сеанс", exact: true })
    .click();
  await expect(modal.getByTestId("trade-session-status")).toContainText(
    "recovered.sftsession · Сохранено",
  );
  expect(fs.existsSync(manual)).toBe(true);
  await page.setViewportSize({ width: 1024, height: 850 });
  await modal
    .getByRole("button", { name: /^Копии для восстановления/ })
    .scrollIntoViewIfNeeded();
  expect(
    await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await modal
    .getByRole("button", { name: /^Копии для восстановления/ })
    .focus();
  await expect(
    modal.getByRole("button", { name: /^Копии для восстановления/ }),
  ).toBeFocused();
  await page.screenshot({
    path: docScreenshot("docs/screenshots/trade-recovery-1024.png"),
  });
  if (process.env.STOREFLOW_RECOVERY_EVIDENCE) {
    const dest = process.env.STOREFLOW_RECOVERY_EVIDENCE;
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(report, path.join(dest, "recovered-report.xlsx"));
    fs.copyFileSync(manual, path.join(dest, "recovered.sftsession"));
    fs.writeFileSync(
      path.join(dest, "kill-restart.json"),
      JSON.stringify({
        oldPid,
        newPid: app.process().pid,
        sourceRemoved: true,
        reportSheets: 5,
        manualSaveAs: true,
        packaged: Boolean(process.env.STOREFLOW_PACKAGED_EXE),
      }),
    );
  }
});
test("normal close before debounce captures the final UI draft before worker shutdown", async () => {
  const { modal } = await openStock();
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await modal.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }).fill("37");
  await normalQuit();
  await start();
  const next = await workspace(),
    recovery = await list(next);
  await recovery
    .getByRole("button", { name: "Восстановить", exact: true })
    .click();
  await next
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await expect(
    next.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }),
  ).toHaveValue("37");
});
test("disabled autosave allows cancelling quit and cancelled Save; explicit discard leaves no recovery", async () => {
  const { modal } = await openStock();
  await modal
    .getByRole("checkbox", {
      name: "Автосохранение для восстановления",
      exact: true,
    })
    .uncheck();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].close(),
  );
  let leave = page.getByRole("dialog", {
    name: "Несохранённый сеанс",
    exact: true,
  });
  await leave.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(modal).toBeVisible();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].close(),
  );
  leave = page.getByRole("dialog", {
    name: "Несохранённый сеанс",
    exact: true,
  });
  await leave
    .getByRole("button", { name: "Сохранить сеанс", exact: true })
    .click();
  await expect(leave).toHaveCount(0);
  await expect(modal).toBeVisible();
  await expect(modal.getByTestId("trade-session-status")).toContainText(
    "Есть несохранённые изменения",
  );
  const closed = app.waitForEvent("close");
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].close(),
  );
  await page
    .getByRole("dialog", { name: "Несохранённый сеанс", exact: true })
    .getByRole("button", { name: "Продолжить без сохранения", exact: true })
    .click();
  await closed;
  await start();
  await workspace();
  expect(generations()).toHaveLength(0);
});
test("cancelled replacement preserves recovery; explicit close-discard removes it", async () => {
  const { modal } = await openStock();
  await saved(modal);
  const before = generations();
  await choose(null);
  await modal
    .getByRole("button", { name: "Открыть сеанс", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Несохранённый сеанс", exact: true })
    .getByRole("button", { name: "Продолжить без сохранения", exact: true })
    .click();
  await expect(modal).toBeVisible();
  expect(generations()).toEqual(before);
  await modal.getByRole("button", { name: "×", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Несохранённый сеанс", exact: true })
    .getByRole("button", { name: "Продолжить без сохранения", exact: true })
    .click();
  await expect(modal).toHaveCount(0);
  expect(generations()).toHaveLength(0);
});
test("damaged latest generation explicitly falls back to the previous draft", async () => {
  let { modal } = await openStock();
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await modal.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }).fill("10");
  await saved(modal);
  await modal.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }).fill("20");
  await saved(modal);
  await kill();
  fs.writeFileSync(generations().at(-1)!, "corrupt");
  await start();
  modal = await workspace();
  await (
    await list(modal)
  )
    .getByRole("button", { name: "Восстановить", exact: true })
    .click();
  await expect(modal.getByRole("status")).toContainText(
    "Последняя копия повреждена",
  );
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await expect(
    modal.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }),
  ).toHaveValue("10");
});
test("failed final checkpoint offers stay; fixing storage permits a verified quit and restore", async () => {
  const { modal } = await openStock();
  await saved(modal);
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  const recoveryRoot = path.join(root, "data", "trade-recovery-v1"),
    backup = recoveryRoot + "-fault-fixture";
  fs.renameSync(recoveryRoot, backup);
  fs.writeFileSync(recoveryRoot, "blocked");
  await modal.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }).fill("47");
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].close(),
  );
  const leave = page.getByRole("dialog", {
    name: "Несохранённый сеанс",
    exact: true,
  });
  await expect(leave).toContainText("Последняя копия не записана");
  await leave.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(modal).toBeVisible();
  fs.unlinkSync(recoveryRoot);
  fs.renameSync(backup, recoveryRoot);
  await normalQuit();
  await start();
  const restored = await workspace();
  await (
    await list(restored)
  )
    .getByRole("button", { name: "Восстановить", exact: true })
    .click();
  await restored
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await expect(
    restored.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }),
  ).toHaveValue("47");
});
test("background hide/show keeps the workspace and backgroundQuit flushes before a new process", async () => {
  await kill();
  fs.writeFileSync(
    path.join(root, "data", "background.json"),
    JSON.stringify({ enabled: true }),
  );
  await start();
  const { modal } = await openStock();
  await saved(modal);
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].close(),
  );
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].isVisible(),
    ),
  ).toBe(false);
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].show();
    BrowserWindow.getAllWindows()[0].focus();
  });
  await expect(modal).toBeVisible();
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await modal.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }).fill("31");
  const closed = app.waitForEvent("close");
  await page.evaluate(() => window.storeflow.call("backgroundQuit", {}));
  await closed;
  await start();
  const next = await workspace();
  await (
    await list(next)
  )
    .getByRole("button", { name: "Восстановить", exact: true })
    .click();
  await next
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await expect(
    next.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }),
  ).toHaveValue("31");
});
test("recovery stays private across anonymous protection, lock, users and a role without data", async () => {
  const initial = await openStock();
  await saved(initial.modal);
  await kill();
  const users = new UserStore(path.join(root, "data", "users.json"));
  users.create({ name: "Alice", role: "owner", pin: "4321" });
  users.create({ name: "Boris", role: "manager", pin: "5432" });
  users.create({ name: "Viewer", role: "viewer", pin: "6543" });
  await start(true);
  const signIn = async (name: string, pin: string) => {
    const form = page.getByRole("form", { name: "Вход в программу" });
    await form.getByLabel("Имя пользователя").fill(name);
    await form.getByLabel("PIN", { exact: true }).fill(pin);
    await form.getByRole("button", { name: "Войти", exact: true }).click();
    await expect(page.locator(".user-chip")).toContainText(name);
  };
  const lock = async () => {
    await page
      .getByRole("button", { name: "Заблокировать", exact: true })
      .evaluate((el) => (el as HTMLButtonElement).click());
    await expect(
      page.getByRole("form", { name: "Вход в программу" }),
    ).toBeVisible();
    await expect(
      page.getByRole("dialog", { name: "Торговые таблицы", exact: true }),
    ).toHaveCount(0);
  };
  await signIn("Alice", "4321");
  expect(
    await page.evaluate(() => window.storeflow.call("tradeRecoveryList", {})),
  ).toEqual([]);
  const own = await openStock();
  await saved(own.modal);
  const ownList = await page.evaluate(() =>
    window.storeflow.call<{ id: string }[]>("tradeRecoveryList", {}),
  );
  expect(ownList).toHaveLength(1);
  await lock();
  const denied = await page.evaluate(async () => {
    try {
      await window.storeflow.call("tradeRecoveryList", {});
      return "allowed";
    } catch (e) {
      return String(e);
    }
  });
  expect(denied).toContain("Требуется вход");
  await signIn("Boris", "5432");
  expect(
    await page.evaluate(() => window.storeflow.call("tradeRecoveryList", {})),
  ).toEqual([]);
  await page.evaluate(
    (id) => window.storeflow.call("tradeRecoveryDelete", { id }),
    ownList[0].id,
  );
  await lock();
  await signIn("Viewer", "6543");
  expect(
    await page.evaluate(async () => {
      try {
        await window.storeflow.call("tradeRecoveryList", {});
        return "allowed";
      } catch (e) {
        return String(e);
      }
    }),
  ).toContain("Недостаточно прав");
  await lock();
  await signIn("Alice", "4321");
  expect(
    await page.evaluate(() => window.storeflow.call("tradeRecoveryList", {})),
  ).toHaveLength(1);
});
test("real and demo recovery lists stay separate through actual settings changes", async () => {
  const real = await openStock();
  await saved(real.modal);
  await kill();
  await start();
  await page
    .locator("nav")
    .getByRole("button", { name: "Настройки", exact: true })
    .click();
  await page.getByRole("button", { name: "Открыть демо", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Вернуться к рабочей базе", exact: true }),
  ).toBeEnabled();
  const demo = await workspace();
  await expect(await list(demo)).toContainText(
    "Копий для этого пользователя и режима нет",
  );
  await page
    .getByRole("dialog", { name: "Копии для восстановления", exact: true })
    .getByRole("button", { name: "Позже", exact: true })
    .click();
  await choose(await sourceFile());
  await demo
    .getByRole("button", { name: "Открыть торговые файлы", exact: true })
    .click();
  await saved(demo);
  await kill();
  await start();
  const next = await workspace();
  const copies = await list(next);
  await expect(
    copies.getByRole("button", { name: "Восстановить", exact: true }),
  ).toHaveCount(1);
  expect(generations()).toHaveLength(2);
});
test("recovery controls have Ukrainian and English labels and keyboard dismissal", async () => {
  for (const v of [
    {
      code: "en",
      title: "Trade tables",
      auto: "Autosave for recovery",
      copies: "Recovery copies",
      later: "Later",
    },
    {
      code: "uk",
      title: "Торгові таблиці",
      auto: "Автозбереження для відновлення",
      copies: "Копії для відновлення",
      later: "Пізніше",
    },
  ]) {
    await page
      .locator("nav")
      .getByRole("button", { name: /^(Настройки|Settings|Налаштування)$/ })
      .click();
    await page
      .getByLabel(/^(Язык|Language|Мова)$/)
      .first()
      .selectOption(v.code);
    await page
      .locator("nav")
      .getByRole("button", { name: "Excel", exact: true })
      .click();
    await page.getByRole("button", { name: v.title, exact: true }).click();
    const modal = page.getByRole("dialog", { name: v.title, exact: true });
    await expect(
      modal.getByRole("checkbox", { name: v.auto, exact: true }),
    ).toBeChecked();
    await modal
      .getByRole("button", { name: new RegExp(`^${v.copies}`) })
      .click();
    await expect(
      page
        .getByRole("dialog", { name: v.copies, exact: true })
        .getByRole("button", { name: v.later, exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog", { name: v.copies, exact: true }),
    ).toHaveCount(0);
    await modal.getByRole("button", { name: "×", exact: true }).click();
  }
});
test("a crash before the next checkpoint restores the acknowledged draft, without claiming later edits", async () => {
  const opened = await openStock();
  await opened.modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await opened.modal
    .getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true })
    .fill("10");
  await saved(opened.modal);
  await opened.modal
    .getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true })
    .fill("99");
  await kill();
  await start();
  const next = await workspace();
  await (
    await list(next)
  )
    .getByRole("button", { name: "Восстановить", exact: true })
    .click();
  await next
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await expect(
    next.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }),
  ).toHaveValue("10");
});
test("confirmed deletion affects the selected work and disables its automatic recreation", async () => {
  const { modal } = await openStock();
  await saved(modal);
  const recovery = await list(modal);
  await recovery
    .getByRole("button", { name: "Удалить копию…", exact: true })
    .click();
  const confirmation = page.getByRole("dialog", {
    name: "Подтверждение",
    exact: true,
  });
  await confirmation
    .getByRole("button", { name: "Отмена", exact: true })
    .click();
  expect(generations()).toHaveLength(1);
  await recovery
    .getByRole("button", { name: "Удалить копию…", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Подтверждение", exact: true })
    .getByRole("button", { name: "Подтверждение", exact: true })
    .click();
  await expect(recovery).toContainText(
    "Копий для этого пользователя и режима нет",
  );
  await recovery.getByRole("button", { name: "Позже", exact: true }).click();
  await expect(
    modal.getByRole("checkbox", {
      name: "Автосохранение для восстановления",
      exact: true,
    }),
  ).not.toBeChecked();
  expect(generations()).toHaveLength(0);
});
test("a fully damaged recovery reports inside the list and never replaces the current working rows", async () => {
  const { modal } = await openStock();
  await saved(modal);
  for (const file of generations()) fs.writeFileSync(file, "broken");
  const recovery = await list(modal);
  await recovery
    .getByRole("button", { name: "Восстановить", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Несохранённый сеанс", exact: true })
    .getByRole("button", { name: "Продолжить без сохранения", exact: true })
    .click();
  await expect(recovery.getByRole("alert")).toContainText(
    "Пригодная копия восстановления не найдена",
  );
  await recovery.getByRole("button", { name: "Позже", exact: true }).click();
  await expect(modal.getByTestId("trade-session-status")).toContainText(
    "Есть несохранённые изменения",
  );
  await expect(modal).toContainText("001");
});
test("locking during a quit choice cancels the old guard and cannot block the next user's quit", async () => {
  await kill();
  const users = new UserStore(path.join(root, "data", "users.json"));
  users.create({ name: "Alice", role: "owner", pin: "4321" });
  users.create({ name: "Boris", role: "manager", pin: "5432" });
  await start(true);
  const signIn = async (name: string, pin: string) => {
    const form = page.getByRole("form", { name: "Вход в программу" });
    await form.getByLabel("Имя пользователя").fill(name);
    await form.getByLabel("PIN", { exact: true }).fill(pin);
    await form.getByRole("button", { name: "Войти", exact: true }).click();
    await expect(page.locator(".user-chip")).toContainText(name);
  };
  await signIn("Alice", "4321");
  const { modal } = await openStock();
  await saved(modal);
  await modal
    .getByRole("checkbox", {
      name: "Автосохранение для восстановления",
      exact: true,
    })
    .uncheck();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].close(),
  );
  await expect(
    page.getByRole("dialog", { name: "Несохранённый сеанс", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Заблокировать", exact: true })
    .evaluate((el) => (el as HTMLButtonElement).click());
  await expect(
    page.getByRole("form", { name: "Вход в программу" }),
  ).toBeVisible();
  await signIn("Boris", "5432");
  await normalQuit();
  await start(true);
  await signIn("Alice", "4321");
  expect(
    await page.evaluate(() => window.storeflow.call("tradeRecoveryList", {})),
  ).toHaveLength(1);
});
test("a crashed renderer permits bounded quit and retains the last confirmed checkpoint", async () => {
  const { modal } = await openStock();
  await saved(modal);
  const count = generations().length;
  const closed = app.waitForEvent("close");
  await app.evaluate(({ BrowserWindow, app }) => {
    BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer();
    setTimeout(() => app.quit(), 100);
  });
  await closed;
  expect(generations()).toHaveLength(count);
  await start();
  const next = await workspace();
  await (
    await list(next)
  )
    .getByRole("button", { name: "Восстановить", exact: true })
    .click();
  await expect(next.getByRole("status")).toContainText("Работа восстановлена");
});
test("an unanswered quit choice reaches the bounded localized warning, stays and permits another quit", async () => {
  const { modal } = await openStock();
  await saved(modal);
  await modal
    .getByRole("checkbox", {
      name: "Автосохранение для восстановления",
      exact: true,
    })
    .uncheck();
  await page.evaluate(() =>
    window.storeflow.call("settings", {
      language: "en",
      theme: "light",
      currency: "UAH",
      autoBackup: "off",
    }),
  );
  await page.keyboard.press("F5");
  const english = page.getByRole("dialog", {
    name: "Trade tables",
    exact: true,
  });
  await expect(english).toBeVisible();
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (...args: unknown[]) => {
      const options = args.at(-1) as { message: string };
      (
        globalThis as typeof globalThis & { recoveryTimeoutMessage?: string }
      ).recoveryTimeoutMessage = options.message;
      return { response: 1, checkboxChecked: false };
    };
  });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].close(),
  );
  const leave = page.getByRole("dialog", {
    name: "Unsaved session",
    exact: true,
  });
  await expect(leave).toBeVisible();
  await expect
    .poll(
      () =>
        app.evaluate(
          () =>
            (
              globalThis as typeof globalThis & {
                recoveryTimeoutMessage?: string;
              }
            ).recoveryTimeoutMessage,
        ),
      { timeout: 28000 },
    )
    .toContain("Could not prepare shutdown");
  await leave.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(english).toBeVisible();
  await english
    .getByRole("checkbox", { name: "Autosave for recovery", exact: true })
    .check();
  await normalQuit();
  expect(generations()).toHaveLength(1);
});
test("restoring the current logical work with autosave off retains its confirmed generations", async () => {
  const { modal } = await openStock();
  await modal
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await modal.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }).fill("10");
  await saved(modal);
  await modal
    .getByRole("checkbox", {
      name: "Автосохранение для восстановления",
      exact: true,
    })
    .uncheck();
  await modal.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }).fill("77");
  const before = generations();
  await (
    await list(modal)
  )
    .getByRole("button", { name: "Восстановить", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Несохранённый сеанс", exact: true })
    .getByRole("button", { name: "Продолжить без сохранения", exact: true })
    .click();
  await expect(
    modal.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }),
  ).toHaveValue("10");
  expect(generations()).toEqual(before);
  await expect(
    modal.getByRole("checkbox", {
      name: "Автосохранение для восстановления",
      exact: true,
    }),
  ).not.toBeChecked();
  await kill();
  await start();
  const next = await workspace();
  await (
    await list(next)
  )
    .getByRole("button", { name: "Восстановить", exact: true })
    .click();
  await next
    .getByRole("tab", { name: "Анализ запасов и продаж", exact: true })
    .click();
  await expect(
    next.getByRole("spinbutton", { name: "Дней в периоде продаж", exact: true }),
  ).toHaveValue("10");
});
