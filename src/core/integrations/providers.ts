import {
  webhookUrlProblem,
  type ExternalMessage,
  type LlmConfig,
  type NotifyLevel,
  type SendResult,
  type TelegramConfig,
  type WebhookConfig,
} from "../../shared/integrations.js";
import { fitText } from "../../shared/text-fit.js";
import { httpPost, networkMessage, type FetchLike } from "./http.js";

// Отправка во внешние сервисы. Каждая функция получает уже расшифрованный секрет и возвращает
// результат, а не бросает ошибку: сбой внешнего сервиса не должен ронять работу программы.
export const TELEGRAM_API = "https://api.telegram.org";
const MARK: Record<NotifyLevel, string> = {
  info: "ℹ️",
  warn: "⚠️",
  error: "⛔",
};

/** Токен бота выдаёт @BotFather: «число:буквы-цифры». */
export const telegramTokenOk = (token: string) =>
  /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(token);
/** Значение заголовка веб-хука: печатные символы без переводов строки. */
export const headerValueOk = (value: string) =>
  /^[\x20-\x7e]{1,500}$/.test(value);

/** Telegram принимает до 4096 знаков в сообщении; берём с запасом. */
export const TELEGRAM_TEXT_LIMIT = 4000;
const CUT_NOTE = "\n…(сообщение сокращено)";
/** Текст не длиннее предела Telegram; более длинный заканчивается пометкой «сообщение сокращено», а не обрезается молча. */
export const fitTelegramText = (text: string): string =>
  fitText(text, TELEGRAM_TEXT_LIMIT, CUT_NOTE);

export function formatText(message: ExternalMessage): string {
  const head = `${MARK[message.level]} ${message.title}`.trim();
  return fitTelegramText(message.body ? `${head}\n${message.body}` : head);
}

export async function sendTelegram(
  fetchImpl: FetchLike,
  base: string,
  token: string,
  config: TelegramConfig,
  message: ExternalMessage,
): Promise<SendResult> {
  if (!config.chatId)
    return { ok: false, message: "Не указан идентификатор чата" };
  try {
    const res = await httpPost(
      fetchImpl,
      `${base}/bot${token}/sendMessage`,
      { "content-type": "application/json" },
      JSON.stringify({
        chat_id: config.chatId,
        text: formatText(message),
        disable_web_page_preview: true,
      }),
    );
    let reply: { ok?: boolean; description?: string } = {};
    try {
      reply = JSON.parse(res.text) as typeof reply;
    } catch {
      /* ответ не JSON: ниже сработает разбор по коду */
    }
    if (res.status >= 200 && res.status < 300 && reply.ok)
      return { ok: true, message: "Сообщение отправлено в Telegram" };
    if (res.status === 401 || res.status === 404)
      return { ok: false, message: "Telegram не принял токен бота" };
    if (res.status === 400 && /chat not found/i.test(reply.description ?? ""))
      return {
        ok: false,
        message:
          "Чат не найден: напишите боту сообщение /start и проверьте идентификатор чата",
      };
    if (res.status === 403)
      return {
        ok: false,
        message: "Бот не может писать в этот чат: он заблокирован или не добавлен",
      };
    if (res.status === 429)
      return { ok: false, message: "Telegram просит писать реже: повторите позже" };
    return { ok: false, message: `Telegram ответил ошибкой ${res.status}` };
  } catch (e) {
    return { ok: false, message: networkMessage(e) };
  }
}

export async function sendWebhook(
  fetchImpl: FetchLike,
  secret: string | null,
  config: WebhookConfig,
  message: ExternalMessage,
  now: Date,
): Promise<SendResult> {
  if (!config.url) return { ok: false, message: "Не указан адрес" };
  const problem = webhookUrlProblem(config.url);
  if (problem) return { ok: false, message: problem };
  const headers: Record<string, string> = {
    "content-type": "application/json; charset=utf-8",
    "user-agent": "StoreFlow",
  };
  if (secret) headers[config.headerName] = secret;
  try {
    const res = await httpPost(
      fetchImpl,
      config.url,
      headers,
      JSON.stringify({
        source: "StoreFlow",
        level: message.level,
        title: message.title,
        body: message.body,
        time: now.toISOString(),
      }),
    );
    if (res.status >= 200 && res.status < 300)
      return { ok: true, message: `Сервер принял сообщение (${res.status})` };
    if (res.status >= 300 && res.status < 400)
      return {
        ok: false,
        message: "Сервер перенаправляет запрос на другой адрес: укажите конечный адрес",
      };
    if (res.status === 401 || res.status === 403)
      return { ok: false, message: "Сервер отклонил токен или доступ" };
    return { ok: false, message: `Сервер ответил ошибкой ${res.status}` };
  } catch (e) {
    return { ok: false, message: networkMessage(e) };
  }
}

// ---------- внешняя модель для помощника ----------
const LLM_TIMEOUT_MS = 30_000;
/** Инструкция модели: ответить одним JSON-объектом из фиксированного набора; данных программы в ней нет. */
export const llmSystemPrompt = (today: string) =>
  [
    "You convert a request about a small retail business into ONE JSON object. Reply with the JSON object only, no prose, no code fences.",
    `Today is ${today}. Use these shapes (omit optional fields you cannot fill; names are copied from the request as the user wrote them):`,
    '{"name":"findProduct","query":"<literal part of product name, SKU or barcode, not a wildcard>","store":"<optional store name>"}',
    '{"name":"lowStock","threshold":<whole number of units or null for "at or below the product minimum">,"inclusive":<true if "at most", false if "less than">,"store":"<store name>"}',
    '{"name":"deadStock","days":<days without sales>,"store":"<store name>"}',
    '{"name":"salesReport","days":<last N days>,"store":"<store name>"}',
    '{"name":"topProducts","days":<last N days>,"metric":"revenue"|"profit"|"qty","limit":<how many>,"store":"<store name>"}',
    '{"name":"reorder","coverDays":<days of sales to cover>,"store":"<store name>","supplier":"<supplier name>"}',
    '{"name":"costIncrease","days":<last N days>,"supplier":"<supplier name>"}',
    '{"name":"stockValue","store":"<store name>"}',
    '{"name":"summary","days":<last N days>,"store":"<store name>"}',
    '{"name":"mergeFiles","count":<number of files>}',
    '{"name":"comparePricelists"}',
    '{"name":"transferByCategory","category":"<category name>"}',
    'If the request matches none of these, reply {"name":"unknown"}.',
  ].join("\n");

/** Запрос к OpenAI-совместимому серверу; возвращает текст ответа модели (его проверяет помощник). */
export async function askModel(
  fetchImpl: FetchLike,
  secret: string | null,
  config: LlmConfig,
  query: string,
  today: string,
): Promise<SendResult & { text: string }> {
  const fail = (message: string) => ({ ok: false, message, text: "" });
  if (!config.baseUrl) return fail("Не указан адрес сервера модели");
  const problem = webhookUrlProblem(config.baseUrl);
  if (problem) return fail(problem);
  if (!config.model) return fail("Не указано имя модели");
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(
    new URL(config.baseUrl).hostname,
  );
  if (!secret && !loopback) return fail("Не задан ключ API");
  const headers: Record<string, string> = {
    "content-type": "application/json; charset=utf-8",
    "user-agent": "StoreFlow",
  };
  if (secret) headers.authorization = `Bearer ${secret}`;
  try {
    const res = await httpPost(
      fetchImpl,
      `${config.baseUrl.replace(/\/+$/, "")}/chat/completions`,
      headers,
      JSON.stringify({
        model: config.model,
        ...(config.model.startsWith("openai/gpt-6") ? { reasoning: { effort: "low" } } : { temperature: 0 }),
        max_tokens: config.model.startsWith("openai/gpt-6") ? 2048 : 300,
        messages: [
          { role: "system", content: llmSystemPrompt(today) },
          { role: "user", content: query },
        ],
      }),
      LLM_TIMEOUT_MS,
    );
    if (res.status === 401 || res.status === 403)
      return fail("Сервер модели отклонил ключ или доступ");
    if (res.status === 404)
      return fail("Адрес сервера или имя модели указаны неверно");
    if (res.status === 429)
      return fail("Слишком много запросов к модели: повторите позже");
    if (res.status >= 300) return fail(`Сервер модели ответил ошибкой ${res.status}`);
    let text: unknown;
    try {
      text = (
        JSON.parse(res.text) as {
          choices?: { message?: { content?: unknown } }[];
        }
      ).choices?.[0]?.message?.content;
    } catch {
      /* ниже: ответ не в ожидаемом виде */
    }
    if (typeof text !== "string" || !text.trim())
      return fail("Ответ модели не похож на ожидаемый");
    return { ok: true, message: "Модель ответила", text: text.slice(0, 4000) };
  } catch (e) {
    return fail(networkMessage(e).replace("10 секунд", "30 секунд"));
  }
}
