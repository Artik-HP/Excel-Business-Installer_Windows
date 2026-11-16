# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: auth.spec.ts >> roles: the owner manages users; the last owner cannot be removed
- Location: test\ui\auth.spec.ts:248:1

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByRole('region', { name: 'Пользователи и права' }).getByRole('row', { name: /Олег/ })
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByRole('region', { name: 'Пользователи и права' }).getByRole('row', { name: /Олег/ }) with timeout 5000ms
  - waiting for getByRole('region', { name: 'Пользователи и права' }).getByRole('row', { name: /Олег/ })

```

```yaml
- complementary:
  - text: SF
  - strong: StoreFlow
  - text: Business Manager Рабочая база
  - navigation "Выбрать":
    - button "Главная"
    - button "Товары"
    - button "Склады и остатки"
    - button "Продажи"
    - button "Магазины"
    - button "Поставщики"
    - button "Закупки"
    - button "Прайс-листы"
    - button "Excel"
    - button "Конструктор переноса"
    - button "Аналитика"
    - button "Отчёты"
    - button "Документы"
    - button "Автоматизация"
    - button "Интеграции"
    - button "История операций"
    - button "AI-помощник"
    - button "Настройки"
  - text: Локальная база • офлайн v0.4.2
- banner:
  - text: StoreFlow Настройки
  - combobox "Магазин":
    - option "Вся сеть" [selected]
  - button "Тема"
  - text: Ирина · Владелец
  - button "Заблокировать"
  - button "Уведомления"
- main:
  - paragraph: Вся сеть / Рабочая база
  - heading "Настройки" [level=1]
  - searchbox "Поиск по названию, SKU, штрихкоду"
  - heading "Настройки" [level=2]
  - text: Язык
  - combobox "Язык":
    - option "Русский" [selected]
    - option "Українська"
    - option "English"
  - text: Тема
  - combobox "Тема":
    - option "Светлая" [selected]
    - option "Тёмная"
  - text: Валюта учёта
  - combobox "Валюта учёта":
    - option "UAH" [selected]
    - option "RUB"
    - option "EUR"
    - option "USD"
  - text: Автокопия
  - combobox "Автокопия":
    - option "Выключена" [selected]
    - option "Ежедневно при открытом приложении"
  - text: Разделитель CSV при экспорте
  - combobox "Разделитель CSV при экспорте":
    - option "Точка с запятой (;)" [selected]
    - option "Запятая (,)"
    - option "Табуляция"
    - option "Вертикальная черта (|)"
  - text: Кодировка CSV при экспорте
  - combobox "Кодировка CSV при экспорте":
    - option "UTF-8 с BOM (лучше всего для Excel)" [selected]
    - option "UTF-8 без BOM"
    - option "Windows-1251"
  - text: Десятичный разделитель чисел в CSV и TSV
  - combobox "Десятичный разделитель чисел в CSV и TSV":
    - option "Автоматически (запятая при «;», иначе точка)" [selected]
    - option "Запятая (,)"
    - option "Точка (.)"
  - paragraph: "Горячие клавиши: Ctrl+1…Ctrl+9 — разделы по порядку меню, Ctrl+F — поиск в разделе, Ctrl+R или F5 — обновить данные."
  - heading "Создать резервную копию" [level=2]
  - paragraph: Перед восстановлением сохраняется текущая база. Рабочие и демо-данные хранятся отдельно.
  - paragraph: "Последняя копия: —"
  - button "Создать резервную копию"
  - button "Восстановить копию"
  - button "Автоматические копии"
  - heading "Демонстрационные данные" [level=2]
  - paragraph: Вымышленные данные для презентации. Отдельная база.
  - button "Открыть демо"
  - heading "Фоновая автоматизация Windows" [level=2]
  - paragraph: Планировщик запускает StoreFlow без открытого интерфейса. При включённом режиме закрытие окна оставляет задания работающими. Повторы и журнал доступны в Автоматизации. Выполнение идёт от текущего пользователя, пока он вошёл в Windows; приложение и фон используют один процесс.
  - text: Запускать задания при входе в Windows
  - checkbox "Запускать задания при входе в Windows" [disabled]
  - paragraph: Доступно после установки NSIS; Portable, MSI и dev не регистрируют задания
  - button "Полностью завершить StoreFlow"
  - region "Система и данные":
    - heading "Система и данные" [level=2]
    - paragraph: "Версия схемы базы: 10 / 10 · Тип базы: Рабочая база · Копия перед последней миграцией: —"
    - button "Проверить целостность базы"
  - region "Пользователи и права":
    - heading "Пользователи и права" [level=2]
    - paragraph: Защита включена. Права зависят от роли; через 15 минут без действий программа блокируется сама.
    - alert: PIN-коды не совпадают
    - table:
      - rowgroup:
        - row "Имя пользователя Роль Состояние Последний вход":
          - columnheader "Имя пользователя"
          - columnheader "Роль"
          - columnheader "Состояние"
          - columnheader "Последний вход"
          - columnheader
      - rowgroup:
        - 'row "Ирина Владелец работает ещё не входил Сменить PIN: Ирина Отключить: Ирина Удалить: Ирина"':
          - cell "Ирина":
            - strong: Ирина
          - cell "Владелец":
            - 'combobox "Роль: Ирина"':
              - option "Владелец" [selected]
              - option "Менеджер"
              - option "Продавец"
              - option "Наблюдатель"
          - cell "работает"
          - cell "ещё не входил"
          - 'cell "Сменить PIN: Ирина Отключить: Ирина Удалить: Ирина"':
            - 'button "Сменить PIN: Ирина"': Сменить PIN
            - 'button "Отключить: Ирина"': Отключить
            - 'button "Удалить: Ирина"': Удалить
    - heading "Добавить пользователя" [level=3]
    - text: Имя пользователя
    - textbox "Имя пользователя": Олег
    - text: Роль
    - combobox "Роль":
      - option "Владелец"
      - option "Менеджер" [selected]
      - option "Продавец"
      - option "Наблюдатель"
    - text: PIN
    - textbox "PIN": "1111"
    - text: Повторите PIN
    - textbox "Повторите PIN": 1111е
    - paragraph: PIN — от 4 до 12 цифр
    - button "Добавить пользователя"
    - button "Выключить защиту"
    - heading "Что умеет каждая роль" [level=3]
    - list:
      - listitem:
        - strong: Владелец
        - text: — всё, включая пользователей, интеграции и восстановление из копии
      - listitem:
        - strong: Менеджер
        - text: — учёт, закупки, прайс-листы, данные, отчёты и настройки
      - listitem:
        - strong: Продавец
        - text: — продажи, возвраты, резервы, просмотр остатков и печать документов
      - listitem:
        - strong: Наблюдатель
        - text: — только просмотр, отчёты и печать
  - paragraph: StoreFlow Business Manager · 0.4.2 · StoreFlow
```

# Test source

```ts
  1   | import {
  2   |   test,
  3   |   expect,
  4   |   _electron,
  5   |   type ElectronApplication,
  6   |   type Page,
  7   | } from "@playwright/test";
  8   | import fs from "node:fs";
  9   | import os from "node:os";
  10  | import path from "node:path";
  11  | 
  12  | // Вход по PIN и роли в реальном окне: включение защиты, экран входа после перезапуска, права ролей
  13  | // (проверяет main, а не окно), восстановление доступа по коду, выключение защиты, автоблокировка.
  14  | let app: ElectronApplication;
  15  | let page: Page;
  16  | let dir: string;
  17  | async function start() {
  18  |   const env: Record<string, string> = {
  19  |     ...Object.fromEntries(
  20  |       Object.entries(process.env).filter(
  21  |         (entry): entry is [string, string] => entry[1] !== undefined,
  22  |       ),
  23  |     ),
  24  |     STOREFLOW_TEST_DATA: dir,
  25  |   };
  26  |   delete env.ELECTRON_RUN_AS_NODE;
  27  |   app = await _electron.launch({
  28  |     args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
  29  |     executablePath: process.env.STOREFLOW_PACKAGED_EXE,
  30  |     env,
  31  |   });
  32  |   page = await app.firstWindow();
  33  | }
  34  | /** Закрывает программу и открывает её снова с теми же данными (как после перезапуска). */
  35  | async function restart() {
  36  |   await app.close();
  37  |   await start();
  38  | }
  39  | test.beforeEach(async () => {
  40  |   dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-auth-"));
  41  |   await start();
  42  |   await expect(
  43  |     page.getByRole("heading", { name: "Главная", exact: true }),
  44  |   ).toBeVisible();
  45  | });
  46  | test.afterEach(async () => {
  47  |   await app?.close();
  48  |   if (dir) fs.rmSync(dir, { recursive: true, force: true });
  49  | });
  50  | 
  51  | const nav = (name: string) =>
  52  |   page.locator("nav").getByRole("button", { name, exact: true }).click();
  53  | const call = <T>(action: string, input: unknown) =>
  54  |   page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [
  55  |     action,
  56  |     input,
  57  |   ] as const);
  58  | /** Результат вызова или текст ошибки: удобно проверять отказ в правах. */
  59  | const attempt = (action: string, input: unknown) =>
  60  |   page.evaluate(async ([a, i]) => {
  61  |     try {
  62  |       await window.storeflow.call(a as never, i);
  63  |       return "ok";
  64  |     } catch (e) {
  65  |       return e instanceof Error ? e.message : String(e);
  66  |     }
  67  |   }, [action, input] as const);
  68  | const panel = () => page.getByRole("region", { name: "Пользователи и права" });
  69  | const loginForm = () => page.getByRole("form", { name: "Вход в программу" });
  70  | const uuid = () => crypto.randomUUID();
  71  | 
  72  | /** Включает защиту через панель настроек и возвращает код восстановления. */
  73  | async function enableProtection(name = "Ирина", pin = "4321") {
  74  |   await nav("Настройки");
  75  |   await panel().getByLabel("Имя владельца").fill(name);
  76  |   await panel().getByLabel("PIN", { exact: true }).fill(pin);
  77  |   await panel().getByLabel("Повторите PIN").fill(pin);
  78  |   await panel().getByRole("button", { name: "Включить защиту" }).click();
  79  |   const dialog = page.getByRole("dialog", { name: "Код восстановления" });
  80  |   await expect(dialog).toBeVisible();
  81  |   const code = (await dialog.locator("code").textContent()) ?? "";
  82  |   expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
  83  |   await dialog.getByRole("button", { name: "Я сохранил код" }).click();
  84  |   return code;
  85  | }
  86  | async function signIn(name: string, pin: string) {
  87  |   await loginForm().getByLabel("Имя пользователя").fill(name);
  88  |   await loginForm().getByLabel("PIN", { exact: true }).fill(pin);
  89  |   await loginForm().getByRole("button", { name: "Войти" }).click();
  90  | }
  91  | async function addUser(name: string, role: string, pin: string) {
  92  |   await panel().getByLabel("Имя пользователя").fill(name);
  93  |   await panel().getByLabel("Роль", { exact: true }).selectOption(role);
  94  |   await panel().getByLabel("PIN", { exact: true }).fill(pin);
  95  |   await panel().getByLabel("Повторите PIN").fill(pin);
  96  |   await panel().getByRole("button", { name: "Добавить пользователя" }).click();
> 97  |   await expect(panel().getByRole("row", { name: new RegExp(name) })).toBeVisible();
      |                                                                      ^ Error: expect(locator).toBeVisible() failed
  98  | }
  99  | 
  100 | test("protection: switching on needs a matching PIN, shows the recovery code and keeps you signed in", async () => {
  101 |   await nav("Настройки");
  102 |   // пока защиты нет, объяснено, что она даёт
  103 |   await expect(panel()).toContainText("Защита выключена");
  104 |   await panel().getByLabel("Имя владельца").fill("Ирина");
  105 |   await panel().getByLabel("PIN", { exact: true }).fill("12");
  106 |   await panel().getByLabel("Повторите PIN").fill("12");
  107 |   await panel().getByRole("button", { name: "Включить защиту" }).click();
  108 |   await expect(panel().getByRole("alert")).toContainText("от 4 до 12 цифр");
  109 |   await panel().getByLabel("PIN", { exact: true }).fill("4321");
  110 |   await panel().getByLabel("Повторите PIN").fill("4322");
  111 |   await panel().getByRole("button", { name: "Включить защиту" }).click();
  112 |   await expect(panel().getByRole("alert")).toContainText("не совпадают");
  113 |   await enableProtection();
  114 |   // после включения владелец остаётся в программе, а в шапке видно, кто вошёл
  115 |   await expect(page.locator(".user-chip")).toHaveText("Ирина · Владелец");
  116 |   await expect(page.getByRole("button", { name: "Заблокировать" })).toBeVisible();
  117 |   await expect(panel().getByRole("row", { name: /Ирина/ })).toContainText("Владелец");
  118 |   // событие записано в историю операций
  119 |   const snapshot = await call<{ audit: { action: string }[] }>("snapshot", {});
  120 |   expect(snapshot.audit.map((a) => a.action)).toEqual(
  121 |     expect.arrayContaining(["auth.userCreate", "auth.protectionOn"]),
  122 |   );
  123 | });
  124 | 
  125 | test("sign in: after a restart nothing is shown until the right PIN is entered", async () => {
  126 |   await enableProtection();
  127 |   await restart();
  128 |   await expect(loginForm()).toBeVisible();
  129 |   // вместо программы только форма входа; данные без входа не отдаются
  130 |   await expect(page.locator("nav")).toHaveCount(0);
  131 |   expect(await attempt("snapshot", {})).toContain("Требуется вход");
  132 |   expect(await attempt("productSave", {})).toContain("Требуется вход");
  133 |   await signIn("Ирина", "0000");
  134 |   await expect(loginForm().getByRole("alert")).toHaveText("Неверное имя или PIN");
  135 |   await signIn("Никто", "4321");
  136 |   await expect(loginForm().getByRole("alert")).toHaveText("Неверное имя или PIN");
  137 |   await signIn("ирина", "4321");
  138 |   await expect(page.getByRole("heading", { name: "Главная", exact: true })).toBeVisible();
  139 |   await expect(page.locator(".user-chip")).toHaveText("Ирина · Владелец");
  140 |   // вход и неудачные попытки записаны
  141 |   const snapshot = await call<{ audit: { action: string }[] }>("snapshot", {});
  142 |   const actions = snapshot.audit.map((a) => a.action);
  143 |   expect(actions).toContain("auth.login");
  144 |   expect(actions.filter((a) => a === "auth.loginFailed").length).toBeGreaterThanOrEqual(2);
  145 | });
  146 | 
  147 | test("sign in: repeated mistakes make the program wait", async () => {
  148 |   await enableProtection();
  149 |   await restart();
  150 |   for (let i = 0; i < 5; i++) await signIn("Ирина", "0000");
  151 |   await expect(loginForm().getByRole("alert")).toContainText("подождите");
  152 |   // и правильный PIN в это время не принимается
  153 |   await signIn("Ирина", "4321");
  154 |   await expect(loginForm().getByRole("alert")).toContainText("подождите");
  155 |   await expect(loginForm()).toBeVisible();
  156 | });
  157 | 
  158 | test("roles: a seller sees only what the role allows and the program itself refuses the rest", async () => {
  159 |   await enableProtection();
  160 |   await addUser("Олег", "seller", "1111");
  161 |   await addUser("Ян", "viewer", "2222");
  162 |   await page.getByRole("button", { name: "Заблокировать" }).click();
  163 |   await expect(loginForm()).toBeVisible();
  164 |   await signIn("Олег", "1111");
  165 |   await expect(page.locator(".user-chip")).toHaveText("Олег · Продавец");
  166 |   const menu = page.locator("nav button");
  167 |   await expect(menu).toHaveText([
  168 |     "Главная",
  169 |     "Товары",
  170 |     "Склады и остатки",
  171 |     "Продажи",
  172 |     "Магазины",
  173 |     "Поставщики",
  174 |     "Документы",
  175 |     "История операций",
  176 |   ]);
  177 |   // даже если вызвать запрещённое из консоли окна, main откажет
  178 |   const store = uuid();
  179 |   const refused = (r: string) => expect(r).toContain("Недостаточно прав");
  180 |   refused(
  181 |     await attempt("productSave", {
  182 |       sku: "X-1",
  183 |       name: "Тест",
  184 |       cost: 100,
  185 |       price: 200,
  186 |     }),
  187 |   );
  188 |   refused(
  189 |     await attempt("post", {
  190 |       id: uuid(),
  191 |       kind: "receipt",
  192 |       store,
  193 |       lines: [{ product: uuid(), qty: 1000 }],
  194 |     }),
  195 |   );
  196 |   refused(await attempt("settings", { language: "ru", theme: "light", currency: "UAH", autoBackup: "off" }));
  197 |   refused(await attempt("userCreate", { name: "Хакер", role: "owner", pin: "9999" }));
```