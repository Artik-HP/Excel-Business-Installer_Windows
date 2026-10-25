import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { Connections, libraryWriteOptions } from "../src/core/connections";
import { ConnectionStore } from "../src/core/connections/store";
import { ConnectionHttp } from "../src/core/connections/http";
import { OAuth } from "../src/core/connections/oauth";
import {
  createProviders,
  GRAPH_MAX_PAGES,
  restUrl,
} from "../src/core/connections/providers";
import { assertConnectionFile } from "../src/core/connections/paths";
const dirs: string[] = [];
it("loads a registered CRM adapter without changing the connection schema or renderer", async () => {
  const dir = tmp();
  const store = new ConnectionStore(path.join(dir, "vault.json"), cipher);
  const cx = new Connections(
    store,
    async (_url, init) => {
      expect((init.headers as Record<string, string>).Authorization).toBe(
        "Bearer api-token",
      );
      return json({ items: [{ item_no: "008", label: "Coffee" }] });
    },
    async () => {},
    libraryWriteOptions,
  );
  cx.providers.register({
    id: "crm-stock",
    idempotentUpload: true,
    inspect: async () => [{ id: "stock", name: "CRM stock", type: "crm" }],
    download: async (c, _r, _range, request) => {
      const raw = (await cx.http.json(await request(c.baseUrl))) as {
        items: { item_no: string; label: string }[];
      };
      return {
        headers: ["SKU", "Name"],
        rows: raw.items.map((r) => [r.item_no, r.label]),
      };
    },
    upload: async (c, _r, _range, _data, request) => {
      await cx.http.bytes(
        await request(c.baseUrl, { method: "PUT", body: "{}" }),
      );
    },
  });
  const saved = cx.save({ ...config("rest"), adapter: "crm-stock" });
  cx.setSecret(saved.id, "api-token");
  expect(cx.list().adapters).toContain("crm-stock");
  const output = path.join(dir, "crm.csv");
  await cx.download(saved.id, "stock", "", output);
  expect(fs.readFileSync(output, "utf8")).toContain("008;Coffee");
  expect(() => cx.save({ ...config("rest"), adapter: "missing" })).toThrow(
    "не установлен",
  );
});
const tmp = () => {
  // Канонический путь: на Windows временный каталог может быть задан коротким именем (RUNNER~1).
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "sf-cx-")),
  );
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});
// Cipher substitution tests the boundary; Electron UI tests exercise actual Windows safeStorage.
const cipher = {
  available: () => true,
  encrypt: (value: string) =>
    Buffer.from("cipher:" + Buffer.from(value).toString("base64")),
  decrypt: (value: Buffer) =>
    Buffer.from(value.toString().slice(7), "base64").toString(),
};
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
function config(
  provider: "googleSheets" | "oneDrive" | "rest" = "googleSheets",
) {
  return {
    name: "Test",
    provider,
    clientId: "desktop-client",
    tenant: "common",
    baseUrl: provider === "rest" ? "http://127.0.0.1:12345/api/" : "",
  };
}
it("seals tokens, exposes only booleans, preserves secrets on a name change and clears them on identity change", () => {
  const file = path.join(tmp(), "connections.json");
  const store = new ConnectionStore(file, cipher);
  const saved = store.save(config());
  store.setSecret(saved.id, {
    tokens: {
      access: "private-access",
      refresh: "private-refresh",
      expires: Date.now() + 100000,
    },
  });
  expect(fs.readFileSync(file, "utf8")).not.toContain("private-access");
  expect(JSON.stringify(store.list())).not.toContain("private-refresh");
  store.save({ ...config(), id: saved.id, name: "Renamed" });
  expect(store.list().items[0].connected).toBe(true);
  store.save({ ...config(), id: saved.id, clientId: "other" });
  expect(store.list().items[0].connected).toBe(false);
});
it("never overwrites a corrupt vault and refuses unencrypted secret persistence", () => {
  const file = path.join(tmp(), "vault.json");
  fs.writeFileSync(file, "broken");
  const store = new ConnectionStore(file, cipher);
  expect(() => store.save(config())).toThrow("повреждён");
  expect(fs.readFileSync(file, "utf8")).toBe("broken");
  const clean = new ConnectionStore(path.join(tmp(), "vault.json"), {
    ...cipher,
    available: () => false,
  });
  const id = clean.save(config()).id;
  expect(() => clean.setSecret(id, { apiToken: "secret" })).toThrow(
    "Шифрование",
  );
});
it("coalesces OAuth refreshes and downloads actual Sheets values through the provider contract", async () => {
  const dir = tmp();
  const store = new ConnectionStore(path.join(dir, "vault.json"), cipher);
  const id = store.save(config()).id;
  store.setSecret(id, {
    tokens: { access: "old", refresh: "refresh", expires: 0 },
  });
  let refreshes = 0;
  const connections = new Connections(
    store,
    async (url, init) => {
      if (url.includes("/token")) {
        refreshes++;
        await new Promise((r) => setTimeout(r, 10));
        return json({
          access_token: "fresh",
          refresh_token: "rotated",
          expires_in: 3600,
        });
      }
      expect((init.headers as Record<string, string>).Authorization).toBe(
        "Bearer fresh",
      );
      return json({
        values: [
          ["SKU", "Name"],
          ["007", "Чай"],
        ],
      });
    },
    async () => {},
    libraryWriteOptions,
  );
  await Promise.all([
    connections.download(
      id,
      "spreadsheet-123",
      "A1:B2",
      path.join(dir, "one.csv"),
    ),
    connections.download(
      id,
      "spreadsheet-123",
      "A1:B2",
      path.join(dir, "two.csv"),
    ),
  ]);
  expect(refreshes).toBe(1);
  expect(fs.readFileSync(path.join(dir, "one.csv"), "utf8")).toContain(
    "007;Чай",
  );
  expect(store.secret(id).tokens?.refresh).toBe("rotated");
});
it("does not send Graph bearer tokens to preauthenticated OneDrive download links", async () => {
  const dir = tmp();
  const store = new ConnectionStore(path.join(dir, "vault.json"), cipher);
  const id = store.save(config("oneDrive")).id;
  store.setSecret(id, {
    tokens: { access: "graph-token", expires: Date.now() + 3600000 },
  });
  let downloaded = false;
  const connections = new Connections(
    store,
    async (url, init) => {
      if (url.startsWith("https://graph.microsoft.com/")) {
        expect((init.headers as Record<string, string>).Authorization).toBe(
          "Bearer graph-token",
        );
        return new Response(null, {
          status: 302,
          headers: { location: "https://public.files.1drv.com/file" },
        });
      }
      expect(init.headers).toBeUndefined();
      downloaded = true;
      return new Response("file-content");
    },
    async () => {},
    libraryWriteOptions,
  );
  const target = path.join(dir, "download.xlsx");
  await connections.download(id, "Folder/file.xlsx", "", target);
  expect(downloaded).toBe(true);
  expect(fs.readFileSync(target, "utf8")).toBe("file-content");
});
it("uses native loopback OAuth with state validation and S256 proof, without exposing tokens to the browser", async () => {
  let challenge = "";
  let verifier = "";
  const oauth = new OAuth(
    new ConnectionHttp(async (_url, init) => {
      const body = new URLSearchParams(init.body as string);
      verifier = body.get("code_verifier")!;
      expect(body.get("code")).toBe("one-time-code");
      return json({
        access_token: "access",
        refresh_token: "refresh",
        expires_in: 3600,
      });
    }),
    async (raw) => {
      const url = new URL(raw);
      challenge = url.searchParams.get("code_challenge")!;
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      const redirect = url.searchParams.get("redirect_uri")!;
      const bad = await fetch(redirect + "?state=wrong&code=wrong");
      expect(bad.status).toBe(400);
      await fetch(
        redirect +
          "?state=" +
          url.searchParams.get("state") +
          "&code=one-time-code",
      );
    },
  );
  const tokens = await oauth.authorize(config());
  expect(tokens.access).toBe("access");
  expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
    challenge,
  );
});
it("answers a malformed callback request with 400 and keeps waiting for the real one", async () => {
  const oauth = new OAuth(
    new ConnectionHttp(async () =>
      json({ access_token: "access", refresh_token: "r", expires_in: 3600 }),
    ),
    async (raw) => {
      const url = new URL(raw);
      const redirect = new URL(url.searchParams.get("redirect_uri")!);
      // Адрес в абсолютной форме с недопустимым узлом: URL не разбирается, но слушатель не должен падать.
      const reply = await new Promise<string>((resolve, reject) => {
        const socket = net.connect(Number(redirect.port), "127.0.0.1", () =>
          socket.write("GET http://[ HTTP/1.1\r\nHost: localhost\r\n\r\n"),
        );
        let received = "";
        socket.on("data", (chunk) => (received += chunk));
        socket.on("close", () => resolve(received));
        socket.on("error", reject);
      });
      expect(reply).toMatch(/^HTTP\/1\.1 400/);
      await fetch(
        redirect.origin +
          "/callback?state=" +
          url.searchParams.get("state") +
          "&code=one-time-code",
      );
    },
  );
  const tokens = await oauth.authorize(config());
  expect(tokens.access).toBe("access");
});
it("Microsoft sign-in also answers on the IPv6 loopback, because \"localhost\" may resolve to ::1 first", async () => {
  const oauth = new OAuth(
    new ConnectionHttp(async () =>
      json({ access_token: "access", refresh_token: "r", expires_in: 3600 }),
    ),
    async (raw) => {
      const url = new URL(raw);
      const redirect = new URL(url.searchParams.get("redirect_uri")!);
      expect(redirect.hostname).toBe("localhost");
      const state = url.searchParams.get("state");
      const callback = `http://[::1]:${redirect.port}/callback?state=${state}&code=one-time-code`;
      await fetch(callback);
    },
  );
  const tokens = await oauth.authorize(config("oneDrive"));
  expect(tokens.access).toBe("access");
});
it("keeps REST requests on the configured origin, refuses redirects and protects live data paths", async () => {
  expect(() =>
    restUrl("https://api.example.test/", "https://other.test/data"),
  ).toThrow("сервер");
  const dir = tmp();
  const data = path.join(dir, "data");
  fs.mkdirSync(data);
  const database = path.join(data, "storeflow.sqlite");
  fs.writeFileSync(database, "user-data");
  await expect(assertConnectionFile(database, data)).rejects.toThrow("защищён");
  await expect(
    assertConnectionFile(path.join(dir, "out.xlsx"), data),
  ).resolves.toBe(path.join(dir, "out.xlsx"));
  expect(fs.readFileSync(database, "utf8")).toBe("user-data");
});
it("reports offline, forbidden, malformed JSON and rate limits without echoing response secrets", async () => {
  const offline = new ConnectionHttp(async () => {
    throw new Error("token=secret");
  });
  await expect(offline.response("https://x")).rejects.toThrow("Нет соединения");
  const client = new ConnectionHttp(async () =>
    json({ secret: "do-not-echo" }, 403),
  );
  await expect(client.json(await client.response("https://x"))).rejects.toThrow(
    "разрешения",
  );
  await expect(client.json(new Response("not json"))).rejects.toThrow(
    "некорректный JSON",
  );
  let calls = 0;
  const retry = new ConnectionHttp(async () => {
    calls++;
    return calls < 3
      ? new Response(null, { status: 429, headers: { "retry-after": "0.001" } })
      : json({ ok: true });
  });
  expect(await retry.json(await retry.response("https://x"))).toEqual({
    ok: true,
  });
  expect(calls).toBe(3);
});

function graphProvider() {
  return createProviders(new ConnectionHttp(async () => new Response())).get(
    "oneDrive",
  );
}
const entry = (n: number) => ({ id: "id" + n, name: "f" + n + ".xlsx", file: {} });
it("OneDrive browse follows @odata.nextLink across pages", async () => {
  const seen: string[] = [];
  const names = await graphProvider().inspect(
    config("oneDrive"),
    "Folder",
    async (url) => {
      seen.push(url);
      return seen.length === 1
        ? json({
            value: [entry(1), { id: "d", name: "Dir", folder: {} }],
            "@odata.nextLink": "https://graph.microsoft.com/v1.0/next?page=2",
          })
        : json({ value: [entry(2)] });
    },
  );
  expect(seen).toHaveLength(2);
  expect(names.map((n) => n.name)).toEqual(["f1.xlsx", "Dir", "f2.xlsx"]);
  expect(names[1].type).toBe("folder");
});
it("OneDrive browse refuses a next-page link to another host, so the token is never sent there", async () => {
  let calls = 0;
  await expect(
    graphProvider().inspect(config("oneDrive"), "", async () => {
      calls++;
      return json({
        value: [entry(1)],
        "@odata.nextLink": "https://evil.example/steal?token=1",
      });
    }),
  ).rejects.toThrow("недоверенную");
  expect(calls).toBe(1);
  for (const link of ["http://graph.microsoft.com/x", "https://user:p@graph.microsoft.com/x", "not a url"])
    await expect(
      graphProvider().inspect(config("oneDrive"), "", async () =>
        json({ value: [], "@odata.nextLink": link }),
      ),
    ).rejects.toThrow();
});
it("OneDrive browse stops after a bounded number of pages", async () => {
  let calls = 0;
  await expect(graphProvider().inspect(config("oneDrive"), "", async () => {
    calls++;
    return json({
      value: [entry(calls)],
      "@odata.nextLink": "https://graph.microsoft.com/v1.0/next?page=" + calls,
    });
  })).rejects.toThrow("превышает");
  expect(calls).toBe(GRAPH_MAX_PAGES);
});
