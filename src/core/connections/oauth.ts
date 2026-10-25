import http from "node:http";
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import type { ConnectionConfig } from "../../shared/connections.js";
import type { Tokens } from "./store.js";
import { ConnectionHttp } from "./http.js";
const endpoints = (config: ConnectionConfig) =>
  config.provider === "googleSheets"
    ? {
        authorize: "https://accounts.google.com/o/oauth2/v2/auth",
        token: "https://oauth2.googleapis.com/token",
        scope: "https://www.googleapis.com/auth/spreadsheets",
      }
    : {
        authorize: `https://login.microsoftonline.com/${config.tenant || "common"}/oauth2/v2.0/authorize`,
        token: `https://login.microsoftonline.com/${config.tenant || "common"}/oauth2/v2.0/token`,
        scope: "offline_access https://graph.microsoft.com/Files.ReadWrite",
      };
export const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return {
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  };
};
export class OAuth {
  constructor(
    private transport: ConnectionHttp,
    private openBrowser: (url: string) => Promise<void>,
  ) {}
  private async token(
    config: ConnectionConfig,
    params: URLSearchParams,
    clientSecret?: string,
    previous?: Tokens,
  ): Promise<Tokens> {
    params.set("client_id", config.clientId);
    if (clientSecret) params.set("client_secret", clientSecret);
    const response = await this.transport.response(
      endpoints(config).token,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: params.toString(),
      },
      false,
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(
        `OAuth HTTP ${response.status}: проверьте регистрацию приложения, Client ID, consent и срок refresh-токена`,
      );
    }
    const raw = (await this.transport.json(response)) as Record<
      string,
      unknown
    >;
    if (
      typeof raw.access_token !== "string" ||
      /[\r\n]/.test(raw.access_token) ||
      raw.access_token.length > 16000 ||
      !Number.isFinite(Number(raw.expires_in))
    )
      throw new Error("Некорректный ответ OAuth");
    const refresh =
      typeof raw.refresh_token === "string"
        ? raw.refresh_token
        : previous?.refresh;
    return {
      access: raw.access_token,
      refresh,
      expires:
        Date.now() +
        Math.max(0, Math.min(86400, Number(raw.expires_in))) * 1000,
    };
  }
  refresh(config: ConnectionConfig, tokens: Tokens, clientSecret?: string) {
    if (!tokens.refresh)
      throw new Error("Нет refresh-токена; выполните вход заново");
    return this.token(
      config,
      new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh,
        scope: endpoints(config).scope,
      }),
      clientSecret,
      tokens,
    );
  }
  async authorize(
    config: ConnectionConfig,
    clientSecret?: string,
  ): Promise<Tokens> {
    if (!config.clientId)
      throw new Error(
        "Сначала укажите Client ID зарегистрированного desktop-приложения",
      );
    const state = randomBytes(32).toString("base64url");
    const proof = pkce();
    const server = http.createServer();
    server.requestTimeout = 5000;
    server.headersTimeout = 5000;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const port = (server.address() as { port: number }).port;
    // Для Microsoft адрес возврата — «localhost», который на части компьютеров сначала разрешается в ::1:
    // тот же порт слушаем и на IPv6-петле (если она есть). Только петля, наружу порт не открывается.
    const servers = [server];
    if (config.provider !== "googleSheets") {
      const v6 = http.createServer();
      v6.requestTimeout = 5000;
      v6.headersTimeout = 5000;
      try {
        await new Promise<void>((resolve, reject) => {
          v6.once("error", reject);
          v6.listen(port, "::1", resolve);
        });
        servers.push(v6);
      } catch {
        v6.close();
      }
    }
    const redirect = `http://${config.provider === "googleSheets" ? "127.0.0.1" : "localhost"}:${port}/callback`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const code = new Promise<string>((resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Время входа истекло (3 минуты)")),
          180000,
        );
        const handle = (req: http.IncomingMessage, res: http.ServerResponse) => {
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          // Адрес запроса приходит от любого локального процесса: нечитаемый не должен ронять программу.
          let url: URL;
          try {
            url = new URL(req.url ?? "/", redirect);
          } catch {
            res.writeHead(400);
            res.end("Invalid OAuth callback");
            return;
          }
          const incoming = url.searchParams.get("state") ?? "";
          if (
            req.method !== "GET" ||
            url.pathname !== "/callback" ||
            !/^[A-Za-z0-9_-]{43}$/.test(incoming) ||
            incoming.length !== state.length ||
            !timingSafeEqual(Buffer.from(incoming), Buffer.from(state))
          ) {
            res.writeHead(400);
            res.end("Invalid OAuth callback");
            return;
          }
          if (url.searchParams.has("error")) {
            res.end("Вход отменён. Вернитесь в StoreFlow.");
            reject(
              new Error("Пользователь или провайдер отклонил авторизацию"),
            );
            return;
          }
          const value = url.searchParams.get("code");
          if (!value || value.length > 4096) {
            res.writeHead(400);
            res.end("Missing code");
            return;
          }
          res.end(
            "Авторизация получена. Можно закрыть эту вкладку и вернуться в StoreFlow.",
          );
          resolve(value);
        };
        for (const s of servers) s.on("request", handle);
      });
      // Attach rejection handling before opening a browser; no unhandled timeout if opening fails.
      void code.catch(() => {});
      const auth = new URL(endpoints(config).authorize);
      for (const [key, value] of Object.entries({
        client_id: config.clientId,
        redirect_uri: redirect,
        response_type: "code",
        scope: endpoints(config).scope,
        state,
        code_challenge: proof.challenge,
        code_challenge_method: "S256",
        ...(config.provider === "googleSheets"
          ? { access_type: "offline", prompt: "consent" }
          : {}),
      }))
        auth.searchParams.set(key, value);
      await this.openBrowser(auth.href);
      return await this.token(
        config,
        new URLSearchParams({
          grant_type: "authorization_code",
          code: await code,
          redirect_uri: redirect,
          code_verifier: proof.verifier,
        }),
        clientSecret,
      );
    } finally {
      if (timer) clearTimeout(timer);
      for (const s of servers) {
        s.closeAllConnections();
        s.close();
      }
    }
  }
}
