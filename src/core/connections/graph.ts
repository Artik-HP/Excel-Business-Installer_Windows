import { createHash } from "node:crypto";
import type { ConnectionConfig, RemoteInfo } from "../../shared/connections.js";
import type { Requester } from "./providers.js";
import { ConnectionHttp } from "./http.js";
export type UploadSession = { url: string; expires: number };
export type SessionStore = {
  get(config: ConnectionConfig, key: string): UploadSession | undefined;
  set(
    config: ConnectionConfig,
    key: string,
    session: UploadSession | null,
  ): void;
};
const memory = new Map<string, UploadSession>();
export function graphLink(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  const url = new URL(String(value));
  if (
    url.protocol !== "https:" ||
    url.hostname !== "graph.microsoft.com" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443") ||
    url.hash
  )
    throw new Error("Graph вернул недоверенную ссылку страницы или курсора");
  return url.href;
}
function uploadLink(value: unknown) {
  const url = new URL(String(value));
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port && url.port !== "443") ||
    ![
      ".1drv.com",
      ".onedrive.com",
      ".sharepoint.com",
      ".sharepoint-df.com",
      ".storage.live.com",
    ].some((host) => url.hostname.endsWith(host))
  )
    throw new Error("OneDrive вернул недоверенную ссылку сессии загрузки");
  return url.href;
}
export async function graphChanges(
  http: ConnectionHttp,
  request: Requester,
  target: string,
  cursor?: string,
) {
  const initial = `https://graph.microsoft.com/v1.0/me/drive/${target}/delta?$top=100`;
  let url = cursor ? graphLink(cursor) : initial;
  const items = new Map<string, RemoteInfo>();
  for (let page = 0; url && page < 20; page++) {
    let response = await request(url);
    if (response.status === 410 && cursor && page === 0) {
      await response.body?.cancel();
      response = await request(initial);
    }
    const raw = (await http.json(response)) as {
      value?: {
        id: string;
        name?: string;
        folder?: unknown;
        deleted?: unknown;
      }[];
      "@odata.nextLink"?: unknown;
      "@odata.deltaLink"?: unknown;
    };
    if (!Array.isArray(raw.value))
      throw new Error("Graph вернул некорректный список изменений");
    for (const item of raw.value) {
      if (typeof item.id !== "string")
        throw new Error("Graph вернул изменение без ID");
      items.set(item.id, {
        id: item.id,
        name: item.name ?? item.id,
        type: item.deleted ? "deleted" : item.folder ? "folder" : "file",
      });
    }
    url = graphLink(raw["@odata.nextLink"]);
    if (!url) {
      const next = graphLink(raw["@odata.deltaLink"]);
      if (!next)
        throw new Error("Graph не вернул курсор полного набора изменений");
      return { items: [...items.values()], cursor: next };
    }
  }
  throw new Error("Изменения Graph превышают 20 страниц: курсор не продвинут");
}
/** Session URLs are capabilities: stored encrypted by main and fetched without the OAuth bearer. */
export async function graphUpload(
  http: ConnectionHttp,
  request: Requester,
  config: ConnectionConfig,
  resource: string,
  data: Buffer,
  sessions?: SessionStore,
) {
  const key = createHash("sha256")
    .update((config.id ?? config.clientId) + ":" + resource)
    .update(data)
    .digest("hex");
  const get = () => (sessions ? sessions.get(config, key) : memory.get(key));
  const save = (session: UploadSession | null) => {
    if (sessions) sessions.set(config, key, session);
    else if (session) memory.set(key, session);
    else memory.delete(key);
  };
  let session = get(),
    offset = 0;
  const expected = (body: unknown) => {
    const raw = body as { nextExpectedRanges?: string[] },
      start = Number(raw.nextExpectedRanges?.[0]?.split("-")[0]);
    if (!Number.isSafeInteger(start) || start < 0 || start >= data.length)
      throw new Error("OneDrive вернул некорректный диапазон загрузки");
    return start;
  };
  if (session && session.expires > Date.now()) {
    session.url = uploadLink(session.url);
    const response = await http.response(session.url, { method: "GET" }, false);
    if (response.status === 404 || response.status === 410) {
      await response.body?.cancel();
      session = undefined;
      save(null);
    } else offset = expected(await http.json(response));
  } else session = undefined;
  if (!session) {
    const raw = (await http.json(
      await request(
        `https://graph.microsoft.com/v1.0/me/drive/root:/${resource}:/createUploadSession`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            item: { "@microsoft.graph.conflictBehavior": "replace" },
          }),
        },
      ),
    )) as { uploadUrl?: unknown; expirationDateTime?: string };
    const expires = Date.parse(raw.expirationDateTime ?? "");
    if (!Number.isFinite(expires) || expires <= Date.now())
      throw new Error("OneDrive вернул просроченную сессию загрузки");
    session = { url: uploadLink(raw.uploadUrl), expires };
    save(session);
  }
  const chunk = 16 * 320 * 1024;
  let attempts = 0;
  while (
    offset < data.length &&
    attempts++ < Math.ceil(data.length / chunk) + 10
  ) {
    const end = Math.min(offset + chunk, data.length);
    const response = await http.response(
      session.url,
      {
        method: "PUT",
        headers: {
          "content-type": "application/octet-stream",
          "Content-Range": `bytes ${offset}-${end - 1}/${data.length}`,
        },
        body: new Uint8Array(data.subarray(offset, end)),
      },
      false,
    );
    const done = response.status === 200 || response.status === 201,
      raw = await http.json(response);
    if (done) {
      if (end !== data.length)
        throw new Error("OneDrive завершил загрузку до последнего фрагмента");
      save(null);
      return;
    }
    if (response.status !== 202)
      throw new Error("OneDrive не подтвердил фрагмент загрузки");
    const next = expected(raw);
    if (next <= offset || next > end)
      throw new Error("OneDrive не подтвердил точный диапазон загрузки");
    offset = next;
  }
  throw new Error("Не удалось завершить сессию загрузки OneDrive");
}
