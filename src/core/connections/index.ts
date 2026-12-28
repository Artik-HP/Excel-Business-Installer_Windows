import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ConnectionConfig } from "../../shared/connections.js";
import { readTableFile, writeTableFile, type WriteOptions } from "../table/formats.js";
import { humanizeFileError } from "../errors.js";
import { removeStaleSiblingTemps } from "../table/stale-temps.js";
import { ConnectionStore } from "./store.js";
import { OAuth } from "./oauth.js";
import { ConnectionHttp, type Transport } from "./http.js";
import {
  createProviders,
  type ProviderRegistry,
  type Requester,
} from "./providers.js";
import { replaceFile } from "../atomic-file.js";
/**
 * Откуда загрузка таблицы берёт параметры записи текстового файла (разделитель, кодировка, BOM) для расширения
 * «.csv», «.tsv» и т. п. В программе это настройки из базы рабочего потока (main спрашивает их действием
 * `textWriteOptions`), поэтому источник обязателен: «забыть» его значило бы снова писать файл с параметрами по умолчанию.
 * Вызывается один раз на операцию, до первой записи на диск; ошибка источника останавливает загрузку.
 */
export type WriteOptionsSource = (extension: string) => Promise<WriteOptions>;
/** Без настроек: параметры библиотеки записи по умолчанию. Для тестов и проб; в программе не используется. */
export const libraryWriteOptions: WriteOptionsSource = async () => ({});
export class Connections {
  readonly providers: ProviderRegistry;
  readonly http: ConnectionHttp;
  readonly oauth: OAuth;
  private refreshing = new Map<string, Promise<void>>();
  private authorizing = new Set<string>();
  constructor(
    readonly store: ConnectionStore,
    transport: Transport,
    openBrowser: (url: string) => Promise<void>,
    private writeOptions: WriteOptionsSource,
  ) {
    this.http = new ConnectionHttp(transport);
    this.oauth = new OAuth(this.http, openBrowser);
    this.providers = createProviders(this.http, {
      get:(config,key)=>config.id ? this.store.secret(config.id).uploads?.[key] : undefined,
      set:(config,key,value)=>{
        if(!config.id)throw new Error("Для сессии загрузки сохраните подключение");
        const uploads={...this.store.secret(config.id).uploads};
        if(value)uploads[key]=value;else delete uploads[key];
        const keys=Object.keys(uploads);while(keys.length>8)delete uploads[keys.shift()!];
        this.store.setSecret(config.id,{uploads});
      },
    });
  }
  list() {
    return {
      ...this.store.list(),
      adapters: this.providers
        .list()
        .filter((id) => id !== "googleSheets" && id !== "oneDrive"),
    };
  }
  save(config: ConnectionConfig) {
    if (config.adapter && config.provider !== "rest")
      throw new Error("CRM/POS-адаптер выбирается для REST-подключения");
    this.providers.get(config.adapter ?? config.provider);
    if (
      config.id &&
      (this.authorizing.has(config.id) || this.refreshing.has(config.id))
    )
      throw new Error("Дождитесь завершения авторизации или обновления токена");
    return this.store.save(config);
  }
  disconnect(id: string) {
    if (this.authorizing.has(id) || this.refreshing.has(id))
      throw new Error("Дождитесь завершения авторизации или обновления токена");
    this.store.disconnect(id);
    return this.list();
  }
  setSecret(id: string, value: string) {
    if (this.authorizing.has(id) || this.refreshing.has(id))
      throw new Error("Дождитесь завершения авторизации или обновления токена");
    if (/[\r\n]/.test(value))
      throw new Error("Секрет не должен содержать переводов строки");
    const config = this.store.entry(id).config;
    this.store.setSecret(
      id,
      config.provider === "rest"
        ? { apiToken: value || undefined }
        : { clientSecret: value || undefined },
    );
    return this.list();
  }
  async authorize(id: string) {
    if (this.authorizing.has(id)) throw new Error("Вход уже выполняется");
    if (!this.store.encryption)
      throw new Error("Шифрование Windows недоступно");
    const config = this.store.entry(id).config;
    if (config.provider === "rest")
      throw new Error("REST использует Bearer API-токен");
    this.authorizing.add(id);
    try {
      const tokens = await this.oauth.authorize(
        config,
        this.store.secret(id).clientSecret,
      );
      this.store.clearExchangeState(id);
      this.store.setSecret(id, { tokens });
      this.store.error(id, null);
      return this.list();
    } catch (e) {
      this.store.error(id, e instanceof Error ? e.message : "Ошибка OAuth");
      throw e;
    } finally {
      this.authorizing.delete(id);
    }
  }
  private async refresh(id: string) {
    let waiting = this.refreshing.get(id);
    if (!waiting) {
      waiting = (async () => {
        const config = this.store.entry(id).config;
        const secret = this.store.secret(id);
        if (!secret.tokens)
          throw new Error("Сначала подключите учётную запись");
        const tokens = await this.oauth.refresh(
          config,
          secret.tokens,
          secret.clientSecret,
        );
        this.store.setSecret(id, { tokens });
      })();
      this.refreshing.set(id, waiting);
    }
    try {
      await waiting;
    } finally {
      if (this.refreshing.get(id) === waiting) this.refreshing.delete(id);
    }
  }
  private requester(id: string): Requester {
    return async (url, init = {}) => {
      const config = this.store.entry(id).config;
      let secret = this.store.secret(id);
      const expected =
        config.provider === "googleSheets"
          ? "https://sheets.googleapis.com"
          : config.provider === "oneDrive"
            ? "https://graph.microsoft.com"
            : new URL(config.baseUrl).origin;
      if (new URL(url).origin !== expected)
        throw new Error("Запрос с токеном к постороннему серверу запрещён");
      if (
        config.provider !== "rest" &&
        (!secret.tokens || secret.tokens.expires < Date.now() + 60000)
      ) {
        await this.refresh(id);
        secret = this.store.secret(id);
      }
      const send = () =>
        this.http.response(
          url,
          {
            ...init,
            headers: {
              ...init.headers,
              ...(secret.tokens?.access || secret.apiToken
                ? {
                    Authorization:
                      "Bearer " + (secret.tokens?.access ?? secret.apiToken),
                  }
                : {}),
            },
          },
          !init.method || ["GET", "PUT"].includes(init.method),
        );
      let res = await send();
      if (res.status === 401 && config.provider !== "rest") {
        await res.body?.cancel();
        await this.refresh(id);
        secret = this.store.secret(id);
        res = await send();
      }
      return res;
    };
  }
  async inspect(id: string, resource: string) {
    const config = this.store.entry(id).config;
    return this.providers
      .get(config.adapter ?? config.provider)
      .inspect(config, resource, this.requester(id));
  }
  async changes(id: string, resource: string) {
    const entry=this.store.entry(id),provider=this.providers.get(entry.config.adapter ?? entry.config.provider);
    if(!provider.changes)throw new Error("Отслеживание изменений поддерживает OneDrive");
    const result=await provider.changes(entry.config,resource,this.requester(id),entry.delta?.[resource]);
    this.store.setDelta(id,resource,result.cursor);
    return result.items;
  }
  async download(id: string, resource: string, range: string, file: string) {
    const config = this.store.entry(id).config;
    const result = await this.providers
      .get(config.adapter ?? config.provider)
      .download(config, resource, range, this.requester(id));
    // Таблица пишется по настройкам программы (разделитель, кодировка, BOM), как любой другой текстовый экспорт.
    // Настройки читаются один раз и ДО первой записи на диск: если их получить не удалось, не остаётся ни копии,
    // ни частичного файла, а пользователь видит ошибку, а не файл с «произвольными» параметрами. XLSX и бинарные
    // файлы настроек CSV не используют и их не запрашивают.
    const extension = path.extname(file).toLowerCase();
    const options =
      Buffer.isBuffer(result) || extension === ".xlsx"
        ? undefined
        : await this.writeOptions(extension);
    // Старые «…<uuid>.tmp» от прерванной записи этого же файла (src/core/table/stale-temps.ts).
    await removeStaleSiblingTemps(file);
    const temp = file + "." + randomUUID() + ".tmp";
    try {
      // Keep an existing destination before replacing it; incoming data never overwrites a source silently.
      const existed = await fs.stat(file).catch(() => null);
      if (existed)
        await fs.copyFile(
          file,
          file + ".before-sync-" + Date.now() + ".bak",
          fs.constants.COPYFILE_EXCL,
        );
      if (Buffer.isBuffer(result)) {
        try {
          await fs.writeFile(temp, result, { flag: "wx" });
          await replaceFile(temp, file);
        } finally {
          await fs.rm(temp, { force: true });
        }
      } else await writeTableFile(file, result.headers, result.rows, options);
    } catch (e) {
      // Занятый другой программой, отсутствующий или недоступный файл: понятный текст вместо «EBUSY: …» с путями.
      const message = e instanceof Error ? e.message : String(e);
      throw new Error(humanizeFileError(message) ?? message);
    }
    return {
      fileName: path.basename(file),
      rows: Buffer.isBuffer(result) ? null : result.rows.length,
    };
  }
  async upload(id: string, resource: string, range: string, file: string) {
    const config = this.store.entry(id).config;
    const stat = await fs.stat(file);
    if (stat.size > 200 * 1024 * 1024)
      throw new Error("Максимальный размер загрузки — 200 МБ");
    const data =
      config.provider === "oneDrive"
        ? await fs.readFile(file)
        : await readTableFile(file).then((r) => {
            const sheet = r.sheets.find((s) => s.headers.length);
            if (!sheet) throw new Error("В файле нет таблицы");
            return { headers: sheet.headers, rows: sheet.rows };
          });
    await this.providers
      .get(config.adapter ?? config.provider)
      .upload(config, resource, range, data, this.requester(id));
    return { fileName: path.basename(file) };
  }
}
