import {
  webhookUrlProblem,
  type ExternalMessage,
  type NotifyLevel,
  type SendResult,
  type TelegramConfig,
  type WebhookConfig,
} from "../../shared/integrations.js";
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

export function formatText(message: ExternalMessage): string {
  const head = `${MARK[message.level]} ${message.title}`.trim();
  return (message.body ? `${head}\n${message.body}` : head).slice(0, 4000);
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
