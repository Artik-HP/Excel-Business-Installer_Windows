import type { ConnectionConfig, RemoteInfo } from "../../shared/connections.js";
import { webhookUrlProblem } from "../../shared/integrations.js";
import { ConnectionHttp, type ApiError } from "./http.js";
import { graphChanges, graphUpload, type SessionStore } from "./graph.js";
export type Requester = (url: string, init?: RequestInit) => Promise<Response>;
export type RemoteTable = { headers: string[]; rows: string[][] };
export interface ConnectionProvider {
  changes?(config: ConnectionConfig, resource: string, request: Requester, cursor?: string): Promise<{items:RemoteInfo[];cursor:string}>;
  id: string;
  idempotentUpload?: boolean;
  inspect(
    config: ConnectionConfig,
    resource: string,
    request: Requester,
  ): Promise<RemoteInfo[]>;
  download(
    config: ConnectionConfig,
    resource: string,
    range: string,
    request: Requester,
  ): Promise<RemoteTable | Buffer>;
  upload(
    config: ConnectionConfig,
    resource: string,
    range: string,
    data: RemoteTable | Buffer,
    request: Requester,
  ): Promise<void>;
}
export class ProviderRegistry {
  private providers = new Map<string, ConnectionProvider>();
  list() {
    return [...this.providers.keys()];
  }
  register(provider: ConnectionProvider) {
    if (this.providers.has(provider.id))
      throw new Error("Провайдер уже зарегистрирован");
    this.providers.set(provider.id, provider);
  }
  get(id: string) {
    const provider = this.providers.get(id);
    if (!provider) throw new Error("Провайдер не установлен: " + id);
    return provider;
  }
}
const encode = encodeURIComponent;
function googleId(id: string) {
  if (!/^[a-zA-Z0-9_-]{10,300}$/.test(id))
    throw new Error("Укажите Spreadsheet ID из URL Google Sheets");
  return id;
}
function remotePath(value: string) {
  if (
    !value ||
    value.length > 1000 ||
    value.split(/[\\/]/).some((s) => s === ".." || s === ".") ||
    /[\x00-\x1f]/.test(value)
  )
    throw new Error("Укажите безопасный путь файла в OneDrive");
  return value
    .replaceAll("\\", "/")
    .split("/")
    .filter(Boolean)
    .map(encode)
    .join("/");
}
/** Сколько страниц каталога OneDrive читается за один просмотр (по 100 записей). */
export const GRAPH_MAX_PAGES = 20;
/** Самый большой файл OneDrive, который программа скачивает и загружает: он читается в память целиком. */
export const ONEDRIVE_MAX_BYTES = 200 * 1024 * 1024;
const ONEDRIVE_TOO_LARGE =
  "Файл на OneDrive больше 200 МБ: такие файлы программа не скачивает. Скачайте его вручную или уменьшите размер";
/** Ссылка на следующую страницу несёт токен доступа, поэтому ведёт только на graph.microsoft.com по https. */
function nextGraphLink(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  let url: URL;
  try {
    url = new URL(String(value));
  } catch {
    throw new Error("Graph вернул некорректную ссылку на следующую страницу");
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== "graph.microsoft.com" ||
    url.username ||
    url.password
  )
    throw new Error("Graph вернул недоверенную ссылку на следующую страницу");
  return url.href;
}
function table(raw: unknown): RemoteTable {
  if (
    !Array.isArray(raw) ||
    !raw.length ||
    raw.length > 50001 ||
    !raw.every(
      (r) =>
        Array.isArray(r) &&
        r.length <= 200 &&
        r.every(
          (v) =>
            ["string", "number", "boolean"].includes(typeof v) || v === null,
        ),
    )
  )
    throw new Error("Ожидается таблица до 50 000 строк и 200 столбцов");
  const values = raw.map((row: unknown[]) =>
    row.map((v) => (v === null ? "" : String(v))),
  );
  const first = values.shift()!;
  if (!first.length) throw new Error("Таблица не содержит заголовков");
  // Ширина — по самой широкой строке: данные правее заголовков не отбрасываются молча,
  // для них добавляются заголовки «Столбец N».
  const width = Math.max(first.length, ...values.map((r) => r.length));
  const headers = Array.from(
    { length: width },
    (_, i) => first[i] ?? `Столбец ${i + 1}`,
  );
  return {
    headers,
    rows: values.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? "")),
  };
}
function values(data: RemoteTable | Buffer) {
  if (Buffer.isBuffer(data))
    throw new Error("Нужна таблица, а не бинарный файл");
  const result = [data.headers, ...data.rows];
  if (Buffer.byteLength(JSON.stringify(result)) > 4 * 1024 * 1024)
    throw new Error(
      "Для одного API-запроса таблица должна быть не больше 4 МБ",
    );
  return result;
}
export function createProviders(http: ConnectionHttp, sessions?: SessionStore): ProviderRegistry {
  const registry = new ProviderRegistry();
  registry.register({
    id: "googleSheets",
    async inspect(_c, id, request) {
      const data = (await http.json(
        await request(
          `https://sheets.googleapis.com/v4/spreadsheets/${googleId(id)}?fields=spreadsheetId,properties(title),sheets(properties(sheetId,title))`,
        ),
      )) as { sheets?: { properties: { sheetId: number; title: string } }[] };
      return (data.sheets ?? []).map((s) => ({
        id: String(s.properties.sheetId),
        name: s.properties.title,
        type: "sheet",
      }));
    },
    async download(_c, id, range, request) {
      const raw = (await http.json(
        await request(
          `https://sheets.googleapis.com/v4/spreadsheets/${googleId(id)}/values/${encode(range)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`,
        ),
      )) as { values?: unknown };
      return table(raw.values);
    },
    async upload(_c, id, range, data, request) {
      await http.bytes(
        await request(
          `https://sheets.googleapis.com/v4/spreadsheets/${googleId(id)}/values/${encode(range)}?valueInputOption=RAW`,
          {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              range,
              majorDimension: "ROWS",
              values: values(data),
            }),
          },
        ),
      );
    },
  });
  registry.register({
    id: "oneDrive",
    changes: (_config, resource, request, cursor) => graphChanges(http, request, resource ? `root:/${remotePath(resource)}:` : "root", cursor),
    async inspect(_c, resource, request) {
      const target = resource ? `root:/${remotePath(resource)}:` : "root";
      let url: string | null = `https://graph.microsoft.com/v1.0/me/drive/${target}/children?$top=100&$select=id,name,folder,file`;
      const entries: { id: string; name: string; type: "folder" | "file" }[] = [];
      // Graph отдаёт каталог страницами: идём по @odata.nextLink (не более GRAPH_MAX_PAGES страниц).
      for (let page = 0; url && page < GRAPH_MAX_PAGES; page++) {
        const raw = (await http.json(await request(url))) as {
          value?: { id: string; name: string; folder?: unknown }[];
          "@odata.nextLink"?: unknown;
        };
        for (const v of raw.value ?? [])
          entries.push({
            id: v.id,
            name: v.name,
            type: v.folder ? "folder" : "file",
          });
        url = nextGraphLink(raw["@odata.nextLink"]);
      }
      if(url)throw new Error(`Каталог Graph превышает ${GRAPH_MAX_PAGES} страниц: сузьте папку`);
      return entries;
    },
    async download(_c, resource, _range, request) {
      const res = await request(
        `https://graph.microsoft.com/v1.0/me/drive/root:/${remotePath(resource)}:/content`,
      );
      if (res.status !== 302)
        return http.bytes(res, ONEDRIVE_MAX_BYTES, ONEDRIVE_TOO_LARGE);
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location) throw new Error("OneDrive не вернул ссылку загрузки");
      const url = new URL(location);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        ![
          ".1drv.com",
          ".onedrive.com",
          ".sharepoint.com",
          ".sharepoint-df.com",
          ".storage.live.com",
          ".files.1drv.com",
        ].some((host) => url.hostname.endsWith(host))
      )
        throw new Error("OneDrive вернул недоверенный адрес загрузки");
      // Preauthenticated link MUST be fetched without the Graph bearer token.
      return http.bytes(
        await http.response(url.href),
        ONEDRIVE_MAX_BYTES,
        ONEDRIVE_TOO_LARGE,
      );
    },
    async upload(config, resource, _range, data, request) {
      if (!Buffer.isBuffer(data)) throw new Error("Для OneDrive нужен файл");
      if (data.length > ONEDRIVE_MAX_BYTES)
        throw new Error("Загрузка OneDrive: лимит 200 МБ");
      if(data.length > 4 * 1024 * 1024) return graphUpload(http, request, config, remotePath(resource), data, sessions);
      await http.bytes(
        await request(
          `https://graph.microsoft.com/v1.0/me/drive/root:/${remotePath(resource)}:/content`,
          {
            method: "PUT",
            headers: { "content-type": "application/octet-stream" },
            body: new Uint8Array(data),
          },
        ),
      );
    },
  });
  registry.register({
    id: "rest",
    async inspect(config, resource, request) {
      const raw = await http.json(
        await request(restUrl(config.baseUrl, resource)),
      );
      return [
        {
          id: resource,
          name: Array.isArray(raw) ? `${raw.length} записей` : "JSON API",
          type: "rest",
        },
      ];
    },
    async download(config, resource, _range, request) {
      const raw = await http.json(
        await request(restUrl(config.baseUrl, resource)),
      );
      if (
        Array.isArray(raw) &&
        raw.length &&
        typeof raw[0] === "object" &&
        !Array.isArray(raw[0])
      ) {
        if (!raw.every((r) => r && typeof r === "object" && !Array.isArray(r)))
          throw new Error("REST вернул неоднородные записи");
        const keys = [...new Set(raw.flatMap((r) => Object.keys(r)))];
        if (keys.length > 200 || raw.length > 50000)
          throw new Error("Слишком большая таблица REST");
        return table([
          keys,
          ...raw.map((r) =>
            keys.map((k) => {
              const v = r[k];
              return v === null || v === undefined
                ? ""
                : typeof v === "object"
                  ? JSON.stringify(v)
                  : v;
            }),
          ),
        ]);
      }
      return table(raw);
    },
    async upload(config, resource, _range, data, request) {
      await http.bytes(
        await request(restUrl(config.baseUrl, resource), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            headers: Buffer.isBuffer(data) ? [] : data.headers,
            rows: values(data).slice(1),
          }),
        }),
      );
    },
  });
  return registry;
}
export function restUrl(base: string, relative: string) {
  if (webhookUrlProblem(base)) throw new Error("Недопустимый URL REST");
  const url = new URL(relative || "", base.endsWith("/") ? base : base + "/");
  if (url.origin !== new URL(base).origin || url.username || url.password)
    throw new Error("REST-запрос не может менять сервер подключения");
  return url.href;
}
// Structural adapter boundary: CRM/POS packages implement ConnectionProvider and register in main.
export type ProviderError = ApiError;
