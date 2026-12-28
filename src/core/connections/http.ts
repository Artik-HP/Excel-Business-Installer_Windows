import { setTimeout as delay } from "node:timers/promises";
export type Transport = (url: string, init: RequestInit) => Promise<Response>;
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const OFFLINE =
  "Нет соединения с сервисом или превышено время ожидания. Проверьте интернет и прокси.";
/** Сколько ждать начала ответа и следующей порции данных. Общего предела нет: большой файл качается дольше. */
const WAIT_MS = 30_000;
/** Отправка: к ожиданию ответа добавляется время на тело запроса по каналу не быстрее 32 КБ/с. */
const UPLOAD_BYTES_PER_MS = 32;
const bodySize = (body: RequestInit["body"]): number =>
  typeof body === "string"
    ? Buffer.byteLength(body)
    : body instanceof ArrayBuffer || ArrayBuffer.isView(body)
      ? body.byteLength
      : body instanceof Blob
        ? body.size
        : 0;
export class ConnectionHttp {
  /** Запрос, которому принадлежит ответ: брошенное на середине тело освобождает соединение только через него. */
  private requests = new WeakMap<Response, AbortController>();
  constructor(
    private fetcher: Transport,
    private waitMs = WAIT_MS,
  ) {}
  async response(
    url: string,
    init: RequestInit = {},
    retry = true,
  ): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      // Таймер снимается с приходом ответа: чтение тела ждёт свои порции данных в bytes().
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        this.waitMs + Math.ceil(bodySize(init.body) / UPLOAD_BYTES_PER_MS),
      );
      try {
        response = await this.fetcher(url, {
          ...init,
          redirect: "manual",
          signal: controller.signal,
        });
      } catch {
        throw new Error(OFFLINE);
      } finally {
        clearTimeout(timer);
      }
      if (
        retry &&
        [429, 502, 503, 504].includes(response.status) &&
        attempt < 2
      ) {
        const seconds = Number(response.headers.get("retry-after"));
        await this.drop(response);
        await delay(
          Math.min(
            30000,
            Number.isFinite(seconds) && seconds > 0
              ? seconds * 1000
              : 1000 * 2 ** attempt,
          ),
        );
        continue;
      }
      this.requests.set(response, controller);
      return response;
    }
  }
  /** Ответ больше не нужен: закрыть и поток, и сам сетевой запрос. */
  private async drop(response: Response) {
    this.requests.get(response)?.abort();
    await response.body?.cancel().catch(() => undefined);
  }
  /**
   * Тело ответа целиком в памяти, но не больше `max` байт. Превышение — ошибка с понятным текстом (`tooLarge` называет
   * предел и что делать), а не молчаливая обрезка: тело при этом не дочитывается до конца.
   */
  async bytes(
    response: Response,
    max = 8 * 1024 * 1024,
    tooLarge = "Ответ сервиса превышает допустимый размер",
  ): Promise<Buffer> {
    if (!response.ok) {
      await this.drop(response);
      throw new ApiError(
        response.status,
        response.status === 401
          ? "Авторизация истекла: подключите учётную запись заново"
          : response.status === 403
            ? "Нет разрешения на ресурс: проверьте доступ и scopes"
            : response.status === 429
              ? "Превышен лимит API; повторите позже"
              : `Ошибка внешнего сервиса HTTP ${response.status}`,
      );
    }
    if (Number(response.headers.get("content-length")) > max) {
      await this.drop(response);
      throw new Error(tooLarge);
    }
    const reader = response.body?.getReader();
    if (!reader) return Buffer.alloc(0);
    const chunks: Buffer[] = [];
    let total = 0;
    let complete = false;
    try {
      for (;;) {
        const { done, value } = await this.next(reader);
        if (done) {
          complete = true;
          break;
        }
        total += value.length;
        if (total > max) throw new Error(tooLarge);
        chunks.push(Buffer.from(value));
      }
    } finally {
      if (!complete) this.requests.get(response)?.abort();
      await reader.cancel().catch(() => {});
    }
    return Buffer.concat(chunks);
  }
  /** Следующая порция тела; обрыв связи и молчание сервиса — одна понятная ошибка. */
  private async next(reader: ReadableStreamDefaultReader<Uint8Array>) {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(OFFLINE)), this.waitMs);
        }),
      ]);
    } catch {
      throw new Error(OFFLINE);
    } finally {
      clearTimeout(timer);
    }
  }
  async json(response: Response): Promise<unknown> {
    const bytes = await this.bytes(response);
    try {
      return JSON.parse(bytes.toString("utf8"));
    } catch {
      throw new Error("Сервис вернул некорректный JSON");
    }
  }
}
