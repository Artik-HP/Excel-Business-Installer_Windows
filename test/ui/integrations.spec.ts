import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { selectAssistantPane, useNarrowAssistantWindow } from "./assistant-panes";
import type { AddressInfo } from "node:net";

// Внешние сервисы в реальном окне: токены шифруются и не возвращаются в окно, Telegram и веб-хук
// получают сообщения (вместо настоящих серверов — локальный), шаг сценария и дублирование
// уведомлений. Адрес Telegram подменяется переменной STOREFLOW_TELEGRAM_API, которая действует
// только вместе с STOREFLOW_TEST_DATA.
const TOKEN = "123456789:AAH-secret_token_value_0123456789abc";
const SECRET = "super-secret-123";

type Seen = {
  method?: string;
  url?: string;
  headers: http.IncomingHttpHeaders;
  body: string;
};
let app: ElectronApplication;
let page: Page;
let dir: string;
let server: http.Server;
let seen: Seen[];
let base: string;
let inbound: {
  update_id: number;
  message?: { chat: { id: number }; text: string };
  callback_query?: {
    id: string;
    message: { chat: { id: number } };
    data: string;
  };
}[] = [];
/** Что отвечает «модель» на запрос помощника и с каким статусом. */
let modelReply = "{}";
let modelStatus = 200;
/** Если задан, «Telegram» отвечает на отправку сообщения отказом 403 с таким описанием. */
let telegramRefusal = "";
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-ig-"));
  seen = [];
  inbound = [];
  modelReply = "{}";
  modelStatus = 200;
  telegramRefusal = "";
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      });
      if (req.url?.endsWith("/chat/completions")) {
        res.writeHead(modelStatus, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: modelReply } }],
          }),
        );
      } else if (req.url?.endsWith("/getUpdates")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            result: inbound.filter(
              (u) => u.update_id >= (JSON.parse(body).offset ?? 0),
            ),
          }),
        );
      } else if (req.url?.endsWith("/answerCallbackQuery")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, result: true }));
      } else if (req.url?.endsWith("/getMe")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, result: { username: "store_flow_bot" } }));
      } else if (req.url?.includes("/sendMessage") && telegramRefusal) {
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, error_code: 403, description: telegramRefusal }));
      } else if (req.url?.includes("/sendMessage")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, result: {} }));
      } else {
        res.writeHead(204);
        res.end();
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    ),
    STOREFLOW_TEST_DATA: dir,
    STOREFLOW_TEST_FAST_POLL: "1",
    STOREFLOW_TELEGRAM_API: base,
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
  const encryption = await app.evaluate(({ safeStorage }) =>
    safeStorage.isEncryptionAvailable(),
  );
  test.skip(
    !encryption,
    "На этом компьютере нет шифрования Windows (safeStorage)",
  );
});
test.afterEach(async () => {
  await app?.close();
  await new Promise<void>((r) => {
    server?.closeAllConnections();
    server?.close(() => r());
  });
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

const nav = (name: string) =>
  page.locator("nav").getByRole("button", { name, exact: true }).click();
const call = <T>(action: string, input: unknown) =>
  page.evaluate(([a, i]) => window.storeflow.call<T>(a as never, i), [
    action,
    input,
  ] as const);
const card = (name: string) => page.getByRole("region", { name });
const file = () => path.join(dir, "integrations.json");

test("webhook: the token is encrypted and never comes back, the test reaches the server", async () => {
  await nav("Интеграции");
  const hook = card("Веб-хук (REST)");
  await expect(hook).toBeVisible();
  await hook.getByLabel("Адрес (URL)").fill(`${base}/hook`);
  await hook.getByLabel("Заголовок с токеном").fill("X-Token");
  await hook.getByLabel("Токен (значение заголовка)").fill(SECRET);
  await hook
    .getByRole("button", { name: "Сохранить токен: Веб-хук (REST)" })
    .click();
  await expect(
    hook.getByText("Токен сохранён", { exact: false }).first(),
  ).toBeVisible();
  // поле токена снова пустое
  await expect(hook.getByLabel("Токен (значение заголовка)")).toHaveValue("");
  await hook.getByLabel("Включить").check();
  await hook
    .getByRole("button", { name: "Сохранить настройки: Веб-хук (REST)" })
    .click();
  await expect(hook.getByText("Настройки сохранены")).toBeVisible();

  await hook
    .getByRole("button", { name: "Отправить тест: Веб-хук (REST)" })
    .click();
  await expect(hook.getByText("Сервер принял сообщение (204)")).toBeVisible();
  expect(seen).toHaveLength(1);
  expect(seen[0].method).toBe("POST");
  expect(seen[0].url).toBe("/hook");
  expect(seen[0].headers["x-token"]).toBe(SECRET);
  expect(JSON.parse(seen[0].body)).toMatchObject({
    source: "StoreFlow",
    level: "info",
    title: "StoreFlow",
  });
  // последняя проверка запомнена и видна после возвращения в раздел
  await nav("Автоматизация");
  await nav("Интеграции");
  await expect(
    card("Веб-хук (REST)").getByText("Последняя проверка", { exact: false }),
  ).toContainText("Сервер принял сообщение");

  // на диске токена нет, окно его получить не может
  const raw = fs.readFileSync(file(), "utf8");
  expect(raw).not.toContain(SECRET);
  expect(raw).toContain("X-Token");
  const list = await call<{ items: { id: string; secret: boolean }[] }>(
    "integrations",
    {},
  );
  expect(JSON.stringify(list)).not.toContain(SECRET);
  expect(list.items.find((i) => i.id === "webhook")?.secret).toBe(true);

  await hook
    .getByRole("button", { name: "Удалить токен: Веб-хук (REST)" })
    .click();
  await expect(hook.getByText("Токен не задан").first()).toBeVisible();
});

test("webhook: an insecure address is refused with a clear message", async () => {
  await nav("Интеграции");
  const hook = card("Веб-хук (REST)");
  await hook.getByLabel("Адрес (URL)").fill("http://example.com/hook");
  await hook
    .getByRole("button", { name: "Сохранить настройки: Веб-хук (REST)" })
    .click();
  await expect(hook.getByRole("alert")).toContainText("https://");
  // пока настройки не сохранены, проверку связи запустить нельзя
  await expect(
    hook.getByRole("button", { name: "Отправить тест: Веб-хук (REST)" }),
  ).toBeDisabled();
  expect(seen).toHaveLength(0);
});

test("telegram: wrong token format is explained, the message goes to the right chat", async () => {
  await nav("Интеграции");
  const tg = card("Telegram-уведомления");
  await tg.getByLabel("Токен бота").fill("не токен");
  await tg
    .getByRole("button", { name: "Сохранить токен: Telegram-уведомления" })
    .click();
  await expect(tg.getByRole("alert")).toContainText("BotFather");
  await tg.getByLabel("Токен бота").fill(TOKEN);
  await tg
    .getByRole("button", { name: "Сохранить токен: Telegram-уведомления" })
    .click();
  await expect(
    tg.getByText("Токен сохранён", { exact: false }).first(),
  ).toBeVisible();
  await tg.getByLabel("Идентификатор чата").fill("42");
  await tg
    .getByRole("button", { name: "Сохранить настройки: Telegram-уведомления" })
    .click();
  await expect(tg.getByText("Настройки сохранены")).toBeVisible();

  await tg
    .getByRole("button", { name: "Отправить тест: Telegram-уведомления" })
    .click();
  await expect(tg.getByText("Сообщение отправлено в Telegram")).toBeVisible();
  expect(seen).toHaveLength(1);
  expect(seen[0].url).toBe(`/bot${TOKEN}/sendMessage`);
  expect(JSON.parse(seen[0].body)).toMatchObject({ chat_id: "42" });
  expect(fs.readFileSync(file(), "utf8")).not.toContain("AAH-secret");
});

test("the result of «Send a test» is shown in the interface language, not in Russian", async () => {
  await call("integrationSecretSet", { id: "telegram", value: TOKEN });
  await call("integrationSave", {
    id: "telegram",
    enabled: true,
    config: { chatId: "42", mirror: false, minLevel: "warn" },
  });
  await nav("Настройки");
  await page.getByLabel(/^(Язык|Language|Мова)$/).first().selectOption("en");
  await expect
    .poll(() => page.evaluate(() => document.documentElement.lang))
    .toBe("en");
  await page.locator("nav").getByRole("button", { name: /^Integrations$/ }).click();
  const tg = card("Telegram notifications");
  await tg
    .getByRole("button", { name: "Send a test: Telegram notifications" })
    .click();
  await expect(tg.getByText("The message was sent to Telegram")).toBeVisible();
  await expect(tg.getByText("Сообщение отправлено в Telegram")).toHaveCount(0);
  expect(seen.filter((s) => s.url?.endsWith("/sendMessage"))).toHaveLength(1);
});

test("telegram: a refusal says why and names the bot to open, in Russian and in English", async () => {
  telegramRefusal = "Forbidden: bot can't initiate conversation with a user";
  await call("integrationSecretSet", { id: "telegram", value: TOKEN });
  await call("integrationSave", {
    id: "telegram",
    enabled: true,
    config: { chatId: "42", mirror: false, minLevel: "warn" },
  });
  await nav("Интеграции");
  const tg = card("Telegram-уведомления");
  await tg.getByRole("button", { name: "Отправить тест: Telegram-уведомления" }).click();
  await expect(
    tg.getByText("Бот @store_flow_bot ещё не может вам писать: откройте его в Telegram и нажмите Start", { exact: false }),
  ).toBeVisible();
  // прежней фразы на любой отказ больше нет, а токен в окне не показывается
  await expect(tg.getByText("он заблокирован или не добавлен")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("AAH-secret");
  expect(seen.map((s) => s.url)).toEqual([`/bot${TOKEN}/sendMessage`, `/bot${TOKEN}/getMe`]);
  // дословный ответ живого Telegram, когда в «Идентификаторе чата» стоит номер самого бота (проверено 29.10.2026)
  telegramRefusal = "Forbidden: the bot can't send messages to the bot";
  await tg.getByRole("button", { name: "Отправить тест: Telegram-уведомления" }).click();
  await expect(
    tg.getByText("Указан идентификатор бота, а не вашего чата: узнайте свой числовой идентификатор у @userinfobot", { exact: false }),
  ).toBeVisible();
  await nav("Настройки");
  await page.getByLabel(/^(Язык|Language|Мова)$/).first().selectOption("en");
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("en");
  await page.locator("nav").getByRole("button", { name: /^Integrations$/ }).click();
  const en = card("Telegram notifications");
  const sendTest = () => en.getByRole("button", { name: "Send a test: Telegram notifications" }).click();
  // сейчас «Telegram» отвечает номером бота (последний шаг выше), затем — прежним отказом «не нажат Start»
  await sendTest();
  await expect(
    en.getByText("A bot ID is specified, not your chat: get your numeric ID from @userinfobot", { exact: false }),
  ).toBeVisible();
  telegramRefusal = "Forbidden: bot can't initiate conversation with a user";
  await sendTest();
  await expect(
    en.getByText("The bot @store_flow_bot cannot message you yet: open it in Telegram and press Start", { exact: false }),
  ).toBeVisible();
});

test("a workflow step sends a message and important notifications are mirrored to Telegram", async () => {
  // Telegram: включён, дублирует важные уведомления; веб-хук: принимает сообщение шага.
  await call("integrationSecretSet", { id: "telegram", value: TOKEN });
  await call("integrationSave", {
    id: "telegram",
    enabled: true,
    config: { chatId: "7", mirror: true, minLevel: "warn" },
  });
  await call("integrationSave", {
    id: "webhook",
    enabled: true,
    config: {
      url: `${base}/hook`,
      headerName: "Authorization",
      mirror: false,
      minLevel: "warn",
    },
  });

  await nav("Автоматизация");
  await page.getByRole("button", { name: "Создать сценарий" }).click();
  const editor = page.getByRole("dialog", { name: "Новый сценарий" });
  await editor.getByLabel("Название", { exact: true }).fill("Отправка");
  await editor.getByLabel("Добавить шаг").selectOption("send");
  const step = editor.getByRole("group", {
    name: "1. Отправить во внешний сервис",
  });
  await step.getByLabel("Куда отправить").selectOption("webhook");
  await step
    .getByLabel("Текст уведомления")
    .fill("Привет из сценария {workflow}");
  await editor.getByLabel("Добавить шаг").selectOption("notify");
  const note = editor.getByRole("group", { name: "2. Уведомление" });
  await note.getByLabel("Текст уведомления").fill("Важное событие");
  await note.getByLabel("Важность").selectOption("warn");
  await editor.getByRole("button", { name: "Сохранить сценарий" }).click();
  await page.getByRole("button", { name: "Запустить: Отправка" }).click();
  await expect(page.getByRole("row", { name: /Отправка/ })).toContainText(
    "выполнен",
    {
      timeout: 20_000,
    },
  );

  await expect
    .poll(() => seen.filter((s) => s.url === "/hook").length, {
      timeout: 15_000,
    })
    .toBe(1);
  const hook = seen.find((s) => s.url === "/hook")!;
  expect(JSON.parse(hook.body)).toMatchObject({
    source: "StoreFlow",
    level: "info",
    title: "Отправка",
    body: "Привет из сценария Отправка",
  });
  // важное уведомление шага «Уведомление» продублировано в Telegram, обычное — нет
  await expect
    .poll(() => seen.filter((s) => s.url?.endsWith("/sendMessage")).length, {
      timeout: 15_000,
    })
    .toBe(1);
  const tg = seen.find((s) => s.url?.endsWith("/sendMessage"))!;
  expect(JSON.parse(tg.body)).toMatchObject({
    chat_id: "7",
    text: "⚠️ Отправка\nВажное событие",
  });
  expect(seen).toHaveLength(2);
});

test("integrations: a failing service is reported in the journal and the program keeps working", async () => {
  await call("integrationSave", {
    id: "webhook",
    enabled: true,
    config: {
      url: "http://127.0.0.1:9/hook",
      headerName: "Authorization",
      mirror: false,
      minLevel: "warn",
    },
  });
  await nav("Автоматизация");
  await page.getByRole("button", { name: "Создать сценарий" }).click();
  const editor = page.getByRole("dialog", { name: "Новый сценарий" });
  await editor
    .getByLabel("Название", { exact: true })
    .fill("Недоступный сервис");
  await editor.getByLabel("Добавить шаг").selectOption("send");
  const send = editor.getByRole("group", {
    name: "1. Отправить во внешний сервис",
  });
  await send.getByLabel("Куда отправить").selectOption("webhook");
  await send.getByLabel("Текст уведомления").fill("Тест");
  await editor.getByRole("button", { name: "Сохранить сценарий" }).click();
  await page
    .getByRole("button", { name: "Запустить: Недоступный сервис" })
    .click();
  const row = page.getByRole("row", { name: /Недоступный сервис/ });
  await expect(row).toContainText("ошибка", { timeout: 20_000 });
  await row
    .getByRole("button", { name: "Подробнее: Недоступный сервис" })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Недоступный сервис" }),
  ).toContainText("Не удалось связаться с сервером");
});

test("integrations speak English", async () => {
  await call("settings", {
    language: "en",
    theme: "light",
    currency: "UAH",
    autoBackup: "off",
  });
  await page.reload();
  await nav("Integrations");
  await expect(
    page.getByRole("heading", { name: "Integrations", exact: true }),
  ).toBeVisible();
  await expect(card("Telegram notifications")).toBeVisible();
  await expect(card("Webhook (REST)")).toBeVisible();
  await expect(
    page.getByText("Other systems: how to connect today"),
  ).toBeVisible();
  await expect(
    card("Webhook (REST)").getByRole("button", {
      name: "Send a test: Webhook (REST)",
    }),
  ).toBeVisible();
});

test("model: a key is stored encrypted, a test reaches the server, the assistant uses it only when asked", async () => {
  const key = "sk-test-key-123456";
  await nav("Интеграции");
  const card = page.getByRole("region", {
    name: "Внешняя модель для помощника",
  });
  await card
    .getByLabel("Адрес сервера (до /chat/completions)")
    .fill(`${base}/v1`);
  await card.getByLabel("Имя модели").fill("test-model");
  await card
    .getByLabel("Ключ API (для сервера на этом компьютере не нужен)")
    .fill(key);
  await card
    .getByRole("button", {
      name: "Сохранить токен: Внешняя модель для помощника",
    })
    .click();
  await expect(
    card.getByText("Токен сохранён", { exact: false }).first(),
  ).toBeVisible();
  await card.getByLabel("Включить").check();
  await card
    .getByRole("button", {
      name: "Сохранить настройки: Внешняя модель для помощника",
    })
    .click();
  await expect(card.getByText("Настройки сохранены")).toBeVisible();
  await card
    .getByRole("button", {
      name: "Отправить тест: Внешняя модель для помощника",
    })
    .click();
  await expect(card.getByText("Модель ответила")).toBeVisible();
  await expect(card.getByRole("list", { name: "Этапы проверки" })).toContainText("Ответ сервиса · пройден");
  expect(seen).toHaveLength(1);
  expect(seen[0].url).toBe("/v1/chat/completions");
  expect(seen[0].headers.authorization).toBe(`Bearer ${key}`);
  expect(fs.readFileSync(file(), "utf8")).not.toContain(key);
  expect(JSON.stringify(await call("integrations", {}))).not.toContain(key);
  // у модели нет настроек «дублировать уведомления»
  await expect(
    card.getByLabel("Дублировать уведомления автоматизации"),
  ).toHaveCount(0);

  // страница помощника: переключатель появился, без него запрос модели не уходит
  seen.length = 0;
  modelReply = '{"name":"lowStock","threshold":5,"inclusive":false}';
  await nav("AI-помощник");
  await useNarrowAssistantWindow(app);
  await page.getByLabel("Режим помощника").selectOption("plan");
  await page.getByLabel("Что нужно сделать").fill("Покажи что-нибудь ненужное");
  await page.getByRole("button", { name: "Составить план" }).click();
  await expect(
    page.getByRole("heading", { name: "Запрос не понят" }),
  ).toBeVisible();
  expect(seen).toHaveLength(0);
  await selectAssistantPane(page, "chat");
  await page.getByLabel("Разобрать запрос внешней моделью").check();
  await page.getByRole("button", { name: "Составить план" }).click();
  const plan = page.getByRole("region", { name: "План", exact: true });
  await expect(
    plan.getByRole("heading", { name: "Товары с малым остатком" }),
  ).toBeVisible();
  await expect(plan.getByText("Разобрано внешней моделью")).toBeVisible();
  // на сервер ушёл только текст запроса
  expect(seen).toHaveLength(1);
  const body = JSON.parse(seen[0].body) as {
    messages: { role: string; content: string }[];
  };
  expect(body.messages[1]).toEqual({
    role: "user",
    content: "Покажи что-нибудь ненужное",
  });
  expect(JSON.stringify(body)).not.toContain(key);

  // сервер недоступен: запрос всё равно разобран локальными правилами, причина показана
  modelStatus = 500;
  await selectAssistantPane(page, "chat");
  await page.getByLabel("Что нужно сделать").fill("Остатки меньше пяти");
  await page.getByRole("button", { name: "Составить план" }).click();
  await expect(
    plan.getByText("Внешняя модель недоступна", { exact: false }),
  ).toBeVisible();
  await expect(plan.getByText("Разобрано локальными правилами")).toBeVisible();
});

test("model: without a connected model the assistant says where to add one", async () => {
  await nav("AI-помощник");
  await expect(
    page.getByText("Внешняя модель не подключена", { exact: false }),
  ).toBeVisible();
  await expect(page.getByLabel("Разобрать запрос внешней моделью")).toHaveCount(
    0,
  );
});

test("Telegram incoming commands reach real core reports and inline buttons through a local API", async () => {
  await call("integrationSecretSet", { id: "telegram", value: TOKEN });
  await call("integrationSave", {
    id: "telegram",
    enabled: true,
    config: { chatId: "1234", mirror: false, minLevel: "warn" },
  });
  await nav("Интеграции");
  const telegram = card("Telegram-уведомления");
  await telegram
    .getByLabel("Принимать команды Telegram", { exact: true })
    .check();
  await telegram
    .getByRole("button", {
      name: "Сохранить настройки: Telegram-уведомления",
      exact: true,
    })
    .click();
  await expect(
    telegram.getByText("Настройки сохранены", { exact: true }),
  ).toBeVisible();
  inbound = [
    { update_id: 1, message: { chat: { id: 999 }, text: "/report" } },
    { update_id: 2, message: { chat: { id: 1234 }, text: "/report" } },
    {
      update_id: 3,
      callback_query: {
        id: "callback-1",
        message: { chat: { id: 1234 } },
        data: "sf:orders",
      },
    },
  ];
  await expect
    .poll(() => seen.filter((r) => r.url?.endsWith("/sendMessage")).length, {
      timeout: 15000,
    })
    .toBe(2);
  const messages = seen
    .filter((r) => r.url?.endsWith("/sendMessage"))
    .map((r) => JSON.parse(r.body));
  expect(messages.every((m) => m.chat_id === "1234")).toBe(true);
  expect(messages[0].text).toContain("Сводка продаж за всё время");
  expect(messages[1].text).toContain("Открытых заказов нет");
  expect(messages[0].reply_markup.inline_keyboard[0][0].callback_data).toBe(
    "sf:report",
  );
  await expect
    .poll(() => seen.some((r) => r.url?.endsWith("/answerCallbackQuery")))
    .toBe(true);
  expect(fs.readFileSync(file(), "utf8")).not.toContain(TOKEN);
});
