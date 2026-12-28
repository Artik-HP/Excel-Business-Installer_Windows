/** Сетевой запрос main-процесса; тип повторяет нужную часть ClientRequest из Electron. */
type RedirectRequest = {
  setHeader(name: string, value: string): void;
  on(event: string, listener: (...args: never[]) => void): unknown;
  abort(): void;
  end(): unknown;
};
type RequestOptions = { url: string; method: "GET"; redirect: "manual"; credentials: "include" };
export type RedirectTransport = (url: string, init: RequestInit) => Promise<Response>;

/**
 * `net.fetch` Electron при `redirect: "manual"` не отдаёт ответ 3xx, а отклоняет запрос: «Redirect was cancelled».
 * Из-за этого не загружались установщик обновления (GitHub) и файлы OneDrive: оба сервиса отвечают перенаправлением.
 *
 * Обычные ответы идут через `send` (это `net.fetch`) без изменений. Только отклонённый так GET повторяется через `net.request`, который
 * сообщает адрес: вызывающий получает ответ 3xx с `location`, сам проверяет узел и решает, идти ли туда и с какими
 * заголовками. Переходить автоматически нельзя: запрос к OneDrive несёт токен, а у обновлений есть список узлов.
 */
export function withRedirects(
  send: RedirectTransport,
  request: (options: RequestOptions) => RedirectRequest,
): RedirectTransport {
  return async (url, init) => {
    try {
      return await send(url, init);
    } catch (error) {
      const refused = error instanceof Error && /redirect was cancelled/i.test(error.message);
      if (!refused || init.redirect !== "manual" || (init.method ?? "GET") !== "GET") throw error;
      return redirectOf(request, url, init);
    }
  };
}
function redirectOf(
  request: (options: RequestOptions) => RedirectRequest,
  url: string,
  init: RequestInit,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const { signal } = init;
    if (signal?.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const call = request({ url, method: "GET", redirect: "manual", credentials: "include" });
    new Headers(init.headers).forEach((value, name) => call.setHeader(name, value));
    const stop = () => {
      reject(new Error("aborted"));
      call.abort();
    };
    const done = (finish: () => void) => {
      signal?.removeEventListener("abort", stop);
      finish();
      call.abort();
    };
    signal?.addEventListener("abort", stop, { once: true });
    call.on("redirect", (status: number, _method: string, location: string) =>
      done(() => resolve(new Response(null, { status, headers: { location } }))),
    );
    call.on("response", () => done(() => reject(new Error("redirect expected"))));
    call.on("error", (error: Error) => reject(error));
    call.end();
  });
}
