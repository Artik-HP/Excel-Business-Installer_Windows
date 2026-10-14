import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Product, Supplier } from "../../src/shared/contracts";
import type { ProductSupplierRow } from "../../src/shared/stock";

// Автоматизация в реальном окне: создание сценария и ручной запуск, журнал, уведомления и значок
// в меню, наблюдение за папкой, прайс-лист с подтверждением, перенос сценария файлом, проверка
// полей, демонстрационная база и английский интерфейс.
// Опрос папок ускорен (STOREFLOW_TEST_FAST_POLL): в рабочей программе он идёт раз в 15 секунд.
let app: ElectronApplication;
let page: Page;
let dir: string;
let temps: string[];
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-auto-"));
  temps = [];
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    ),
    STOREFLOW_TEST_DATA: dir,
    STOREFLOW_TEST_FAST_POLL: "1",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    env,
  });
  page = await app.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Главная", exact: true }),
  ).toBeVisible();
});
test.afterEach(async () => {
  await app?.close();
  for (const d of [dir, ...temps])
    if (d) fs.rmSync(d, { recursive: true, force: true });
});

const nav = (name: string) =>
  page.locator("nav").getByRole("button", { name, exact: true }).click();
const call = <T>(action: string, input: unknown) =>
  page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [
    action,
    input,
  ] as const);
const confirmDialog = () =>
  page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Подтверждение" })
    .click();
const tmp = (name: string) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `storeflow-${name}-`));
  temps.push(d);
  return d;
};
/** Системные диалоги заменены: «открыть» и «папка» возвращают open, «сохранить» — save. */
async function mockDialogs(open?: string, save?: string) {
  await app.evaluate(
    ({ dialog }, { open, save }) => {
      dialog.showOpenDialog = async () =>
        open
          ? { canceled: false, filePaths: [open] }
          : { canceled: true, filePaths: [] };
      dialog.showSaveDialog = async () =>
        save
          ? { canceled: false, filePath: save }
          : { canceled: true, filePath: "" };
      dialog.showMessageBox = async () => ({
        response: 1,
        checkboxChecked: false,
      });
    },
    { open, save },
  );
}
const tab = (name: RegExp | string) => page.getByRole("tab", { name });
const SLOW = { timeout: 20_000 };

async function openEditor() {
  await page.getByRole("button", { name: "Создать сценарий" }).click();
  return page.getByRole("dialog", { name: "Новый сценарий" });
}

test("automation: create a workflow, run it by hand, read the journal, the notice and the menu badge", async () => {
  await nav("Автоматизация");
  await expect(
    page.getByRole("heading", { name: "Автоматизация", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Сценариев пока нет")).toBeVisible();

  const editor = await openEditor();
  await editor.getByLabel("Название", { exact: true }).fill("Проверка");
  await editor.getByLabel("Добавить шаг").selectOption("notify");
  const step = editor.getByRole("group", { name: "1. Уведомление" });
  await step.getByLabel("Текст уведомления").fill("Привет из сценария");
  await editor.getByRole("button", { name: "Сохранить сценарий" }).click();

  const row = page.getByRole("row", { name: /Проверка/ });
  await expect(row).toContainText("только вручную");
  await expect(row).toContainText("ещё не запускался");

  await row.getByRole("button", { name: "Запустить: Проверка" }).click();
  // после запуска открывается журнал, и запуск доходит до конца без участия пользователя
  await expect(tab("Запуски")).toHaveAttribute("aria-selected", "true");
  const run = page.getByRole("row", { name: /Проверка/ });
  await expect(run).toContainText("выполнен", SLOW);
  await run.getByRole("button", { name: "Подробнее: Проверка" }).click();
  const detail = page.getByRole("dialog", { name: "Проверка" });
  await expect(detail).toContainText("Уведомление создано");
  await detail.getByRole("button", { name: "×" }).click();

  // уведомление: значок в меню и счётчик на вкладке, после прочтения они гаснут
  await expect(page.locator("nav .nav-badge")).toHaveText("1");
  await tab(/^Уведомления/).click();
  const notice = page.getByRole("listitem").filter({
    hasText: "Привет из сценария",
  });
  await expect(notice).toContainText("Проверка");
  await page.getByRole("button", { name: "Отметить всё прочитанным" }).click();
  await expect(page.locator("nav .nav-badge")).toHaveCount(0);
  await expect(page.locator(".tab-count")).toHaveCount(0);
});

test("automation: a new file in a folder starts the workflow, old files are ignored", async () => {
  const inbox = tmp("inbox");
  const backups = tmp("backups");
  fs.writeFileSync(path.join(inbox, "старый.csv"), "x");
  await nav("Автоматизация");
  const editor = await openEditor();
  await editor.getByLabel("Название", { exact: true }).fill("Папка и копия");
  await editor.getByLabel("Включён").check();
  const when = editor.getByRole("group", { name: "Когда" });
  await when.getByLabel("Как запускать").selectOption("folder");
  await mockDialogs(inbox);
  await when.getByRole("button", { name: "Выбрать папку: Папка" }).click();
  await expect(
    when.getByLabel("Папка", { exact: true }).locator("option:checked"),
  ).toContainText(path.basename(inbox));
  await when.getByLabel("Маска файла").fill("*.csv");

  await editor.getByLabel("Добавить шаг").selectOption("backup");
  const step = editor.getByRole("group", { name: "1. Резервная копия базы" });
  await mockDialogs(backups);
  await step.getByRole("button", { name: "Выбрать папку: Папка" }).click();
  await editor.getByRole("button", { name: "Сохранить сценарий" }).click();

  const row = page.getByRole("row", { name: /Папка и копия/ });
  await expect(row).toContainText(`файл *.csv в папке «${path.basename(inbox)}»`);
  await expect(row.getByLabel("Включён: Папка и копия")).toBeChecked();

  // файл, положенный сразу после включения, не теряется; лежавший раньше не запускает ничего
  fs.writeFileSync(path.join(inbox, "новый.csv"), "x");
  await tab("Запуски").click();
  const runs = page.getByRole("row", { name: /Папка и копия/ });
  await expect(runs).toContainText("новый.csv", SLOW);
  await expect(runs).toContainText("выполнен", SLOW);
  await expect.poll(
    () =>
      fs
        .readdirSync(backups)
        .filter((n) => /^StoreFlow-backup-.+\.sqlite$/.test(n)).length,
    SLOW,
  ).toBe(1);
  await page.waitForTimeout(2500);
  await expect(runs).toHaveCount(1);
  await expect(runs).not.toContainText("старый.csv");
});

test("automation: a price list from a folder waits for confirmation, then applies; rejection changes nothing", async () => {
  const alpha = await call<Supplier>("supplierSave", {
    name: "Альфа",
    contact: "",
  });
  const tea = await call<Product>("productSave", {
    sku: "T-1",
    name: "Чай чёрный крупнолистовой 100 г",
    cost: 1000,
    price: 2000,
    supplier: alpha.id,
  });
  await call("productSupplierSave", {
    product: tea.id,
    supplier: alpha.id,
    code: "A-TEA",
    price: 1000,
    primary: true,
  });
  const price = () =>
    call<ProductSupplierRow[]>("productSuppliers", { product: tea.id }).then(
      (rows) => rows[0]?.price,
    );
  const csv = (file: string, value: string) =>
    fs.writeFileSync(file, `Код;Название;Цена\nA-TEA;Чай чёрный;${value}\n`);

  // Один раз прайс поставщика применяется вручную: так сохраняется сопоставление столбцов.
  const manual = path.join(tmp("manual"), "прайс.csv");
  csv(manual, "11,00");
  await mockDialogs(manual);
  await nav("Прайс-листы");
  await page.getByRole("button", { name: "Выбрать файл прайса" }).click();
  await expect(page.getByLabel("Столбец цены")).toHaveValue("Цена");
  await page.getByRole("button", { name: "Проанализировать" }).click();
  const result = page.getByRole("region", { name: "Результат анализа" });
  await result.getByRole("button", { name: /^Применить выбранное/ }).click();
  await confirmDialog();
  await expect(page.getByText("Прайс применён")).toBeVisible();
  expect(await price()).toBe(1100);

  // Сценарий из шаблона: новый прайс в папке → разбор → условие → подтверждение → применение.
  const inbox = tmp("price");
  await nav("Автоматизация");
  await page
    .getByLabel("Из шаблона")
    .selectOption({ label: "Прайс поставщика из папки" });
  const editor = page.getByRole("dialog", { name: "Новый сценарий" });
  await expect(editor.getByLabel("Название", { exact: true })).toHaveValue(
    "Прайс поставщика из папки",
  );
  await expect(
    editor
      .getByRole("group", { name: "1. Разобрать прайс-лист из файла" })
      .getByLabel("Поставщик"),
  ).toHaveValue(alpha.id);
  const when = editor.getByRole("group", { name: "Когда" });
  await mockDialogs(inbox);
  await when.getByRole("button", { name: "Выбрать папку: Папка" }).click();
  await when.getByLabel("Маска файла").fill("*.csv");
  await editor.getByLabel("Включён").check();
  await editor.getByRole("button", { name: "Сохранить сценарий" }).click();
  await expect(
    page.getByRole("row", { name: /Прайс поставщика из папки/ }),
  ).toContainText("файл *.csv");

  csv(path.join(inbox, "прайс2.csv"), "12,00");
  await tab(/^Подтверждения/).click();
  const card = page.getByRole("article", { name: "Прайс поставщика из папки" });
  await expect(card).toContainText("Поставщик: Альфа", SLOW);
  await expect(card).toContainText("Файл: прайс2.csv");
  await expect(card).toContainText("Изменений цен: 1");
  // до подтверждения цена поставщика не тронута
  expect(await price()).toBe(1100);
  await expect(page.locator("nav .nav-badge")).toBeVisible();
  await card
    .getByRole("button", { name: "Подтвердить и выполнить: Прайс поставщика из папки" })
    .click();
  await confirmDialog();
  await expect.poll(price, SLOW).toBe(1200);
  await expect(page.getByText("Нет запусков, ждущих подтверждения")).toBeVisible(
    SLOW,
  );

  // отклонённый прайс ничего не меняет
  csv(path.join(inbox, "прайс3.csv"), "13,00");
  const second = page.getByRole("article", {
    name: "Прайс поставщика из папки",
  });
  await expect(second).toContainText("Файл: прайс3.csv", SLOW);
  await second
    .getByRole("button", { name: "Отклонить: Прайс поставщика из папки" })
    .click();
  await expect(page.getByText("Нет запусков, ждущих подтверждения")).toBeVisible(
    SLOW,
  );
  expect(await price()).toBe(1200);

  await tab("Запуски").click();
  const runs = page.getByRole("row", { name: /Прайс поставщика из папки/ });
  await expect(runs).toHaveCount(2);
  await expect(runs.filter({ hasText: "прайс2.csv" })).toContainText("выполнен");
  await expect(runs.filter({ hasText: "прайс3.csv" })).toContainText("отменён");
  await tab(/^Уведомления/).click();
  await expect(
    page.getByText("Прайс применён: обновлено цен — 1"),
  ).toBeVisible();
});

test("automation: export to a file, import it back disabled, delete, English interface", async () => {
  await call("workflowSave", {
    workflow: {
      name: "Перенос",
      enabled: false,
      trigger: { kind: "manual" },
      steps: [
        {
          id: randomUUID(),
          kind: "notify",
          message: "Привет",
          level: "info",
          retries: 0,
          retryDelaySec: 60,
        },
      ],
    },
  });
  const out = path.join(tmp("out"), "сценарий.json");
  await nav("Автоматизация");
  await mockDialogs(undefined, out);
  await page.getByRole("button", { name: "Экспорт: Перенос" }).click();
  await expect.poll(() => fs.existsSync(out)).toBe(true);
  const file = JSON.parse(fs.readFileSync(out, "utf8")) as {
    format: string;
    workflow: { name: string; enabled: boolean };
  };
  expect(file.format).toBe("storeflow-workflow");
  expect(file.workflow).toMatchObject({ name: "Перенос", enabled: false });

  await mockDialogs(out);
  await page.getByRole("button", { name: "Импорт", exact: true }).click();
  await expect(
    page.getByText("Сценарий импортирован выключенным", { exact: false }),
  ).toBeVisible();
  const rows = page.getByRole("row", { name: /Перенос/ });
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).getByLabel("Включён: Перенос")).not.toBeChecked();

  await rows.first().getByRole("button", { name: "Удалить: Перенос" }).click();
  await confirmDialog();
  await expect(rows).toHaveCount(1);

  await call("settings", {
    language: "en",
    theme: "light",
    currency: "UAH",
    autoBackup: "off",
  });
  await page.reload();
  await nav("Automation");
  await expect(
    page.getByRole("heading", { name: "Automation", exact: true }),
  ).toBeVisible();
  await expect(tab("Workflows")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create workflow" })).toBeVisible();
  const row = page.getByRole("row", { name: /Перенос/ });
  await expect(row).toContainText("manual only");
  await expect(row).toContainText("never run");
  await row.getByRole("button", { name: "Run: Перенос" }).click();
  await expect(tab("Runs")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("row", { name: /Перенос/ })).toContainText(
    "done",
    SLOW,
  );
  // записи журнала сохранены на языке, действовавшем при запуске
  await page.getByRole("button", { name: "Details: Перенос" }).click();
  await expect(page.getByRole("dialog", { name: "Перенос" })).toContainText(
    "Notification created",
  );
});

test("automation: the editor explains what is wrong with a workflow", async () => {
  await nav("Автоматизация");
  const editor = await openEditor();
  await editor.getByLabel("Название", { exact: true }).fill("Без шагов");
  await editor.getByRole("button", { name: "Сохранить сценарий" }).click();
  await expect(editor.getByRole("alert")).toContainText(
    "Проверьте заполнение полей: Шаги",
  );
  await editor.getByLabel("Добавить шаг").selectOption("backup");
  await editor.getByLabel("Включён").check();
  await editor.getByRole("button", { name: "Сохранить сценарий" }).click();
  await expect(editor.getByRole("alert")).toContainText("Выберите папку");
  // шаги можно переставлять и убирать
  await editor.getByLabel("Включён").uncheck();
  await editor.getByLabel("Добавить шаг").selectOption("notify");
  await expect(
    editor.getByRole("group", { name: "2. Уведомление" }),
  ).toBeVisible();
  await editor
    .getByRole("button", { name: "Выше: 2. Уведомление" })
    .click();
  await expect(
    editor.getByRole("group", { name: "1. Уведомление" }),
  ).toBeVisible();
  await editor
    .getByRole("button", { name: "Убрать шаг: 1. Уведомление" })
    .click();
  await expect(
    editor.getByRole("group", { name: "1. Резервная копия базы" }),
  ).toBeVisible();
});

test("automation: the demonstration database does not run workflows", async () => {
  await call("demo", { enabled: true });
  await nav("Автоматизация");
  await expect(
    page.getByText("В демонстрационной базе сценарии не выполняются.", {
      exact: true,
    }),
  ).toBeVisible();
});
