// Исходящие запросы внешних сервисов: время ожидания, лимит ответа и отказ от перенаправлений
// (иначе заголовок с токеном мог бы уйти на другой адрес).
export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
    redirect: "manual";
  },
) => Promise<Response>;

export type HttpResult = { status: number; text: string };

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 64 * 1024;

async function readLimited(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      // Остаток ответа не нужен: читаем не больше лимита и закрываем поток.
      chunks.push(Buffer.from(value.subarray(0, value.byteLength - (size - max))));
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** POST с ограничениями; сетевые сбои превращаются в `HttpError` с понятным текстом без адреса. */
export async function httpPost(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: string,
  timeoutMs = TIMEOUT_MS,
  maxBytes = MAX_BYTES,
): Promise<HttpResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
      redirect: "manual",
    });
    return { status: res.status, text: await readLimited(res, maxBytes) };
  } catch (e) {
    throw new HttpError(controller.signal.aborted ? "timeout" : "network", e);
  } finally {
    clearTimeout(timer);
  }
}

export class HttpError extends Error {
  constructor(
    readonly kind: "timeout" | "network",
    cause: unknown,
  ) {
    // Текст исходной ошибки в сообщение не попадает: он может содержать адрес с токеном.
    super(kind === "timeout" ? "timeout" : "network", { cause });
  }
}

/** Понятное пользователю описание сбоя соединения. */
export function networkMessage(e: unknown): string {
  if (e instanceof HttpError && e.kind === "timeout")
    return "Сервер не ответил за 10 секунд";
  return "Не удалось связаться с сервером: проверьте интернет и адрес";
}
