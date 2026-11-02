import type { FetchLike } from "../integrations/http.js";

export class ConnectorHttpError extends Error {
  constructor(readonly code: "timeout" | "network" | "response" | "auth" | "rate" | "size", readonly status?: number) {
    super(({ timeout: "Сервер не ответил за 10 секунд", network: "Сервер недоступен: проверьте сеть и адрес", response: `Сервер отклонил запрос${status ? ` (${status})` : ""}`, auth: "Доступ отклонён: проверьте токен и разрешения", rate: "Достигнут лимит API. Повторите позже", size: "Ответ превышает 512 КБ. Сузьте выборку" })[code]);
  }
}
export async function connectorJson(fetchImpl: FetchLike, url: string, headers: Record<string, string>, body?: unknown): Promise<unknown> {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetchImpl(url, { method: body === undefined ? "GET" : "POST", headers: { accept: "application/json", "user-agent": "StoreFlow", ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: controller.signal, redirect: "manual" });
    if ([401, 403].includes(response.status)) throw new ConnectorHttpError("auth", response.status);
    if (response.status === 429) throw new ConnectorHttpError("rate", 429);
    if (response.status < 200 || response.status >= 300) throw new ConnectorHttpError("response", response.status);
    const reader = response.body?.getReader();
    if (!reader) throw new ConnectorHttpError("response");
    const buffers: Uint8Array[] = []; let size = 0;
    for (;;) {
      const next = await reader.read(); if (next.done) break;
      size += next.value.byteLength;
      if (size > 512 * 1024) { await reader.cancel().catch(() => undefined); throw new ConnectorHttpError("size"); }
      buffers.push(next.value);
    }
    try { return JSON.parse(Buffer.concat(buffers).toString("utf8")); }
    catch { throw new ConnectorHttpError("response"); }
  } catch (error) {
    if (error instanceof ConnectorHttpError) throw error;
    throw new ConnectorHttpError(controller.signal.aborted ? "timeout" : "network");
  } finally { clearTimeout(timer); }
}

/** Never expose connection strings, authorization headers or the configured token, including log lines. */
export function redactConnectorData(value: unknown, secret: string | null = null, depth = 0): unknown {
  if (depth > 8) return "[глубина ограничена]";
  if (typeof value === "string") {
    let result = value.slice(0, 12000);
    if (secret) result = result.split(secret).join("[скрыто]");
    return result.replace(/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^\s"<>]+/gi, "[строка соединения скрыта]").replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_=.-]+/gi, "[авторизация скрыта]").replace(/((?:api[_-]?key|token|password|secret)\s*[=:]\s*)[^\s,;]+/gi, "$1[скрыто]");
  }
  if (Array.isArray(value)) return value.slice(0, 100).map(v => redactConnectorData(v, secret, depth + 1));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).slice(0, 60).map(([key, val]) => [key, /secret|token|password|authorization|database.?url|connection.?string|private.?key/i.test(key) ? "[скрыто]" : redactConnectorData(val, secret, depth + 1)]));
  return value;
}
