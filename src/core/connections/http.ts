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
export class ConnectionHttp {
  constructor(private fetcher: Transport) {}
  async response(
    url: string,
    init: RequestInit = {},
    retry = true,
  ): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await this.fetcher(url, {
          ...init,
          redirect: "manual",
          signal: AbortSignal.timeout(30000),
        });
      } catch {
        throw new Error(
          "Нет соединения с сервисом или превышено время ожидания. Проверьте интернет и прокси.",
        );
      }
      if (
        retry &&
        [429, 502, 503, 504].includes(response.status) &&
        attempt < 2
      ) {
        const seconds = Number(response.headers.get("retry-after"));
        await response.body?.cancel();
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
      return response;
    }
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
      await response.body?.cancel();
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
      await response.body?.cancel();
      throw new Error(tooLarge);
    }
    const reader = response.body?.getReader();
    if (!reader) return Buffer.alloc(0);
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > max) throw new Error(tooLarge);
        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return Buffer.concat(chunks);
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
