import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ConnectionHttp } from "../src/core/connections/http";
import { createProviders, ONEDRIVE_MAX_BYTES } from "../src/core/connections/providers";
import { Connections, libraryWriteOptions } from "../src/core/connections";
import { ConnectionStore } from "../src/core/connections/store";
import { connectionConfig } from "../src/shared/connections";

// F092 (проход 2, 19.10.2026): поведение OneDrive на границе поддерживаемого размера (200 МБ): файл читается в память целиком,
// загрузка идёт сессией по 5 МиБ. Критерии: ничего не зависает, отказ объясняет предел и что делать, тело не дочитывается
// сверх предела, файл на пределе проходит целиком и без повреждений.
const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const MiB = 1024 * 1024;

/**
 * Тело из `chunks` кусков по `size` байт; `reads` считает, сколько кусков реально запросил читатель, `cancelled` — отменено ли чтение.
 * `highWaterMark: 0` отключает упреждающую подкачку потока: без него поток сам запрашивает первый кусок ещё до чтения, и счётчик
 * показывал бы 1 даже для кода, который тело не трогал.
 */
function body(chunks: number, size: number) {
  const state = { reads: 0, cancelled: false };
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (sent >= chunks) return controller.close();
        state.reads++;
        sent++;
        controller.enqueue(new Uint8Array(size).fill(7));
      },
      cancel() {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, state };
}

describe("предел размера тела ответа", () => {
  const http = new ConnectionHttp(async () => json({}));
  it("тело ровно в предел читается целиком и без искажений", async () => {
    const { stream, state } = body(4, 256 * 1024);
    const bytes = await http.bytes(new Response(stream), MiB);
    expect(bytes.length).toBe(MiB);
    expect(bytes.every((b) => b === 7)).toBe(true);
    expect(state.reads).toBe(4);
  });

  it("на один байт больше предела — отказ с названным сообщением, чтение прекращается", async () => {
    const { stream, state } = body(5, MiB / 4 + 1);
    await expect(http.bytes(new Response(stream), MiB, "Слишком большой файл: предел 1 МБ")).rejects.toThrow("Слишком большой файл: предел 1 МБ");
    expect(state.cancelled).toBe(true);
    expect(state.reads).toBe(4); // 4 × 262 145 Б > 1 МиБ: чтение остановилось на куске, превысившем предел, пятый не запрашивался
  });

  it("заголовок Content-Length выше предела отклоняется до чтения тела", async () => {
    const { stream, state } = body(1000, MiB);
    const response = new Response(stream, { headers: { "content-length": String(MiB + 1) } });
    await expect(http.bytes(response, MiB)).rejects.toThrow("Ответ сервиса превышает допустимый размер");
    expect(state.reads).toBe(0);
    expect(state.cancelled).toBe(true);
  });
});

describe("OneDrive: скачивание на границе 200 МБ", () => {
  const onedrive = (transport: (url: string, init: RequestInit) => Promise<Response>) => {
    const http = new ConnectionHttp(transport);
    return { http, provider: createProviders(http).get("oneDrive"), request: (url: string, init?: RequestInit) => transport(url, init ?? {}) };
  };
  const config = connectionConfig.parse({ name: "Drive", provider: "oneDrive", clientId: "test" });

  it("файл больше 200 МБ отклоняется по заголовку, не читаясь в память, и сообщение называет предел", async () => {
    const { stream, state } = body(100, MiB);
    const { provider, request } = onedrive(async () => new Response(stream, { headers: { "content-length": String(ONEDRIVE_MAX_BYTES + 1) } }));
    await expect(provider.download(config, "Folder/big.xlsx", "", request)).rejects.toThrow(/больше 200 МБ.*Скачайте его вручную/);
    expect(state.reads).toBe(0);
    expect(state.cancelled).toBe(true);
  });

  it("обычный файл скачивается с тем же пределом (200 МиБ передаётся в проверку тела)", async () => {
    const { http, provider, request } = onedrive(async () => new Response("содержимое"));
    const spy = vi.spyOn(http, "bytes");
    const data = await provider.download(config, "Folder/small.xlsx", "", request);
    expect(Buffer.isBuffer(data) && data.toString("utf8")).toBe("содержимое");
    expect(spy.mock.calls[0][1]).toBe(ONEDRIVE_MAX_BYTES);
    expect(ONEDRIVE_MAX_BYTES).toBe(200 * MiB);
  });
});

describe("OneDrive: загрузка на границе 200 МБ", () => {
  const setup = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-od-limit-"));
    dirs.push(dir);
    const store = new ConnectionStore(path.join(dir, "connections.json"), { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() });
    const info = store.save(connectionConfig.parse({ name: "Drive", provider: "oneDrive", clientId: "test" }));
    store.setSecret(info.id, { tokens: { access: "BEARER", expires: Date.now() + 3_600_000 } });
    const calls = { create: 0, ranges: [] as string[] };
    let size = 0;
    const transport = async (target: string, init: RequestInit) => {
      if (target.includes("createUploadSession")) {
        calls.create++;
        return json({ uploadUrl: "https://test.up.1drv.com/upload?ticket=SYNTHETIC", expirationDateTime: new Date(Date.now() + 3_600_000).toISOString() });
      }
      const range = new Headers(init.headers).get("Content-Range")!;
      calls.ranges.push(range);
      const end = Number(range.match(/-(\d+)\//)![1]);
      size = Number(range.split("/")[1]);
      return end + 1 === size ? json({ id: "file" }, 201) : json({ nextExpectedRanges: [`${end + 1}-`] }, 202);
    };
    const cx = new Connections(store, transport, async () => {}, libraryWriteOptions);
    return { dir, cx, info, calls, transport };
  };

  it("файл на один байт больше 200 МБ отклоняется до чтения и до запроса в сеть", async () => {
    const { dir, cx, info, calls } = setup();
    const file = path.join(dir, "huge.xlsx");
    const fd = fs.openSync(file, "w");
    fs.ftruncateSync(fd, ONEDRIVE_MAX_BYTES + 1); // быстрый файл нужного размера, без записи содержимого
    fs.closeSync(fd);
    await expect(cx.upload(info.id, "huge.xlsx", "", file)).rejects.toThrow("Максимальный размер загрузки — 200 МБ");
    expect(calls.create).toBe(0);
    expect(calls.ranges).toEqual([]);
    expect(fs.statSync(file).size).toBe(ONEDRIVE_MAX_BYTES + 1); // исходный файл не тронут
  });

  it("вторая линия защиты: провайдер сам отклоняет буфер больше 200 МБ, не обращаясь в сеть", async () => {
    const requests: string[] = [];
    const transport = async (target: string) => {
      requests.push(target);
      return json({});
    };
    const http = new ConnectionHttp(transport);
    const provider = createProviders(http).get("oneDrive");
    const config = connectionConfig.parse({ name: "Drive", provider: "oneDrive", clientId: "test" });
    await expect(provider.upload(config, "big.xlsx", "", Buffer.alloc(ONEDRIVE_MAX_BYTES + 1), (url) => transport(url))).rejects.toThrow(
      "Загрузка OneDrive: лимит 200 МБ",
    );
    expect(requests).toEqual([]);
  });

  it("файл ровно 200 МБ загружается целиком, фрагментами по 5 МиБ, последний фрагмент заканчивается на последнем байте", async () => {
    const { dir, cx, info, calls } = setup();
    const file = path.join(dir, "limit.xlsx");
    const fd = fs.openSync(file, "w");
    fs.ftruncateSync(fd, ONEDRIVE_MAX_BYTES);
    fs.closeSync(fd);
    const started = Date.now();
    await cx.upload(info.id, "limit.xlsx", "", file);
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(calls.create).toBe(1);
    expect(calls.ranges).toHaveLength(40);
    expect(calls.ranges[0]).toBe(`bytes 0-${5 * MiB - 1}/${ONEDRIVE_MAX_BYTES}`);
    expect(calls.ranges[39]).toBe(`bytes ${39 * 5 * MiB}-${ONEDRIVE_MAX_BYTES - 1}/${ONEDRIVE_MAX_BYTES}`);
    // фрагменты идут подряд, без пропусков и наложений
    let next = 0;
    for (const range of calls.ranges) {
      const [, from, to] = range.match(/bytes (\d+)-(\d+)\//)!.map(Number);
      expect(from).toBe(next);
      next = to + 1;
    }
    expect(next).toBe(ONEDRIVE_MAX_BYTES);
  }, 120_000);
});
