import type { LlmConfig, LlmModel } from "../../shared/integrations.js";
import type { FetchLike } from "./http.js";

export async function modelCatalog(fetchImpl: FetchLike, secret: string | null, config: LlmConfig): Promise<LlmModel[]> {
  if (!config.baseUrl) throw new Error("Укажите адрес API модели");
  const url = new URL(config.baseUrl);
  if (url.username || url.password || url.search || url.hash || !(url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) throw new Error("Проверьте адрес API модели");
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 10000);
  try {
    const response = await fetchImpl(`${config.baseUrl.replace(/\/+$/, "")}/models`, { method: "GET", headers: { accept: "application/json", ...(secret ? { authorization: `Bearer ${secret}` } : {}) }, signal: abort.signal, redirect: "manual" });
    if (response.status >= 300 || response.status < 200) throw new Error(`API моделей отклонил запрос (${response.status})`);
    const reader = response.body?.getReader(); if (!reader) throw new Error("API моделей вернул пустой ответ");
    const chunks: Uint8Array[] = []; let bytes = 0;
    for (;;) { const part = await reader.read(); if (part.done) break; bytes += part.value.byteLength; if (bytes > 8 * 1024 * 1024) { await reader.cancel(); throw new Error("Каталог моделей превышает 8 МБ"); } chunks.push(part.value); }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { data?: unknown };
    if (!Array.isArray(body.data)) throw new Error("API моделей не вернул список data");
    const price = (value: unknown) => { const number = typeof value === "string" || typeof value === "number" ? Number(value) : NaN; return Number.isFinite(number) && number >= 0 ? number : null; };
    return body.data.slice(0, 2000).flatMap(value => {
      if (!value || typeof value !== "object") return [];
      const row = value as Record<string, unknown>, pricing = (row.pricing ?? {}) as Record<string, unknown>;
      if (typeof row.id !== "string" || !row.id || row.id.length > 100) return [];
      return [{ id: row.id, name: typeof row.name === "string" ? row.name.slice(0, 200) : row.id, contextLength: typeof row.context_length === "number" && Number.isSafeInteger(row.context_length) && row.context_length > 0 ? row.context_length : null, promptUsdPerToken: price(pricing.prompt), completionUsdPerToken: price(pricing.completion) }];
    });
  } catch (error) {
    if (abort.signal.aborted) throw new Error("API моделей не ответил за 10 секунд");
    if (error instanceof SyntaxError) throw new Error("API моделей вернул некорректный JSON");
    if (error instanceof Error && /^(?:API моделей (?:отклонил запрос \(\d+\)|вернул пустой ответ|не вернул список data)|Каталог моделей превышает 8 МБ)$/.test(error.message)) throw error;
    throw new Error("API моделей недоступен: проверьте сеть");
  } finally { clearTimeout(timer); }
}
