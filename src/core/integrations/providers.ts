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

/** Ответ Bot API об ошибке: `description` — текст Telegram, `parameters.migrate_to_chat_id` — новый номер группы. */
export type TelegramReply = {
  ok?: boolean;
  description?: string;
  parameters?: { migrate_to_chat_id?: number | string };
};

/** Текст Telegram об ошибке для показа пользователю: без токена, в одну строку, не длиннее 160 знаков. */
export const telegramReason = (description: string | undefined): string =>
  (description ?? "")
    .replace(/\d{5,15}:[A-Za-z0-9_-]{30,60}/g, "…")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

/**
 * Объяснение отказа Telegram по описанию из ответа, а не только по коду: «403» бывает и когда пользователь ещё не нажал
 * Start у бота, и когда он заблокировал бота, и когда указан номер бота вместо номера чата, и когда бота нет в группе.
 * `bot` — « @имя» бота или пустая строка (не удалось узнать): имя помогает открыть именно того бота, чей токен сохранён.
 */
export function telegramFailure(status: number, reply: TelegramReply, bot: string): SendResult {
  const fail = (message: string): SendResult => ({ ok: false, message });
  const text = telegramReason(reply.description);
  const has = (pattern: RegExp) => pattern.test(text);
  if (status === 401 || status === 404) return fail("Telegram не принял токен бота");
  if (status === 429) return fail("Telegram просит писать реже: повторите позже");
  if (status === 400 || status === 403) {
    // Живой Telegram пишет «the bot can't send messages to the bot» (проверено 29.10.2026); в документации сторонних
    // библиотек встречается «to bots» — подходят обе записи.
    if (has(/can't send messages to (?:the )?bots?\b/i))
      return fail("Указан идентификатор бота, а не вашего чата: узнайте свой числовой идентификатор у @userinfobot (бот не может писать боту)");
    if (has(/can't initiate conversation/i))
      return fail(`Бот${bot} ещё не может вам писать: откройте его в Telegram и нажмите Start (или отправьте /start), затем повторите проверку`);
    if (has(/blocked by the user/i))
      return fail(`Вы заблокировали бота${bot} в Telegram: разблокируйте его и нажмите Start, затем повторите проверку`);
    if (has(/user is deactivated/i))
      return fail("Аккаунт получателя удалён или отключён: укажите другой идентификатор чата");
    if (has(/chat was deleted/i)) return fail("Группа удалена: укажите другой идентификатор чата");
    if (has(/kicked from|not a member of/i))
      return fail(`Бот${bot} не состоит в этой группе или канале: добавьте его и разрешите отправлять сообщения`);
    if (has(/not enough rights|have no rights|CHAT_WRITE_FORBIDDEN|administrator rights/i))
      return fail(`У бота${bot} нет права писать в этот чат: разрешите ему отправлять сообщения (в канале бот должен быть администратором)`);
    const moved = reply.parameters?.migrate_to_chat_id;
    if (has(/upgraded to a supergroup/i) && moved !== undefined)
      return fail(`Группа стала супергруппой: укажите её новый идентификатор ${moved}`);
    if (has(/chat not found/i))
      return fail("Чат не найден: напишите боту сообщение /start и проверьте идентификатор чата");
    if (has(/PEER_ID_INVALID|chat_id is empty|wrong (chat|user)[ _]id/i))
      return fail("Неверный идентификатор чата: возьмите число у @userinfobot (для канала — @имя_канала)");
    if (status === 403)
      return fail(
        text
          ? `Telegram запретил боту писать в этот чат: ${text}`
          : "Бот не может писать в этот чат: он заблокирован или не добавлен",
      );
  }
  return fail(text ? `Telegram ответил ошибкой ${status}: ${text}` : `Telegram ответил ошибкой ${status}`);
}

/** « @имя» бота по его токену (getMe) или пустая строка: подсказка об отказе называет бота, которого нужно открыть. */
async function botMention(fetchImpl: FetchLike, base: string, token: string): Promise<string> {
  try {
    const res = await httpPost(
      fetchImpl,
      `${base}/bot${token}/getMe`,
      { "content-type": "application/json" },
      "{}",
      5_000,
    );
    const info = JSON.parse(res.text) as { ok?: boolean; result?: { username?: string } };
    const name = info.ok ? info.result?.username : undefined;
    return name && /^[A-Za-z0-9_]{3,64}$/.test(name) ? ` @${name}` : "";
  } catch {
    return "";
  }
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
    let reply: TelegramReply = {};
    try {
      reply = JSON.parse(res.text) as typeof reply;
    } catch {
      /* ответ не JSON: ниже сработает разбор по коду */
    }
    if (res.status >= 200 && res.status < 300 && reply.ok)
      return { ok: true, message: "Сообщение отправлено в Telegram" };
    // Имя бота нужно только подсказке об отказе в чате: без него подсказка остаётся верной, просто короче.
    const bot =
      res.status === 400 || res.status === 403
        ? await botMention(fetchImpl, base, token)
        : "";
    return telegramFailure(res.status, reply, bot);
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
    '{"name":"smartMove","sources":{"mode":"only","stores":["<store names as the user wrote them>"]},"targets":{"mode":"all"},"filter":<rule>,"targetFilter":<rule>,"days":30,"quantity":{"mode":"all"},"keepMin":"2","targetStock":"10","maxAtTarget":"20","minBatch":"1","pack":"6","maxRecipients":3,"strategy":{"preset":"lowestSales"},"missingData":"deprioritize","receive":false} for a request to move or redistribute stock between MANY stores by conditions, with a distribution rule. Every field except name is optional; omit what the user did not say. sources/targets: {"mode":"all"} (default, also when the user names no store) | {"mode":"only"|"except","stores":[names]}. filter selects SOURCE rows, targetFilter selects allowed recipients; a rule is {"type":"cond","field":"<column>","op":"<op>","value":"<text>"} or {"type":"group","op":"and"|"or","not":false,"rules":[...]} (nesting allowed). ops: eq ne gt gte lt lte between(value,value2) contains notContains startsWith endsWith empty notEmpty in notIn; valueField compares with another column. Columns: Магазин, Артикул, Название, Категория, Бренд, Производитель, Поставщик, Остаток, Резерв, Свободно, В пути, Ожидается, Минимум, Максимум, Продажи (of the product in that store for the period), Скорость продаж, Приход (receipts for the period; EMPTY when there were none, which is different from 0), Расход, Последний приход, Последняя продажа, Дней без продаж, Дней с прихода, Закупка, Цена, Наценка %, Маржа %; for Excel tables any column name from the file. strategy: {"preset":P} with P = lowestSales (stores that sell THIS product least come first), highestSales, lowestStock, largestDeficit (needs targetStock), equal, proportionalSales, priority (needs storePriority:{"<store>":n}), percent (needs storePercent:{"<store>":n}), targetStock (needs targetStock), forecastDemand, turnover; or {"kind":"split","parts":[{"share":70,"strategy":{"preset":"lowestStock"}},{"share":30,"strategy":{"preset":"proportionalSales"}}]} (shares sum to 100); or {"kind":"ranked","keys":[{"metric":"sales","dir":"asc"},{"metric":"stock","dir":"asc"}]} (metrics: sales stock deficit demand turnover priority percent or {"field":"<column>"}). quantity: {"mode":"all"} (default) | {"mode":"fixed","qty":"3"} per source row | {"mode":"percent","percent":50}. Quantities are decimal strings; keepMin = stock to leave at each source, targetStock = fill recipients up to this level, maxAtTarget = recipient limit. missingData: deprioritize (default; unknown values are never turned into 0) | exclude | reject | zero. This only PREPARES a preview with a reason for every line; the user confirms separately and the program does the work. Never invent store names or columns.',
    '{"name":"explainSmartMove"} when the user asks why those stores/quantities were chosen; {"name":"undoSmartMove"} to undo the last smart transfer; {"name":"salesDecline","days":30,"store":"<store name>"} for stores/products whose sales fell compared with the previous period.',
    '{"name":"stockTransfer","from":"<source store name>","to":"<destination store name>","selection":{"kind":"all"}} for an explicit request to move ALL free physical stock; or selection {"kind":"search","query":"<literal product name/SKU part>","category":"<optional exact category>"}, {"kind":"category","category":"<exact category>"}, {"kind":"skus","skus":["<exact SKU>"]}. Optional quantity:"2.5" means this many units of EACH selected product; omit to move all free quantity of each selected product. Both store names and the requested selection must be explicit or resolved from conversation. If missing, ask; never assume a store or silently use all products. This prepares a preview only; sending requires a separate button/confirmation and receiving is a separate stock operation.',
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
): Promise<SendResult & { text: string; costUsd?: number; promptTokens?: number; completionTokens?: number }> {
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
        max_tokens: config.maxTokens ?? (config.model.startsWith("openai/gpt-6") ? 2048 : 900),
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
    let usage: { cost?: unknown; prompt_tokens?: unknown; completion_tokens?: unknown } = {};
    try {
      const data = JSON.parse(res.text) as {
          choices?: { message?: { content?: unknown } }[];
          usage?: typeof usage;
        };
      text = data.choices?.[0]?.message?.content;
      usage = data.usage ?? {};
    } catch {
      /* ниже: ответ не в ожидаемом виде */
    }
    if (typeof text !== "string" || !text.trim())
      return fail("Ответ модели не похож на ожидаемый");
    const safeNumber = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
    return { ok: true, message: "Модель ответила", text: text.slice(0, 4000), ...(safeNumber(usage.cost) ? { costUsd: usage.cost as number } : {}), ...(safeNumber(usage.prompt_tokens) ? { promptTokens: usage.prompt_tokens as number } : {}), ...(safeNumber(usage.completion_tokens) ? { completionTokens: usage.completion_tokens as number } : {}) };
  } catch (e) {
    return fail(networkMessage(e).replace("10 секунд", "30 секунд"));
  }
}
