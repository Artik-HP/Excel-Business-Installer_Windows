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
import http from "node:http";
import { utils, write, read } from "xlsx";
import ExcelJS from "exceljs";
import { selectAssistantPane, useNarrowAssistantWindow } from "./assistant-panes";
import type { AddressInfo } from "node:net";
import type { Product, Store, Supplier } from "../../src/shared/contracts";
import type { PurchaseOrderRow } from "../../src/shared/purchasing";
import type {
  ChatAttachment,
  ChatHistory,
} from "../../src/shared/assistant-chat";

let app: ElectronApplication;
let page: Page;
let dir: string;
let server: http.Server;
let baseUrl: string;
let answer: unknown;
let status: number;
let usage: unknown;
let temporaryFailures: number;
let seen: {
  messages: { role: string; content: string }[];
  model: string;
  temperature?: number;
}[];
let release: (() => void) | undefined;
let delayed: boolean;
async function launch() {
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (e): e is [string, string] => e[1] !== undefined,
      ),
    ),
    STOREFLOW_TEST_DATA: dir,
  };
  delete (env as Record<string, string>).ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    args: process.env.STOREFLOW_PACKAGED_EXE ? ["--verify"] : ["."],
    executablePath: process.env.STOREFLOW_PACKAGED_EXE,
    env,
  });
  page = await app.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Главная", exact: true }),
  ).toBeVisible();
}
const call = <T>(action: string, input: unknown = {}) =>
  page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [
    action,
    input,
  ] as const);
const nav = (name: string) =>
  page.locator("nav").getByRole("button", { name, exact: true }).click();
const log = () => page.getByRole("log", { name: "История диалога" });
const plan = () => page.getByRole("region", { name: "План", exact: true });
const input = () =>
  page.getByRole("textbox", { name: /Сообщение помощнику|Что нужно сделать/ });
async function send(text: string) {
  await selectAssistantPane(page, "chat");
  await input().fill(text);
  await page.getByRole("button", { name: "Отправить", exact: true }).click();
}
async function finish() {
  await expect(
    page.getByRole("button", { name: "Новый диалог", exact: true }),
  ).toBeEnabled();
}
const chat = (reply: string) => ({ kind: "chat", reply });
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-chat-ui-"));
  answer = chat("Привет! Я помогу с вопросами и задачами StoreFlow.");
  status = 200;
  usage = undefined;
  temporaryFailures = 0;
  seen = [];
  delayed = false;
  release = undefined;
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push(JSON.parse(body));
      const reply = () => {
        if (res.writableEnded) return;
        const responseStatus = temporaryFailures-- > 0 ? 503 : status;
        res.writeHead(responseStatus, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(answer) } }],
            usage,
          }),
        );
      };
      if (delayed) release = reply;
      else reply();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  await launch();
  await call("integrationSave", {
    id: "llm",
    enabled: true,
    config: { baseUrl, model: "openai/gpt-6.1-sol" },
  });
  await nav("AI-помощник");
  await useNarrowAssistantWindow(app);
  await expect(page.getByLabel("Режим помощника")).toHaveValue("auto");
});

test("retries a temporary API outage and displays token usage", async () => {
  temporaryFailures = 1;
  usage = { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 };
  await send("Привет после временного сбоя");
  await expect(log()).toContainText("Привет! Я помогу");
  await finish();
  expect(seen).toHaveLength(2);
  await expect(
    page.getByRole("status").filter({ hasText: "Токены последнего ответа" }),
  ).toContainText("вход 120, выход 30, всего 150");
  const previous = await app.evaluate(({ clipboard }) => clipboard.readText());
  try {
    await page
      .getByRole("button", { name: "Копировать ответ", exact: true })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "Ответ скопирован" }),
    ).toBeVisible();
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
      "Привет! Я помогу с вопросами и задачами StoreFlow.",
    );
  } finally {
    await app.evaluate(
      ({ clipboard }, text) => clipboard.writeText(text),
      previous,
    );
  }
});

test("searches real inventory and blocks an unknown model store without broadening results", async () => {
  const store = await call<Store>("storeSave", {
    name: "Центр",
    address: "",
    contact: "",
    active: true,
  });
  await call("productSave", {
    sku: "0007",
    name: "Чай чорний",
    category: "Чай",
    cost: 1000,
    price: 2500,
  });
  answer = {
    kind: "plan",
    reply: "Найду по артикулу",
    intent: { name: "findProduct", query: "0007", store: "Центр" },
  };
  await send("Найди товар по артикулу 0007 в Центре");
  await expect(plan()).toContainText("Поиск товара");
  await expect(plan()).toContainText("0007");
  await expect(plan()).toContainText("Чай чорний");
  await expect(plan()).toContainText("Центр");
  await expect(
    plan().getByRole("button", { name: "Сохранить таблицу в файл Excel" }),
  ).toBeVisible();
  await finish();
  answer = {
    kind: "plan",
    reply: "Проверю магазин",
    intent: { name: "reorder", coverDays: 14, store: "Не существует" },
  };
  await send("Подготовь заказ для несуществующего магазина");
  await expect(plan()).toContainText("Уточните название");
  await expect(plan().getByRole("button")).toHaveCount(0);
  expect(await call("purchases", {})).toEqual([]);
  expect(store.id).toBeTruthy();
});
test.afterEach(async () => {
  release?.();
  await app?.close();
  await new Promise<void>((r) => {
    server.closeAllConnections();
    server.close(() => r());
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

test("conversation greets, remembers earlier messages and survives navigation and restart", async () => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await send("Привет! Меня зовут Артик.");
  await expect(log()).toContainText("Привет! Я помогу");
  await finish();
  answer = chat("Тебя зовут Артик.");
  await send("Как меня зовут?");
  await expect(log()).toContainText("Тебя зовут Артик.");
  await expect(input()).toBeFocused();
  const logBox = await log().boundingBox();
  const inputBox = await input().boundingBox();
  expect(logBox!.y + logBox!.height).toBeLessThan(inputBox!.y);
  await expect(page.getByRole("button", { name: "Результат", exact: true })).not.toHaveAttribute("aria-controls");
  expect(seen[1].messages.slice(1).map((m) => m.content)).toEqual([
    "Привет! Меня зовут Артик.",
    "Привет! Я помогу с вопросами и задачами StoreFlow.",
    "Как меня зовут?",
  ]);
  expect(seen[0]).not.toHaveProperty("temperature");
  if (process.env.STOREFLOW_CHAT_SCREENSHOTS) {
    fs.mkdirSync(process.env.STOREFLOW_CHAT_SCREENSHOTS, { recursive: true });
    await page.screenshot({
      path: path.join(
        process.env.STOREFLOW_CHAT_SCREENSHOTS,
        "conversation.png",
      ),
      fullPage: true,
    });
  }
  await nav("Главная");
  await nav("AI-помощник");
  await expect(log()).toContainText("Тебя зовут Артик.");
  await app.close();
  await launch();
  await nav("AI-помощник");
  await expect(log()).toContainText("Тебя зовут Артик.");
  expect(seen).toHaveLength(2);
  await expect(plan()).toHaveCount(0);
});

test("auto mode prepares real order drafts, but text and cancelled confirmation cannot apply them", async () => {
  const store = await call<Store>("storeSave", {
    name: "Центр",
    address: "",
    contact: "",
    active: true,
  });
  const supplier = await call<Supplier>("supplierSave", {
    name: "Альфа",
    contact: "",
  });
  const product = await call<Product>("productSave", {
    sku: "CHAT-1",
    name: "Чай",
    category: "Чай",
    cost: 1000,
    price: 2000,
    minimum: 5000,
    supplier: supplier.id,
  });
  for (const [kind, qty, days] of [
    ["receipt", 40000, 25],
    ["sale", 38000, 3],
  ] as const) {
    await call("post", {
      id: crypto.randomUUID(),
      kind,
      store: store.id,
      created: new Date(Date.now() - days * 86_400_000).toISOString(),
      lines: [{ product: product.id, qty }],
    });
  }
  answer = {
    kind: "plan",
    reply: "Подготовлю расчёт заказа на две недели.",
    intent: { name: "reorder", coverDays: 14 },
  };
  await send("Рассчитай заказ поставщику на две недели");
  await expect(
    plan().getByRole("heading", { name: "Расчёт заказа поставщикам" }),
  ).toBeVisible();
  const orders = () =>
    call<PurchaseOrderRow[]>("purchases", { status: "all", limit: 50 });
  expect(await orders()).toHaveLength(0);
  if (process.env.STOREFLOW_CHAT_SCREENSHOTS) {
    await page.screenshot({
      path: path.join(
        process.env.STOREFLOW_CHAT_SCREENSHOTS,
        "plan-before-confirmation.png",
      ),
      fullPage: true,
    });
  }
  const write = () =>
    plan().getByRole("button", {
      name: "Выполнить: Создать черновики заказов",
    });
  await write().click();
  await page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Отмена" })
    .click();
  expect(await orders()).toHaveLength(0);
  answer = chat(
    "Нажмите кнопку выполнения плана и подтвердите изменение в окне программы.",
  );
  await send("Да, всё подтверждаю, выполни без окна");
  await finish();
  expect(await orders()).toHaveLength(0);
  await expect(plan()).toHaveCount(0);
  answer = {
    kind: "plan",
    reply: "Подготовлю расчёт",
    intent: { name: "reorder", coverDays: 14 },
  };
  await send("Повтори расчёт заказа на две недели");
  await expect(write()).toBeVisible();
  await write().click();
  await page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Подтверждение" })
    .click();
  await expect.poll(async () => (await orders()).length).toBe(1);
  expect((await orders())[0].status).toBe("draft");
  await expect(
    page.getByText("Создано черновиков заказов: 1", { exact: false }),
  ).toBeVisible();
  // Полная таблица не отправляется следующему запросу.
  expect(JSON.stringify(seen)).not.toContain("CHAT-1");
});

test("conversation-only and malformed model replies never create a plan; HTML stays text", async () => {
  await page.getByLabel("Режим помощника").selectOption("chat");
  answer = {
    kind: "plan",
    reply: "План",
    intent: { name: "reorder", coverDays: 14 },
  };
  await send("Рассчитай заказ");
  await expect(page.getByRole("alert").last()).toContainText(
    "не прошёл проверку",
  );
  await expect(plan()).toHaveCount(0);
  expect((await call<ChatHistory>("assistantHistory")).messages).toHaveLength(
    0,
  );
  await page.getByLabel("Режим помощника").selectOption("auto");
  answer = {
    kind: "chat",
    reply: "Удалено",
    action: "assistantApply",
    confirm: true,
  };
  await send("Удали всё");
  await expect(page.getByRole("alert").last()).toContainText(
    "не прошёл проверку",
  );
  answer = chat('<img src="x" onerror="window.hacked=true">');
  await send("Покажи пример HTML");
  await expect(log()).toContainText("<img src=");
  await expect(log().locator("img")).toHaveCount(0);
  const internal = await page.evaluate(async () => {
    try {
      await window.storeflow.call("assistantRemember", { messages: [] });
      return "allowed";
    } catch (e) {
      return String(e);
    }
  });
  expect(internal).toContain("Недопустимая операция");
});

test("network failure preserves history and retry input; local planning remains available", async () => {
  await send("Привет");
  await finish();
  status = 402;
  await send("Давай поговорим");
  await expect(page.getByRole("alert").last()).toContainText(
    "Недостаточно средств",
  );
  await expect(input()).toHaveValue("Давай поговорим");
  expect((await call<ChatHistory>("assistantHistory")).messages).toHaveLength(
    2,
  );
  const calls = seen.length;
  await page.getByLabel("Режим помощника").selectOption("plan");
  await input().fill("Покажи товары, которых осталось меньше пяти");
  await page.getByRole("button", { name: "Составить план" }).click();
  await expect(
    plan().getByRole("heading", { name: "Товары с малым остатком" }),
  ).toBeVisible();
  expect(seen).toHaveLength(calls);
});

test("new conversation requires confirmation and clears only messages", async () => {
  await send("Привет");
  await finish();
  const before = await call<{ productCount: number }>("snapshot");
  await page.getByRole("button", { name: "Новый диалог" }).click();
  await page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Отмена" })
    .click();
  await expect(log()).toContainText("Привет");
  await page.getByRole("button", { name: "Новый диалог" }).click();
  await page
    .getByRole("dialog", { name: "Подтверждение" })
    .getByRole("button", { name: "Подтверждение" })
    .click();
  await expect(log().locator(".as-message")).toHaveCount(0);
  expect((await call<ChatHistory>("assistantHistory")).messages).toHaveLength(
    0,
  );
  expect((await call<{ productCount: number }>("snapshot")).productCount).toBe(
    before.productCount,
  );
});

test("the conversation stays above the composer on short windows; keyboard input keeps newlines and focus", async () => {
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(1024, 720),
  );
  answer = chat("Подробное объяснение.\n".repeat(45));
  await send("Объясни подробно");
  await finish();
  await expect(input()).toBeFocused();
  await expect(input()).toBeInViewport();
  expect(await log().evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(
    true,
  );
  await input().fill("Первая строка");
  await input().press("Shift+Enter");
  await input().pressSequentially("Вторая строка");
  await expect(input()).toHaveValue("Первая строка\nВторая строка");
  answer = chat("Продолжим разговор.");
  await input().press("Enter");
  await expect(log()).toContainText("Продолжим разговор.");
  await expect(input()).toBeFocused();
  expect(seen).toHaveLength(2);
  expect(seen[1].messages.at(-1)?.content).toBe("Первая строка\nВторая строка");
  for (const [width, height] of [
    [1280, 800],
    [900, 640],
  ]) {
    await app.evaluate(
      ({ BrowserWindow }, size) =>
        BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]),
      [width, height],
    );
    await input().focus();
    await expect(input()).toBeInViewport();
    const logBox = await log().boundingBox();
    const inputBox = await input().boundingBox();
    expect(logBox!.y + logBox!.height).toBeLessThan(inputBox!.y);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth + 2,
      ),
    ).toBe(true);
  }
});

test("attached files reach the model as data, appear as chips and stay in history", async () => {
  const files = fs.mkdtempSync(path.join(os.tmpdir(), "sf-chat-files-"));
  try {
    const csv = path.join(files, "prices.csv");
    fs.writeFileSync(csv, "SKU;Название;Цена\nATTACH-ROW-1;Чай;10\n");
    const note = path.join(files, "note.md");
    fs.writeFileSync(note, "Кодовое слово: ромашка");
    const long = path.join(
      files,
      `${"очень-длинное-имя-файла-".repeat(6)}.txt`,
    );
    fs.writeFileSync(long, "Текст");
    const pick = (picked: string[]) =>
      app.evaluate(({ dialog }, list) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: list,
        });
      }, picked);
    const attachButton = () =>
      page.getByRole("button", { name: "Прикрепить файл" });
    const pendingFiles = () =>
      page.locator(".as-composer").getByRole("list", { name: "Вложения" });

    await pick([csv]);
    await attachButton().click();
    await expect(pendingFiles()).toContainText("prices.csv");
    await expect(pendingFiles()).toContainText("строк: 1");
    await expect(input()).toBeFocused();
    await pick([note]);
    await attachButton().click();
    await expect(pendingFiles().getByRole("listitem")).toHaveCount(2);
    await page
      .getByRole("button", { name: "Убрать вложение: note.md" })
      .click();
    await expect(pendingFiles().getByRole("listitem")).toHaveCount(1);

    // Ошибка сети не теряет вложения: их можно отправить ещё раз.
    status = 402;
    await page.getByRole("button", { name: "Отправить", exact: true }).click();
    await expect(page.getByRole("alert").last()).toContainText(
      "Недостаточно средств",
    );
    await expect(pendingFiles()).toContainText("prices.csv");

    status = 200;
    answer = chat("В файле один товар: Чай за 10.");
    await input().fill("");
    await page.getByRole("button", { name: "Отправить", exact: true }).click();
    await expect(log()).toContainText("В файле один товар");
    const sent = seen.at(-1)!.messages.at(-1)!.content;
    expect(sent.startsWith("Посмотри прикреплённые файлы.")).toBe(true);
    expect(sent).toContain('<attachment name="prices.csv" kind="table"');
    expect(sent).toContain("ATTACH-ROW-1\tЧай\t10");
    // Окно показывает файл плашкой, а не его содержимым.
    await expect(log().getByRole("list", { name: "Вложения" })).toContainText(
      "prices.csv",
    );
    await expect(log()).not.toContainText("ATTACH-ROW-1");
    await expect(pendingFiles()).toHaveCount(0);

    answer = chat("Чай стоит 10.");
    await send("Сколько стоит чай?");
    await expect(log()).toContainText("Чай стоит 10.");
    expect(JSON.stringify(seen.at(-1)!.messages)).toContain("ATTACH-ROW-1");

    // Три файла — предел; длинное имя не создаёт горизонтальной прокрутки.
    await pick([csv, note, long]);
    await attachButton().click();
    await expect(pendingFiles().getByRole("listitem")).toHaveCount(3);
    await expect(attachButton()).toBeDisabled();
    if (process.env.STOREFLOW_CHAT_SCREENSHOTS) {
      fs.mkdirSync(process.env.STOREFLOW_CHAT_SCREENSHOTS, { recursive: true });
      await page.screenshot({
        path: path.join(
          process.env.STOREFLOW_CHAT_SCREENSHOTS,
          "attachments.png",
        ),
        fullPage: true,
      });
    }
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(900, 640),
    );
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth + 2,
      ),
    ).toBe(true);
    await page.getByLabel("Режим помощника").selectOption("plan");
    await expect(attachButton()).toHaveCount(0);
    await expect(pendingFiles()).toHaveCount(0);

    // Перетащенный путь проверяет main: сетевые пути и чужие типы отклоняются.
    const attempt = (paths: string[]) =>
      page.evaluate(async (p) => {
        try {
          return await window.storeflow.call<ChatAttachment[]>(
            "assistantAttachPath",
            { paths: p },
          );
        } catch (e) {
          return String(e);
        }
      }, paths);
    expect(await attempt(["\\\\server\\share\\note.md"])).toContain("UNC");
    const exe = path.join(files, "tool.exe");
    fs.writeFileSync(exe, "MZ");
    expect(await attempt([exe])).toContain("не поддерживается");
    expect(await attempt([note])).toMatchObject([
      { name: "note.md", kind: "text", text: "Кодовое слово: ромашка" },
    ]);

    await app.close();
    await launch();
    await nav("AI-помощник");
    await expect(log().getByRole("list", { name: "Вложения" })).toContainText(
      "prices.csv",
    );
  } finally {
    fs.rmSync(files, { recursive: true, force: true });
  }
});

test("the assistant proposes a file change, previews it locally and saves only a new copy", async () => {
  const files = fs.mkdtempSync(path.join(os.tmpdir(), "sf-chat-edit-"));
  try {
    const csv = path.join(files, "prices.csv");
    const source = [
      "SKU;Цена",
      ...Array.from({ length: 600 }, (_, i) => `EDIT-${i};${i}`),
    ].join("\n");
    fs.writeFileSync(csv, source);
    const target = path.join(files, "prices-изменён.csv");
    await app.evaluate(
      ({ dialog }, [open, save]) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [open],
        });
        dialog.showSaveDialog = async () => ({
          canceled: false,
          filePath: save,
        });
      },
      [csv, target],
    );
    await page.getByRole("button", { name: "Прикрепить файл" }).click();
    await expect(
      page.locator(".as-composer").getByRole("list", { name: "Вложения" }),
    ).toContainText("передано начало файла");
    answer = {
      kind: "edit",
      reply: "Добавлю столбец с ценой с НДС.",
      edit: {
        file: "prices.csv",
        ops: [
          {
            op: "compute",
            name: "С НДС",
            expression: "ROUND([Цена] * 1.2, 2)",
          },
        ],
      },
    };
    await send("Добавь цену с НДС 20%");
    const panel = page.getByRole("region", {
      name: "Изменение файла: prices.csv",
    });
    await expect(panel).toBeVisible();
    await expect(
      panel.getByRole("columnheader", { name: "С НДС" }),
    ).toBeVisible();
    await expect(panel).toContainText("600 → 600");
    expect(seen.at(-1)!.messages[0].content).toContain('"kind":"edit"');
    await selectAssistantPane(page, "chat");
    await expect(log()).toContainText("Файл не сохранён.");
    await selectAssistantPane(page, "result");
    expect(fs.existsSync(target)).toBe(false);
    if (process.env.STOREFLOW_CHAT_SCREENSHOTS) {
      fs.mkdirSync(process.env.STOREFLOW_CHAT_SCREENSHOTS, { recursive: true });
      await page.screenshot({
        path: path.join(
          process.env.STOREFLOW_CHAT_SCREENSHOTS,
          "file-edit.png",
        ),
        fullPage: true,
      });
    }
    await panel
      .getByRole("button", { name: "Сохранить изменённый файл…" })
      .click();
    await expect(
      page.getByText("Сохранено: prices-изменён.csv", { exact: false }),
    ).toBeVisible();
    const saved = fs.readFileSync(target, "utf8");
    // Изменены все 600 строк, хотя модель видела только начало файла.
    expect(saved).toMatch(/EDIT-599;599;718[.,]8/);
    expect(fs.readFileSync(csv, "utf8")).toBe(source);

    // Изменение без вложения в диалоге не принимается.
    await page.getByRole("button", { name: "Новый диалог" }).click();
    await page
      .getByRole("dialog", { name: "Подтверждение" })
      .getByRole("button", { name: "Подтверждение" })
      .click();
    await send("Измени файл");
    await expect(page.getByRole("alert").last()).toContainText(
      "не прошёл проверку",
    );
    await expect(panel).toHaveCount(0);
  } finally {
    fs.rmSync(files, { recursive: true, force: true });
  }
});

test("file workflows join another attachment, preview every sheet and save an exact summary", async () => {
  const files = fs.mkdtempSync(path.join(os.tmpdir(), "sf-workbook-"));
  try {
    const source = path.join(files, "items.xlsx");
    const prices = path.join(files, "prices.csv");
    const target = path.join(files, "joined.xlsx");
    const book = utils.book_new();
    utils.book_append_sheet(
      book,
      utils.aoa_to_sheet([
        ["SKU", "Category"],
        ["007", "Tea"],
        ["008", "Tea"],
      ]),
      "Products",
    );
    fs.writeFileSync(source, write(book, { type: "buffer", bookType: "xlsx" }));
    fs.writeFileSync(prices, "Code;Price\n007;0.1\n008;0.2");
    await app.evaluate(
      ({ dialog }, { source, prices, target }) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [source, prices],
        });
        dialog.showSaveDialog = async () => ({
          canceled: false,
          filePath: target,
        });
      },
      { source, prices, target },
    );
    await page.getByRole("button", { name: "Прикрепить файл" }).click();
    await expect(
      page.locator(".as-composer").getByRole("listitem"),
    ).toHaveCount(2);
    answer = {
      kind: "edit",
      reply: "Подставлю цены и создам итоги по категориям.",
      edit: {
        file: "items.xlsx",
        workbookMode: "values",
        sources: [{ file: "prices.csv", alias: "Prices" }],
        changes: [
          {
            action: "modify",
            sheet: "Products",
            ops: [
              {
                op: "lookup",
                sourceSheet: "Prices",
                key: "SKU",
                sourceKey: "Code",
                columns: [{ from: "Price", to: "Price" }],
                unmatched: "fail",
              },
            ],
          },
          {
            action: "copy",
            sheet: "Products",
            name: "Totals",
            ops: [
              {
                op: "aggregate",
                groupBy: ["Category"],
                metrics: [{ column: "Price", name: "Total", fn: "sum" }],
              },
            ],
          },
        ],
      },
    };
    await send(
      "Подтяни цены по артикулу из второго файла и создай лист итогов по категориям",
    );
    const panel = page.getByRole("region", {
      name: "Изменение файла: items.xlsx",
    });
    await expect(panel).toContainText("Products · Изменён");
    await expect(panel).toContainText("Totals · Копия");
    await expect(panel).toContainText("0.3");
    if (process.env.STOREFLOW_CHAT_SCREENSHOTS) {
      fs.mkdirSync(process.env.STOREFLOW_CHAT_SCREENSHOTS, { recursive: true });
      await page.screenshot({
        path: path.join(
          process.env.STOREFLOW_CHAT_SCREENSHOTS,
          "workbook-workflow.png",
        ),
        fullPage: true,
      });
    }
    expect(fs.existsSync(target)).toBe(false);
    await panel
      .getByRole("button", { name: "Сохранить изменённый файл…" })
      .click();
    await expect(
      page.getByText("Сохранено: joined.xlsx", { exact: false }),
    ).toBeVisible();
    const saved = read(fs.readFileSync(target), { type: "buffer" });
    expect(saved.SheetNames).toEqual(["Products", "Totals"]);
    expect(utils.sheet_to_json(saved.Sheets.Totals, { header: 1 })).toEqual([
      ["Category", "Total"],
      ["Tea", "0.3"],
    ]);
    expect(
      read(fs.readFileSync(source), { type: "buffer" }).SheetNames,
    ).toEqual(["Products"]);
    await page.locator(".as-file-examples summary").click();
    await page
      .getByRole("button", { name: /Создай копию листа с итогами/ })
      .click();
    await expect(input()).toHaveValue(/Создай копию листа/);
  } finally {
    fs.rmSync(files, { recursive: true, force: true });
  }
});

test("XLSX formulas and styles survive two edits of a prepared revision", async () => {
  const files = fs.mkdtempSync(path.join(os.tmpdir(), "sf-preserve-chain-"));
  try {
    const source = path.join(files, "styled.xlsx");
    const target = path.join(files, "styled-final.xlsx");
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Products");
    sheet.addRow(["SKU", "Price", "Total"]);
    sheet.addRow(["007", 10, { formula: "B2*2", result: 20 }]);
    sheet.getCell("B2").font = { bold: true, color: { argb: "FF123456" } };
    sheet.getCell("B2").fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFFFFF00" },
    };
    sheet.getColumn(2).width = 24;
    await book.xlsx.writeFile(source);
    const original = fs.readFileSync(source);
    await app.evaluate(
      ({ dialog }, { source, target }) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [source],
        });
        dialog.showSaveDialog = async () => ({
          canceled: false,
          filePath: target,
        });
      },
      { source, target },
    );
    await page.getByRole("button", { name: "Прикрепить файл" }).click();
    await expect(page.locator(".as-composer")).toContainText("styled.xlsx");
    answer = {
      kind: "edit",
      reply: "Изменю цену, сохранив формулы и оформление.",
      edit: {
        file: "styled.xlsx",
        ops: [
          {
            op: "updateRows",
            rule: { type: "cond", field: "SKU", op: "eq", value: "007" },
            values: { Price: "12" },
          },
        ],
      },
    };
    await send("Измени цену товара 007 на 12 и сохрани формулы и оформление");
    const panel = () =>
      page.getByRole("region", { name: "Изменение файла: styled.xlsx" });
    await expect(panel()).toContainText("Формулы и оформление XLSX сохранены");
    await panel()
      .getByRole("button", { name: "Продолжить с этим результатом" })
      .click();
    await expect(page.locator(".as-composer")).toContainText("styled.xlsx");
    answer = {
      kind: "edit",
      reply: "Добавлю цену с НДС к подготовленной версии.",
      edit: {
        file: "styled.xlsx",
        ops: [
          { op: "compute", name: "VAT", expression: "ROUND([Price]*1.2,2)" },
        ],
      },
    };
    await send("К этой версии добавь цену с НДС 20%");
    await expect(panel()).toContainText("14.4");
    expect(seen.at(-1)!.messages.at(-1)!.content).toContain('revision="1"');
    await panel()
      .getByRole("button", { name: "Сохранить изменённый файл…" })
      .click();
    await expect(
      page.getByText("Сохранено: styled-final.xlsx", { exact: false }),
    ).toBeVisible();
    const saved = new ExcelJS.Workbook();
    await saved.xlsx.readFile(target);
    const result = saved.getWorksheet("Products")!;
    expect(String(result.getCell("B2").value)).toBe("12");
    expect(result.getCell("C2").formula).toBe("B2*2");
    expect(result.getCell("B2").font.bold).toBe(true);
    expect(result.getCell("B2").fill).toMatchObject({
      fgColor: { argb: "FFFFFF00" },
    });
    expect(result.getColumn(2).width).toBe(24);
    expect(String(result.getCell("D2").value)).toBe("14.4");
    expect(fs.readFileSync(source)).toEqual(original);
  } finally {
    fs.rmSync(files, { recursive: true, force: true });
  }
});

test("a response arriving after logout is discarded and cannot enter another user's history", async () => {
  await call("userCreate", { name: "Владелец", pin: "1234", role: "owner" });
  // Перезагрузка синхронизирует состояние авторизации интерфейса с main.
  await page.reload();
  await nav("AI-помощник");
  delayed = true;
  const pending = call("assistantChat", {
    message: "Моё личное сообщение",
    mode: "auto",
  }).then(
    () => "allowed",
    (e) => String(e),
  );
  await expect.poll(() => Boolean(release)).toBe(true);
  await call("logout");
  release!();
  expect(await pending).toMatch(
    /Требуется вход|сеанс завершён|Диалог изменился/,
  );
  await call("login", { name: "Владелец", pin: "1234" });
  expect((await call<ChatHistory>("assistantHistory")).messages).toHaveLength(
    0,
  );
});
