# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: automation.spec.ts >> automation: a price list from a folder waits for confirmation, then applies; rejection changes nothing
- Location: test\ui\automation.spec.ts:182:1

# Error details

```
Error: expect(locator).toContainText(expected) failed

Locator: getByRole('row', { name: /Прайс поставщика из папки/ })
Expected substring: "файл *.csv"
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toContainText" getByRole('row', { name: /Прайс поставщика из папки/ }) with timeout 5000ms
  - waiting for getByRole('row', { name: /Прайс поставщика из папки/ })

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
  - text: Локальная база • офлайн v0.4.0
- banner:
  - text: StoreFlow Автоматизация
  - combobox "Магазин":
    - option "Вся сеть" [selected]
  - button "Тема"
  - button "Уведомления"
- main:
  - paragraph: Вся сеть / Рабочая база
  - heading "Автоматизация" [level=1]
  - searchbox "Поиск по названию, SKU, штрихкоду"
  - paragraph: "Сценарии делают рутину сами: по расписанию, при появлении файла в папке или по кнопке. Шаги берутся из фиксированного набора, а изменение цен всегда ждёт вашего подтверждения."
  - tablist:
    - tab "Сценарии" [selected]
    - tab "Запуски"
    - tab "Подтверждения"
    - tab "Уведомления"
  - button "Создать сценарий"
  - text: Из шаблона
  - combobox "Из шаблона":
    - option "—" [selected]
    - option "Ежедневная резервная копия"
    - option "Отчёт руководству по понедельникам (PDF)"
    - option "Низкие остатки → черновики заказов"
    - option "Прайс поставщика из папки"
  - button "Импорт"
  - paragraph: Сценариев пока нет
  - dialog "Новый сценарий":
    - heading "Новый сценарий" [level=2]
    - button "×"
    - alert: Выберите папку
    - text: Название
    - textbox "Название": Прайс поставщика из папки
    - checkbox "Включён" [checked]
    - text: Включён
    - group "Когда":
      - text: Когда Как запускать
      - combobox "Как запускать":
        - option "Вручную"
        - option "Каждые N минут"
        - option "По расписанию (каждый день)"
        - option "Новый файл в папке" [selected]
      - text: Папка
      - combobox "Папка":
        - option "папка не выбрана" [selected]
        - option "storeflow-price-IC6Yj9 — C:\\Users\\artik\\AppData\\Local\\Temp\\storeflow-price-IC6Yj9"
      - 'button "Выбрать папку: Папка"': Выбрать папку
      - text: Маска файла
      - textbox "Маска файла": "*.csv"
      - paragraph: Например, *.xlsx или прайс*.csv. Папку выбирает системный диалог; сценарий работает только в ней.
    - heading "Шаги" [level=3]
    - group "1. Разобрать прайс-лист из файла":
      - strong: 1. Разобрать прайс-лист из файла
      - 'button "Выше: 1. Разобрать прайс-лист из файла" [disabled]': ↑
      - 'button "Ниже: 1. Разобрать прайс-лист из файла"': ↓
      - 'button "Убрать шаг: 1. Разобрать прайс-лист из файла"': ×
      - text: Поставщик
      - combobox "Поставщик":
        - option "—"
        - option "Альфа" [selected]
      - paragraph: "Нужно сохранённое сопоставление столбцов: один раз выполните импорт прайса этого поставщика вручную. Новые товары автоматически не создаются."
      - text: Повторов при ошибке
      - spinbutton "Повторов при ошибке": "2"
      - text: Пауза между повторами, с
      - spinbutton "Пауза между повторами, с": "60"
    - group "2. Условие":
      - strong: 2. Условие
      - 'button "Выше: 2. Условие"': ↑
      - 'button "Ниже: 2. Условие"': ↓
      - 'button "Убрать шаг: 2. Условие"': ×
      - text: Показатель
      - combobox "Показатель":
        - option "Низких остатков"
        - option "Создано черновиков"
        - option "Изменений цен" [selected]
        - option "Строк на проверку"
        - option "Новых товаров"
        - option "Ошибок"
        - option "Подозрительных изменений"
      - text: Сравнение
      - combobox "Сравнение":
        - option ">" [selected]
        - option ">="
        - option "<"
        - option "<="
        - option "=="
        - option "!="
      - text: Значение
      - spinbutton "Значение": "0"
      - paragraph: Если условие не выполнено, сценарий спокойно останавливается без ошибки.
    - group "3. Применить прайс-лист (после подтверждения)":
      - strong: 3. Применить прайс-лист (после подтверждения)
      - 'button "Выше: 3. Применить прайс-лист (после подтверждения)"': ↑
      - 'button "Ниже: 3. Применить прайс-лист (после подтверждения)"': ↓
      - 'button "Убрать шаг: 3. Применить прайс-лист (после подтверждения)"': ×
      - paragraph: Меняет цены поставщика. Сценарий остановится и будет ждать вашего подтверждения.
    - group "4. Уведомление":
      - strong: 4. Уведомление
      - 'button "Выше: 4. Уведомление"': ↑
      - 'button "Ниже: 4. Уведомление" [disabled]': ↓
      - 'button "Убрать шаг: 4. Уведомление"': ×
      - text: Текст уведомления
      - textbox "Текст уведомления": "Прайс применён: обновлено цен — {appliedPrices}"
      - text: Важность
      - combobox "Важность":
        - option "обычное" [selected]
        - option "важное"
      - paragraph: "Подстановки: {workflow}, {date}, {fileName}, {draftNumbers}, {changes}, {lowStockCount}"
    - text: Добавить шаг
    - combobox "Добавить шаг":
      - option "—" [selected]
      - option "Синхронизация с облаком / API"
      - option "Сохранить отчёт в файл"
      - option "Резервная копия базы"
      - option "Черновики заказов по плану закупки"
      - option "Разобрать прайс-лист из файла"
      - option "Применить прайс-лист (после подтверждения)"
      - option "Условие"
      - option "Уведомление"
      - option "Отправить во внешний сервис"
    - button "Сохранить сценарий"
    - button "Отмена"
```

# Test source

```ts
  145 |   const when = editor.getByRole("group", { name: "Когда" });
  146 |   await when.getByLabel("Как запускать").selectOption("folder");
  147 |   await mockDialogs(inbox);
  148 |   await when.getByRole("button", { name: "Выбрать папку: Папка" }).click();
  149 |   await expect(
  150 |     when.getByLabel("Папка", { exact: true }).locator("option:checked"),
  151 |   ).toContainText(path.basename(inbox));
  152 |   await when.getByLabel("Маска файла").fill("*.csv");
  153 | 
  154 |   await editor.getByLabel("Добавить шаг").selectOption("backup");
  155 |   const step = editor.getByRole("group", { name: "1. Резервная копия базы" });
  156 |   await mockDialogs(backups);
  157 |   await step.getByRole("button", { name: "Выбрать папку: Папка" }).click();
  158 |   await editor.getByRole("button", { name: "Сохранить сценарий" }).click();
  159 | 
  160 |   const row = page.getByRole("row", { name: /Папка и копия/ });
  161 |   await expect(row).toContainText(`файл *.csv в папке «${path.basename(inbox)}»`);
  162 |   await expect(row.getByLabel("Включён: Папка и копия")).toBeChecked();
  163 | 
  164 |   // файл, положенный сразу после включения, не теряется; лежавший раньше не запускает ничего
  165 |   fs.writeFileSync(path.join(inbox, "новый.csv"), "x");
  166 |   await tab("Запуски").click();
  167 |   const runs = page.getByRole("row", { name: /Папка и копия/ });
  168 |   await expect(runs).toContainText("новый.csv", SLOW);
  169 |   await expect(runs).toContainText("выполнен", SLOW);
  170 |   await expect.poll(
  171 |     () =>
  172 |       fs
  173 |         .readdirSync(backups)
  174 |         .filter((n) => /^StoreFlow-backup-.+\.sqlite$/.test(n)).length,
  175 |     SLOW,
  176 |   ).toBe(1);
  177 |   await page.waitForTimeout(2500);
  178 |   await expect(runs).toHaveCount(1);
  179 |   await expect(runs).not.toContainText("старый.csv");
  180 | });
  181 | 
  182 | test("automation: a price list from a folder waits for confirmation, then applies; rejection changes nothing", async () => {
  183 |   const alpha = await call<Supplier>("supplierSave", {
  184 |     name: "Альфа",
  185 |     contact: "",
  186 |   });
  187 |   const tea = await call<Product>("productSave", {
  188 |     sku: "T-1",
  189 |     name: "Чай чёрный крупнолистовой 100 г",
  190 |     cost: 1000,
  191 |     price: 2000,
  192 |     supplier: alpha.id,
  193 |   });
  194 |   await call("productSupplierSave", {
  195 |     product: tea.id,
  196 |     supplier: alpha.id,
  197 |     code: "A-TEA",
  198 |     price: 1000,
  199 |     primary: true,
  200 |   });
  201 |   const price = () =>
  202 |     call<ProductSupplierRow[]>("productSuppliers", { product: tea.id }).then(
  203 |       (rows) => rows[0]?.price,
  204 |     );
  205 |   const csv = (file: string, value: string) =>
  206 |     fs.writeFileSync(file, `Код;Название;Цена\nA-TEA;Чай чёрный;${value}\n`);
  207 | 
  208 |   // Один раз прайс поставщика применяется вручную: так сохраняется сопоставление столбцов.
  209 |   const manual = path.join(tmp("manual"), "прайс.csv");
  210 |   csv(manual, "11,00");
  211 |   await mockDialogs(manual);
  212 |   await nav("Прайс-листы");
  213 |   await page.getByRole("button", { name: "Выбрать файл прайса" }).click();
  214 |   await expect(page.getByLabel("Столбец цены")).toHaveValue("Цена");
  215 |   await page.getByRole("button", { name: "Проанализировать" }).click();
  216 |   const result = page.getByRole("region", { name: "Результат анализа" });
  217 |   await result.getByRole("button", { name: /^Применить выбранное/ }).click();
  218 |   await confirmDialog();
  219 |   await expect(page.getByText("Прайс применён")).toBeVisible();
  220 |   expect(await price()).toBe(1100);
  221 | 
  222 |   // Сценарий из шаблона: новый прайс в папке → разбор → условие → подтверждение → применение.
  223 |   const inbox = tmp("price");
  224 |   await nav("Автоматизация");
  225 |   await page
  226 |     .getByLabel("Из шаблона")
  227 |     .selectOption({ label: "Прайс поставщика из папки" });
  228 |   const editor = page.getByRole("dialog", { name: "Новый сценарий" });
  229 |   await expect(editor.getByLabel("Название", { exact: true })).toHaveValue(
  230 |     "Прайс поставщика из папки",
  231 |   );
  232 |   await expect(
  233 |     editor
  234 |       .getByRole("group", { name: "1. Разобрать прайс-лист из файла" })
  235 |       .getByLabel("Поставщик"),
  236 |   ).toHaveValue(alpha.id);
  237 |   const when = editor.getByRole("group", { name: "Когда" });
  238 |   await mockDialogs(inbox);
  239 |   await when.getByRole("button", { name: "Выбрать папку: Папка" }).click();
  240 |   await when.getByLabel("Маска файла").fill("*.csv");
  241 |   await editor.getByLabel("Включён").check();
  242 |   await editor.getByRole("button", { name: "Сохранить сценарий" }).click();
  243 |   await expect(
  244 |     page.getByRole("row", { name: /Прайс поставщика из папки/ }),
> 245 |   ).toContainText("файл *.csv");
      |     ^ Error: expect(locator).toContainText(expected) failed
  246 | 
  247 |   csv(path.join(inbox, "прайс2.csv"), "12,00");
  248 |   await tab(/^Подтверждения/).click();
  249 |   const card = page.getByRole("article", { name: "Прайс поставщика из папки" });
  250 |   await expect(card).toContainText("Поставщик: Альфа", SLOW);
  251 |   await expect(card).toContainText("Файл: прайс2.csv");
  252 |   await expect(card).toContainText("Изменений цен: 1");
  253 |   // до подтверждения цена поставщика не тронута
  254 |   expect(await price()).toBe(1100);
  255 |   await expect(page.locator("nav .nav-badge")).toBeVisible();
  256 |   await card
  257 |     .getByRole("button", { name: "Подтвердить и выполнить: Прайс поставщика из папки" })
  258 |     .click();
  259 |   await confirmDialog();
  260 |   await expect.poll(price, SLOW).toBe(1200);
  261 |   await expect(page.getByText("Нет запусков, ждущих подтверждения")).toBeVisible(
  262 |     SLOW,
  263 |   );
  264 | 
  265 |   // отклонённый прайс ничего не меняет
  266 |   csv(path.join(inbox, "прайс3.csv"), "13,00");
  267 |   const second = page.getByRole("article", {
  268 |     name: "Прайс поставщика из папки",
  269 |   });
  270 |   await expect(second).toContainText("Файл: прайс3.csv", SLOW);
  271 |   await second
  272 |     .getByRole("button", { name: "Отклонить: Прайс поставщика из папки" })
  273 |     .click();
  274 |   await expect(page.getByText("Нет запусков, ждущих подтверждения")).toBeVisible(
  275 |     SLOW,
  276 |   );
  277 |   expect(await price()).toBe(1200);
  278 | 
  279 |   await tab("Запуски").click();
  280 |   const runs = page.getByRole("row", { name: /Прайс поставщика из папки/ });
  281 |   await expect(runs).toHaveCount(2);
  282 |   await expect(runs.filter({ hasText: "прайс2.csv" })).toContainText("выполнен");
  283 |   await expect(runs.filter({ hasText: "прайс3.csv" })).toContainText("отменён");
  284 |   await tab(/^Уведомления/).click();
  285 |   await expect(
  286 |     page.getByText("Прайс применён: обновлено цен — 1"),
  287 |   ).toBeVisible();
  288 | });
  289 | 
  290 | test("automation: export to a file, import it back disabled, delete, English interface", async () => {
  291 |   await call("workflowSave", {
  292 |     workflow: {
  293 |       name: "Перенос",
  294 |       enabled: false,
  295 |       trigger: { kind: "manual" },
  296 |       steps: [
  297 |         {
  298 |           id: randomUUID(),
  299 |           kind: "notify",
  300 |           message: "Привет",
  301 |           level: "info",
  302 |           retries: 0,
  303 |           retryDelaySec: 60,
  304 |         },
  305 |       ],
  306 |     },
  307 |   });
  308 |   const out = path.join(tmp("out"), "сценарий.json");
  309 |   await nav("Автоматизация");
  310 |   await mockDialogs(undefined, out);
  311 |   await page.getByRole("button", { name: "Экспорт: Перенос" }).click();
  312 |   await expect.poll(() => fs.existsSync(out)).toBe(true);
  313 |   const file = JSON.parse(fs.readFileSync(out, "utf8")) as {
  314 |     format: string;
  315 |     workflow: { name: string; enabled: boolean };
  316 |   };
  317 |   expect(file.format).toBe("storeflow-workflow");
  318 |   expect(file.workflow).toMatchObject({ name: "Перенос", enabled: false });
  319 | 
  320 |   await mockDialogs(out);
  321 |   await page.getByRole("button", { name: "Импорт", exact: true }).click();
  322 |   await expect(
  323 |     page.getByText("Сценарий импортирован выключенным", { exact: false }),
  324 |   ).toBeVisible();
  325 |   const rows = page.getByRole("row", { name: /Перенос/ });
  326 |   await expect(rows).toHaveCount(2);
  327 |   await expect(rows.nth(1).getByLabel("Включён: Перенос")).not.toBeChecked();
  328 | 
  329 |   await rows.first().getByRole("button", { name: "Удалить: Перенос" }).click();
  330 |   await confirmDialog();
  331 |   await expect(rows).toHaveCount(1);
  332 | 
  333 |   await call("settings", {
  334 |     language: "en",
  335 |     theme: "light",
  336 |     currency: "UAH",
  337 |     autoBackup: "off",
  338 |   });
  339 |   await page.reload();
  340 |   await nav("Automation");
  341 |   await expect(
  342 |     page.getByRole("heading", { name: "Automation", exact: true }),
  343 |   ).toBeVisible();
  344 |   await expect(tab("Workflows")).toBeVisible();
  345 |   await expect(page.getByRole("button", { name: "Create workflow" })).toBeVisible();
```