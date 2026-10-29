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

// Вход по PIN и роли в реальном окне: включение защиты, экран входа после перезапуска, права ролей
// (проверяет main, а не окно), восстановление доступа по коду, выключение защиты, автоблокировка.
let app: ElectronApplication;
let page: Page;
let dir: string;
async function start() {
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    ),
    STOREFLOW_TEST_DATA: dir,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    env,
  });
  page = await app.firstWindow();
}
/** Закрывает программу и открывает её снова с теми же данными (как после перезапуска). */
async function restart() {
  await app.close();
  await start();
}
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-auth-"));
  await start();
  await expect(
    page.getByRole("heading", { name: "Главная", exact: true }),
  ).toBeVisible();
});
test.afterEach(async () => {
  await app?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

const nav = (name: string) =>
  page.locator("nav").getByRole("button", { name, exact: true }).click();
const call = <T>(action: string, input: unknown) =>
  page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [
    action,
    input,
  ] as const);
/** Результат вызова или текст ошибки: удобно проверять отказ в правах. */
const attempt = (action: string, input: unknown) =>
  page.evaluate(async ([a, i]) => {
    try {
      await window.storeflow.call(a as never, i);
      return "ok";
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [action, input] as const);
const panel = () => page.getByRole("region", { name: "Пользователи и права" });
const loginForm = () => page.getByRole("form", { name: "Вход в программу" });
const uuid = () => crypto.randomUUID();

/** Включает защиту через панель настроек и возвращает код восстановления. */
async function enableProtection(name = "Ирина", pin = "4321") {
  await nav("Настройки");
  await panel().getByLabel("Имя владельца").fill(name);
  await panel().getByLabel("PIN", { exact: true }).fill(pin);
  await panel().getByLabel("Повторите PIN").fill(pin);
  await panel().getByRole("button", { name: "Включить защиту" }).click();
  const dialog = page.getByRole("dialog", { name: "Код восстановления" });
  await expect(dialog).toBeVisible();
  const code = (await dialog.locator("code").textContent()) ?? "";
  expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
  await dialog.getByRole("button", { name: "Я сохранил код" }).click();
  return code;
}
async function signIn(name: string, pin: string) {
  await loginForm().getByLabel("Имя пользователя").fill(name);
  await loginForm().getByLabel("PIN", { exact: true }).fill(pin);
  await loginForm().getByRole("button", { name: "Войти" }).click();
}
async function addUser(name: string, role: string, pin: string) {
  await panel().getByLabel("Имя пользователя").fill(name);
  await panel().getByLabel("Роль", { exact: true }).selectOption(role);
  await panel().getByLabel("PIN", { exact: true }).fill(pin);
  await panel().getByLabel("Повторите PIN").fill(pin);
  await panel().getByRole("button", { name: "Добавить пользователя" }).click();
  await expect(panel().getByRole("row", { name: new RegExp(name) })).toBeVisible();
}

test("protection: switching on needs a matching PIN, shows the recovery code and keeps you signed in", async () => {
  await nav("Настройки");
  // пока защиты нет, объяснено, что она даёт
  await expect(panel()).toContainText("Защита выключена");
  await panel().getByLabel("Имя владельца").fill("Ирина");
  await panel().getByLabel("PIN", { exact: true }).fill("12");
  await panel().getByLabel("Повторите PIN").fill("12");
  await panel().getByRole("button", { name: "Включить защиту" }).click();
  await expect(panel().getByRole("alert")).toContainText("от 4 до 12 цифр");
  await panel().getByLabel("PIN", { exact: true }).fill("4321");
  await panel().getByLabel("Повторите PIN").fill("4322");
  await panel().getByRole("button", { name: "Включить защиту" }).click();
  await expect(panel().getByRole("alert")).toContainText("не совпадают");
  await enableProtection();
  // после включения владелец остаётся в программе, а в шапке видно, кто вошёл
  await expect(page.locator(".user-chip")).toHaveText("Ирина · Владелец");
  await expect(page.getByRole("button", { name: "Заблокировать" })).toBeVisible();
  await expect(panel().getByRole("row", { name: /Ирина/ })).toContainText("Владелец");
  // событие записано в историю операций
  const snapshot = await call<{ audit: { action: string }[] }>("snapshot", {});
  expect(snapshot.audit.map((a) => a.action)).toEqual(
    expect.arrayContaining(["auth.userCreate", "auth.protectionOn"]),
  );
});

test("sign in: after a restart nothing is shown until the right PIN is entered", async () => {
  await enableProtection();
  await restart();
  await expect(loginForm()).toBeVisible();
  // вместо программы только форма входа; данные без входа не отдаются
  await expect(page.locator("nav")).toHaveCount(0);
  expect(await attempt("snapshot", {})).toContain("Требуется вход");
  expect(await attempt("productSave", {})).toContain("Требуется вход");
  await signIn("Ирина", "0000");
  await expect(loginForm().getByRole("alert")).toHaveText("Неверное имя или PIN");
  await signIn("Никто", "4321");
  await expect(loginForm().getByRole("alert")).toHaveText("Неверное имя или PIN");
  await signIn("ирина", "4321");
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
  await expect(page.locator(".user-chip")).toHaveText("Ирина · Владелец");
  // вход и неудачные попытки записаны
  const snapshot = await call<{ audit: { action: string }[] }>("snapshot", {});
  const actions = snapshot.audit.map((a) => a.action);
  expect(actions).toContain("auth.login");
  expect(actions.filter((a) => a === "auth.loginFailed").length).toBeGreaterThanOrEqual(2);
});

test("sign in: repeated mistakes make the program wait", async () => {
  await enableProtection();
  await restart();
  for (let i = 0; i < 5; i++) await signIn("Ирина", "0000");
  await expect(loginForm().getByRole("alert")).toContainText("подождите");
  // и правильный PIN в это время не принимается
  await signIn("Ирина", "4321");
  await expect(loginForm().getByRole("alert")).toContainText("подождите");
  await expect(loginForm()).toBeVisible();
});

test("roles: a seller sees only what the role allows and the program itself refuses the rest", async () => {
  await enableProtection();
  await addUser("Олег", "seller", "1111");
  await addUser("Ян", "viewer", "2222");
  await page.getByRole("button", { name: "Заблокировать" }).click();
  await expect(loginForm()).toBeVisible();
  await signIn("Олег", "1111");
  await expect(page.locator(".user-chip")).toHaveText("Олег · Продавец");
  const menu = page.locator("nav button");
  // порядок — как в группах меню; «Справка» открыта любой роли: это только чтение
  await expect(menu).toHaveText([
    "Главная",
    "Товары",
    "Склады и остатки",
    "Продажи",
    "Магазины",
    "Поставщики",
    "Документы",
    "История операций",
    "Справка",
  ]);
  // даже если вызвать запрещённое из консоли окна, main откажет
  const store = uuid();
  const refused = (r: string) => expect(r).toContain("Недостаточно прав");
  refused(
    await attempt("productSave", {
      sku: "X-1",
      name: "Тест",
      cost: 100,
      price: 200,
    }),
  );
  refused(
    await attempt("post", {
      id: uuid(),
      kind: "receipt",
      store,
      lines: [{ product: uuid(), qty: 1000 }],
    }),
  );
  refused(await attempt("settings", { language: "ru", theme: "light", currency: "UAH", autoBackup: "off" }));
  refused(await attempt("userCreate", { name: "Хакер", role: "owner", pin: "9999" }));
  refused(await attempt("integrationSave", { id: "telegram", enabled: false, config: { chatId: "" } }));
  refused(await attempt("backup", {}));
  refused(await attempt("workflowList", {}));
  refused(await attempt("kpiCompare", {}));
  // разрешённое работает; продажа проходит проверку прав (дальше — обычная проверка данных)
  expect(await attempt("snapshot", {})).toBe("ok");
  const sale = await attempt("post", {
    id: uuid(),
    kind: "sale",
    store,
    lines: [{ product: uuid(), qty: 1000 }],
  });
  expect(sale).not.toContain("Недостаточно прав");
  // служебное действие окну недоступно никому
  expect(await attempt("authAudit", { event: "login", name: "Ложь" })).toContain("Недопустимая операция");
  // параметры записи CSV отдаются только main (загрузка из облака, D-9): окну — никому, ни по какой роли
  expect(await attempt("textWriteOptions", { extension: ".csv" })).toContain("Недопустимая операция");
  // тема — личная настройка, доступна и продавцу
  expect(await attempt("preferences", { theme: "dark" })).toBe("ok");
});

test("roles: a viewer can read and print but not change anything", async () => {
  await enableProtection();
  await addUser("Ян", "viewer", "2222");
  await page.getByRole("button", { name: "Заблокировать" }).click();
  await signIn("Ян", "2222");
  await expect(page.locator("nav button")).toHaveText([
    "Главная",
    "Товары",
    "Склады и остатки",
    "Продажи",
    "Магазины",
    "Поставщики",
    "Аналитика",
    "Отчёты",
    "Документы",
    "AI-помощник",
    "История операций",
    "Справка",
  ]);
  expect(await attempt("kpiCompare", {})).toBe("ok");
  expect(await attempt("assistantPlan", { query: "Остатки меньше пяти" })).toBe("ok");
  for (const [action, input] of [
    ["reservationCreate", { store: uuid(), product: uuid(), qty: 1000, customer: "", note: "" }],
    ["docCreate", { source: { kind: "posted", id: uuid() }, lang: "ru" }],
    ["storeSave", { name: "Новая", address: "", contact: "", active: true }],
    ["assistantApply", { intent: { name: "reorder", coverDays: 14 }, confirm: true }],
  ] as const)
    expect(await attempt(action, input), action).toContain("Недостаточно прав");
});

test("roles: the owner manages users; the last owner cannot be removed", async () => {
  await enableProtection();
  await addUser("Олег", "manager", "1111");
  // смена роли и отключение работают
  await panel().getByLabel("Роль: Олег").selectOption("seller");
  await expect(panel().getByRole("row", { name: /Олег/ })).toContainText("работает");
  await panel().getByRole("button", { name: "Отключить: Олег" }).click();
  await expect(panel().getByRole("row", { name: /Олег/ })).toContainText("отключён");
  await page.getByRole("button", { name: "Заблокировать" }).click();
  await signIn("Олег", "1111");
  await expect(loginForm().getByRole("alert")).toHaveText("Неверное имя или PIN");
  await signIn("Ирина", "4321");
  await nav("Настройки");
  // единственного владельца нельзя ни лишить роли, ни отключить, ни удалить
  await panel().getByLabel("Роль: Ирина").selectOption("manager");
  await expect(panel().getByRole("alert")).toContainText("единственного владельца");
  await panel().getByRole("button", { name: "Отключить: Ирина" }).click();
  await expect(panel().getByRole("alert")).toContainText("единственного владельца");
  // смена PIN
  await panel().getByRole("button", { name: "Сменить PIN: Олег" }).click();
  const dialog = page.getByRole("dialog", { name: "Сменить PIN: Олег" });
  await dialog.getByLabel("Новый PIN").fill("7777");
  await dialog.getByLabel("Повторите PIN").fill("7777");
  await dialog.getByRole("button", { name: "Сохранить" }).click();
  await expect(dialog).toHaveCount(0);
  await panel().getByRole("button", { name: "Включить: Олег" }).click();
  await page.getByRole("button", { name: "Заблокировать" }).click();
  await signIn("Олег", "7777");
  await expect(page.locator(".user-chip")).toHaveText("Олег · Продавец");
});

test("recovery: the code resets the owner's PIN once and a new code is issued", async () => {
  const code = await enableProtection();
  await restart();
  await loginForm().getByRole("button", { name: "Забыли PIN?" }).click();
  await loginForm().getByLabel("Код восстановления").fill("AAAA-BBBB-CCCC-DDDD");
  await loginForm().getByLabel("Новый PIN").fill("8888");
  await loginForm().getByRole("button", { name: "Сбросить PIN и войти" }).click();
  await expect(loginForm().getByRole("alert")).toContainText("Код восстановления не подходит");
  await loginForm().getByLabel("Код восстановления").fill(code.toLowerCase().replaceAll("-", " "));
  await loginForm().getByRole("button", { name: "Сбросить PIN и войти" }).click();
  // новый код показан до входа
  const fresh = (await loginForm().locator("code").textContent()) ?? "";
  expect(fresh).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
  expect(fresh).not.toBe(code);
  await loginForm().getByRole("button", { name: "Я сохранил код" }).click();
  await expect(page.locator(".user-chip")).toHaveText("Ирина · Владелец");
  await restart();
  await signIn("Ирина", "4321");
  await expect(loginForm().getByRole("alert")).toHaveText("Неверное имя или PIN");
  await signIn("Ирина", "8888");
  await expect(page.locator(".user-chip")).toHaveText("Ирина · Владелец");
});

test("protection can be switched off with the owner's PIN", async () => {
  await enableProtection();
  await nav("Настройки");
  await panel().getByRole("button", { name: "Выключить защиту" }).click();
  const dialog = page.getByRole("dialog", { name: "Выключить защиту" });
  await dialog.getByLabel("PIN").fill("0000");
  await dialog.getByRole("button", { name: "Выключить защиту" }).click();
  await expect(dialog.getByRole("alert")).toContainText("PIN не подходит");
  await dialog.getByLabel("PIN").fill("4321");
  await dialog.getByRole("button", { name: "Выключить защиту" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".user-chip")).toHaveCount(0);
  await expect(panel()).toContainText("Защита выключена");
  await restart();
  // входа больше нет: программа открывается сразу
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
});

test("the program locks itself after fifteen minutes without activity", async () => {
  await enableProtection();
  await restart();
  await page.clock.install();
  await signIn("Ирина", "4321");
  await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
  await page.clock.fastForward("14:00");
  await expect(page.locator(".user-chip")).toHaveText("Ирина · Владелец");
  await page.clock.fastForward("02:00");
  await expect(loginForm()).toBeVisible();
  await expect(page.locator("nav")).toHaveCount(0);
});

test("the sign-in screen speaks the language of the program", async () => {
  await call("settings", { language: "en", theme: "dark", currency: "UAH", autoBackup: "off" });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
  await nav("Settings");
  const settings = page.getByRole("region", { name: "Users and permissions" });
  await settings.getByLabel("Owner name").fill("Irina");
  await settings.getByLabel("PIN", { exact: true }).fill("4321");
  await settings.getByLabel("Repeat the PIN").fill("4321");
  await settings.getByRole("button", { name: "Switch protection on" }).click();
  await page.getByRole("dialog", { name: "Recovery code" }).getByRole("button", { name: "I have saved the code" }).click();
  await restart();
  const form = page.getByRole("form", { name: "Sign in" });
  await expect(form).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await form.getByLabel("User name").fill("Irina");
  await form.getByLabel("PIN", { exact: true }).fill("0000");
  await form.getByRole("button", { name: "Sign in" }).click();
  await expect(form.getByRole("alert")).toHaveText("Wrong name or PIN");
});
