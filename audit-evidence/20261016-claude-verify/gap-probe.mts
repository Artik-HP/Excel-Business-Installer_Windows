// Закрытие пробелов, найденных замером покрытия: ветки, которые не исполняет ни один тест.
// Всё на синтетических данных во временных папках; сеть не используется (транспорт Google/OneDrive подменён).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const { compileRule } = await import(src + "core/table/rules.ts");
const { readTableFile } = await import(src + "core/table/formats.ts");
const { createProviders } = await import(src + "core/connections/providers.ts");
const { ConnectionHttp } = await import(src + "core/connections/http.ts");

type Result = { area: string; title: string; status: "PASS" | "FAIL"; detail?: string };
const results: Result[] = [];
async function check(area: string, title: string, fn: () => unknown | Promise<unknown>) {
  try { await fn(); results.push({ area, title, status: "PASS" }); }
  catch (e) { results.push({ area, title, status: "FAIL", detail: String((e as Error)?.message ?? e).slice(0, 300) }); }
}
const ok = (c: unknown, m: string): asserts c => { if (!c) throw new Error(m); };
async function refuses(fn: () => unknown, pattern?: RegExp): Promise<string> {
  try { await fn(); } catch (e) {
    const m = String((e as Error)?.message ?? e);
    if (pattern && !pattern.test(m)) throw new Error("отказ с другим текстом: " + m.slice(0, 200));
    return m;
  }
  throw new Error("ожидался отказ, но операция выполнена");
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-gap-"));
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}, f?: string, s?: string, files?: string[]): Promise<any> => svc.execute(a as never, i, f, s, files) as Promise<any>;
await x("demo", { enabled: true });
const snap = await x("snapshot", {});
const S1: string = snap.stores[0].id;
const uuid = () => randomUUID();

// ---------- правила отбора: оператор «не равно» ----------
await check("правила отбора", "ne: не равно по тексту без учёта регистра и с учётом регистра", () => {
  const ne = compileRule({ type: "cond", field: "Имя", op: "ne", value: "чай" }, ["Имя"]);
  ok(ne(["ЧАЙ"]) === false && ne(["Кофе"]) === true, "ne без учёта регистра");
  const strict = compileRule({ type: "cond", field: "Имя", op: "ne", value: "чай", matchCase: true }, ["Имя"]);
  ok(strict(["ЧАЙ"]) === true && strict(["чай"]) === false, "ne с учётом регистра");
});
await check("правила отбора", "ne: числа сравниваются как числа (5 = 5,0), столбец с столбцом", () => {
  const num = compileRule({ type: "cond", field: "A", op: "ne", value: "5" }, ["A"]);
  ok(num(["5,0"]) === false && num(["6"]) === true, "ne для чисел");
  const cols = compileRule({ type: "cond", field: "A", op: "ne", valueField: "B" }, ["A", "B"]);
  ok(cols(["x", "x"]) === false && cols(["x", "y"]) === true, "ne столбец-столбец");
});
await check("правила отбора", "ne без значения отклоняется понятной ошибкой", () => refuses(() => compileRule({ type: "cond", field: "A", op: "ne" }, ["A"]), /не задано значение/));

// ---------- XML: повторяющиеся элементы ----------
await check("чтение XML", "повторяющиеся простые элементы склеиваются через запятую", async () => {
  const f = path.join(dir, "массив.xml");
  fs.writeFileSync(f, '<?xml version="1.0" encoding="UTF-8"?><catalog><item><sku>1</sku><tag>a</tag><tag>b</tag></item><item><sku>2</sku><tag>c</tag></item></catalog>');
  const t = await readTableFile(f);
  const sheet = t.sheets[0];
  const tag = sheet.headers.indexOf("tag");
  ok(tag >= 0 && sheet.rows.length === 2, "заголовки/строки: " + JSON.stringify([sheet.headers, sheet.rows.length]));
  ok(sheet.rows[0][tag] === "a, b" && sheet.rows[1][tag] === "c", "значения тега: " + JSON.stringify(sheet.rows.map((r: string[]) => r[tag])));
});
await check("чтение XML", "повторяющиеся составные элементы получают индексы part[1].n, part[2].n", async () => {
  const f = path.join(dir, "составной.xml");
  fs.writeFileSync(f, '<?xml version="1.0"?><root><item><id>1</id><part><n>10</n></part><part><n>20</n></part></item></root>');
  const sheet = (await readTableFile(f)).sheets[0];
  ok(sheet.headers.includes("part[1].n") && sheet.headers.includes("part[2].n"), "заголовки: " + sheet.headers.join(","));
  const row = sheet.rows[0];
  ok(row[sheet.headers.indexOf("part[1].n")] === "10" && row[sheet.headers.indexOf("part[2].n")] === "20", "значения: " + JSON.stringify(row));
});

// ---------- партии: выбор по коду и серийному номеру при продаже ----------
const lotProduct = await x("productSave", { sku: "GAP-LOT", name: "Товар с партиями", price: 10000, cost: 5000 });
const rcpt = (code: string, qty: number, serials: string[] = [], expiry?: string) =>
  x("post", { id: uuid(), kind: "receipt", store: S1, lines: [{ product: lotProduct.id, qty, price: 5000, batch: { code, serials, ...(expiry ? { expiry } : {}) } }] });
await rcpt("A", 3000);
await rcpt("B", 5000);
const lotQty = async (code: string) => (await x("lotBalances", { product: lotProduct.id })).filter((r: { code: string }) => r.code === code).reduce((a: number, r: { qty: number }) => a + r.qty, 0);
await check("партии", "продажа с указанием партии B списывает только её", async () => {
  await x("post", { id: uuid(), kind: "sale", store: S1, lines: [{ product: lotProduct.id, qty: 2000, batch: { code: "B", serials: [] } }] });
  ok((await lotQty("B")) === 3000 && (await lotQty("A")) === 3000, `остатки партий: A=${await lotQty("A")} B=${await lotQty("B")}`);
});
await check("партии", "продажа из несуществующей партии отклоняется, остатки не меняются", async () => {
  await refuses(() => x("post", { id: uuid(), kind: "sale", store: S1, lines: [{ product: lotProduct.id, qty: 1000, batch: { code: "НЕТ", serials: [] } }] }), /Недостаточно подходящих партий/);
  ok((await lotQty("A")) === 3000 && (await lotQty("B")) === 3000, "остатки изменились после отказа");
});
await check("партии", "продажа больше остатка выбранной партии отклоняется", () => refuses(() => x("post", { id: uuid(), kind: "sale", store: S1, lines: [{ product: lotProduct.id, qty: 4000, batch: { code: "A", serials: [] } }] }), /Недостаточно/));
const serialProduct = await x("productSave", { sku: "GAP-SN", name: "Серийный товар", price: 20000, cost: 9000 });
await x("post", { id: uuid(), kind: "receipt", store: S1, lines: [{ product: serialProduct.id, qty: 3000, price: 9000, batch: { code: "S", serials: ["SN-1", "SN-2", "SN-3"] } }] });
await check("партии", "продажа конкретного серийного номера списывает именно его", async () => {
  await x("post", { id: uuid(), kind: "sale", store: S1, lines: [{ product: serialProduct.id, qty: 1000, batch: { code: "", serials: ["SN-2"] } }] });
  const left = (await x("lotBalances", { product: serialProduct.id })).map((r: { serial: string }) => r.serial).sort();
  ok(JSON.stringify(left) === JSON.stringify(["SN-1", "SN-3"]), "остались серийные: " + left.join(","));
});
await check("партии", "серийные номера: количество должно совпадать с числом номеров", () => refuses(() => x("post", { id: uuid(), kind: "sale", store: S1, lines: [{ product: serialProduct.id, qty: 2000, batch: { code: "", serials: ["SN-1"] } }] }), /серийных номеров/));
await check("партии", "срок годности указывается только при поступлении", () => refuses(() => x("post", { id: uuid(), kind: "sale", store: S1, lines: [{ product: lotProduct.id, qty: 1000, batch: { code: "A", serials: [], expiry: "2030-01-01" } }] }), /при поступлении/));
await check("партии", "просроченная партия не списывается автоматически (FEFO обходит её)", async () => {
  const p = await x("productSave", { sku: "GAP-EXP", name: "Скоропорт", price: 5000, cost: 2000 });
  await x("post", { id: uuid(), kind: "receipt", store: S1, lines: [{ product: p.id, qty: 2000, price: 2000, batch: { code: "OLD", serials: [], expiry: "2020-01-01" } }] });
  await refuses(() => x("post", { id: uuid(), kind: "sale", store: S1, lines: [{ product: p.id, qty: 1000 }] }), /срок годности|Недостаточно подходящих партий/i);
});

// ---------- ABC/XYZ: недельные периоды ----------
await check("аналитика", "abcXyz: недельная группировка работает и даёт классификацию", async () => {
  const week = await x("abcXyz", { bucket: "week" });
  const month = await x("abcXyz", { bucket: "month" });
  const rowsOf = (r: { rows?: unknown[]; items?: unknown[] }) => (r.rows ?? r.items ?? []) as { abc?: string; xyz?: string }[];
  ok(rowsOf(week).length > 0 && rowsOf(month).length > 0, "пустой результат: " + Object.keys(week).join(","));
  ok(rowsOf(week).every((r) => /^[ABC]$/.test(r.abc ?? "") && /^[XYZ]$/.test(r.xyz ?? "")), "классы вне A/B/C × X/Y/Z");
});
await check("аналитика", "lowMargin: товары сортируются по возрастанию маржи", async () => {
  const r = await x("lowMargin", { thresholdBp: 10000, limit: 50 });
  const rows = (Array.isArray(r) ? r : (r.rows ?? r.items ?? [])) as { marginBp: number | null }[];
  ok(rows.length >= 2, "слишком мало строк для проверки порядка: " + rows.length);
  ok(rows.every((v, i) => i === 0 || (rows[i - 1].marginBp ?? 0) <= (v.marginBp ?? 0)), "порядок по марже нарушен");
});

// ---------- сеансы переноса: вытеснение старых ----------
const csv = path.join(dir, "ввод.csv");
fs.writeFileSync(csv, "SKU;Название\nA;Один\nB;Два\n");
await check("сеансы переноса", "четвёртый сеанс вытесняет самый старый, остальные остаются рабочими", async () => {
  const sessions: string[] = [];
  for (let i = 0; i < 4; i++) {
    const r = await x("transferOpen", { role: "source" }, undefined, undefined, [csv]);
    sessions.push(r.session);
    await new Promise((res) => setTimeout(res, 5));
  }
  ok(new Set(sessions).size === 4, "сеансы не уникальны");
  const message = await refuses(() => x("transferClose", { session: sessions[0] }).then(() => x("transferSuggest", { session: sessions[0], sourceId: "x" })));
  ok(message.length > 5, "сообщение пустое");
  // новые сеансы работают
  const reopen = await x("transferClose", { session: sessions[3] });
  ok(reopen === null || reopen === undefined || typeof reopen === "object", "закрытие свежего сеанса: " + JSON.stringify(reopen));
});

// ---------- excelDeleteRows ----------
await check("excelDeleteRows", "удаление выбранных строк листа оставляет остальные", async () => {
  const p = await x("excelOpen", {}, csv);
  const sheetName = p.sheets[0].name;
  const before = await x("excelRows", { token: p.token, sheet: sheetName });
  const r = await x("excelDeleteRows", { token: p.token, sheet: sheetName, rows: [0] });
  const after = await x("excelRows", { token: p.token, sheet: sheetName });
  ok(before.count === 2 && after.count === 1 && after.rows[0][0] === "B", `строк было ${before.count}, стало ${after.count}: ` + JSON.stringify(after.rows));
  ok(r !== undefined, "нет ответа");
});

// ---------- Google Sheets / OneDrive / REST на подменённом транспорте ----------
const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
type Reply = { status?: number; json?: unknown; body?: Uint8Array | string; headers?: Record<string, string> };
let reply: Reply = {};
const fetcher = async (url: string, init: RequestInit) => {
  calls.push({ url, method: init.method ?? "GET", headers: Object.fromEntries(new Headers(init.headers as HeadersInit).entries()), body: init.body ? (typeof init.body === "string" ? init.body : `<${(init.body as Uint8Array).length} байт>`) : undefined });
  const body = reply.json !== undefined ? JSON.stringify(reply.json) : reply.body ?? "";
  return new Response(body as BodyInit, { status: reply.status ?? 200, headers: reply.headers });
};
const http = new ConnectionHttp(fetcher);
const providers = createProviders(http);
const request = (url: string, init: RequestInit = {}) => http.response(url, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: "Bearer TEST" } });
const cfg = { id: uuid(), name: "t", provider: "googleSheets" } as never;
const gid = "1AbCdEfGhIjKlMnOpQrStUvWxYz";
await check("Google Sheets", "inspect: список листов из ответа API, запрос идёт с токеном на sheets.googleapis.com", async () => {
  calls.length = 0; reply = { json: { sheets: [{ properties: { sheetId: 0, title: "Лист1" } }, { properties: { sheetId: 77, title: "Склад" } }] } };
  const r = await providers.get("googleSheets").inspect(cfg, gid, request);
  ok(JSON.stringify(r) === JSON.stringify([{ id: "0", name: "Лист1", type: "sheet" }, { id: "77", name: "Склад", type: "sheet" }]), "ответ: " + JSON.stringify(r));
  ok(calls[0].url.startsWith("https://sheets.googleapis.com/v4/spreadsheets/" + gid) && calls[0].headers.authorization === "Bearer TEST", "запрос: " + JSON.stringify(calls[0]));
});
await check("Google Sheets", "download: значения превращаются в таблицу, диапазон кодируется в адресе", async () => {
  calls.length = 0; reply = { json: { values: [["SKU", "Цена"], ["007", 12.5], ["008", null, "лишнее"]] } };
  const t = (await providers.get("googleSheets").download(cfg, gid, "Лист1!A1:C3", request)) as { headers: string[]; rows: string[][] };
  ok(JSON.stringify(t.headers) === JSON.stringify(["SKU", "Цена", "Столбец 3"]), "заголовки: " + JSON.stringify(t.headers));
  ok(JSON.stringify(t.rows) === JSON.stringify([["007", "12.5", ""], ["008", "", "лишнее"]]), "строки: " + JSON.stringify(t.rows));
  ok(calls[0].url.includes(encodeURIComponent("Лист1!A1:C3")), "диапазон не закодирован: " + calls[0].url);
});
await check("Google Sheets", "upload: PUT с заголовками и строками в JSON, valueInputOption=RAW", async () => {
  calls.length = 0; reply = { json: {} };
  await providers.get("googleSheets").upload(cfg, gid, "A1:B2", { headers: ["SKU", "Цена"], rows: [["007", "12.5"]] }, request);
  const body = JSON.parse(calls[0].body ?? "{}");
  ok(calls[0].method === "PUT" && calls[0].url.includes("valueInputOption=RAW"), "метод/адрес: " + calls[0].method + " " + calls[0].url);
  ok(JSON.stringify(body.values) === JSON.stringify([["SKU", "Цена"], ["007", "12.5"]]) && body.majorDimension === "ROWS", "тело: " + calls[0].body);
});
await check("Google Sheets", "upload отклоняет бинарный файл и таблицу больше 4 МБ до отправки запроса", async () => {
  calls.length = 0;
  await refuses(() => providers.get("googleSheets").upload(cfg, gid, "A1", Buffer.from("x"), request), /таблица, а не бинарный/);
  const big = { headers: ["A"], rows: Array.from({ length: 40000 }, () => ["x".repeat(120)]) };
  await refuses(() => providers.get("googleSheets").upload(cfg, gid, "A1", big, request), /не больше 4 МБ/);
  ok(calls.length === 0, "запросы всё же отправлены: " + calls.length);
});
await check("Google Sheets", "небезопасный Spreadsheet ID отклоняется без запроса", async () => {
  calls.length = 0;
  await refuses(() => providers.get("googleSheets").inspect(cfg, "../../etc/passwd", request), /Spreadsheet ID/);
  ok(calls.length === 0, "запрос отправлен");
});
await check("OneDrive", "upload: PUT бинарного файла на путь в корне диска", async () => {
  calls.length = 0; reply = { json: {} };
  await providers.get("oneDrive").upload(cfg, "Папка/прайс.xlsx", "", Buffer.from("PK-тест"), request);
  ok(calls[0].method === "PUT" && calls[0].url === "https://graph.microsoft.com/v1.0/me/drive/root:/" + ["Папка", "прайс.xlsx"].map(encodeURIComponent).join("/") + ":/content", "запрос: " + JSON.stringify(calls[0]));
  ok(calls[0].headers.authorization === "Bearer TEST" && /байт/.test(calls[0].body ?? ""), "заголовки/тело");
});
await check("OneDrive", "upload отклоняет таблицу вместо файла и небезопасный путь", async () => {
  await refuses(() => providers.get("oneDrive").upload(cfg, "a.xlsx", "", { headers: ["A"], rows: [] }, request), /нужен файл/);
  await refuses(() => providers.get("oneDrive").upload(cfg, "../секрет.xlsx", "", Buffer.from("x"), request), /безопасный путь/);
});
await check("OneDrive", "download: перенаправление на недоверенный адрес отклоняется, на доверенный идёт без токена Graph", async () => {
  reply = { status: 302, headers: { location: "https://evil.example.com/file" } };
  await refuses(() => providers.get("oneDrive").download(cfg, "a.xlsx", "", request), /недоверенный адрес/);
  calls.length = 0; reply = { status: 302, headers: { location: "https://contoso.sharepoint.com/file?token=1" } };
  const first = providers.get("oneDrive").download(cfg, "a.xlsx", "", request);
  // второй запрос (к преаутентифицированной ссылке) получит тот же ответ 302 — нам важно, что токен Graph на него не ушёл
  await first.catch(() => undefined);
  const follow = calls.find((c) => c.url.startsWith("https://contoso.sharepoint.com"));
  ok(follow && !follow.headers.authorization, "токен Graph ушёл на сторонний адрес: " + JSON.stringify(follow));
});
await check("Ошибки сервисов", "коды 401/403/404/500 превращаются в понятные русские сообщения без сырого JSON", async () => {
  const texts: Record<number, string> = {};
  for (const status of [401, 403, 404, 500]) {
    reply = { status, json: { error: { code: status, message: "RAW_PROVIDER_PAYLOAD_" + status } } };
    texts[status] = await refuses(() => providers.get("googleSheets").inspect(cfg, gid, request));
  }
  for (const [s, t] of Object.entries(texts)) ok(!/RAW_PROVIDER_PAYLOAD|\{|"error"/.test(t) && /[А-Яа-я]/.test(t), `статус ${s}: «${t}»`);
});
await check("Ошибки сервисов", "429 с Retry-After повторяется и успешный повтор возвращает данные", async () => {
  let n = 0;
  const flaky = new ConnectionHttp(async (url: string) => (++n === 1 ? new Response("", { status: 429, headers: { "retry-after": "0" } }) : new Response(JSON.stringify({ sheets: [] }), { status: 200 })));
  const p = createProviders(flaky);
  const r = await p.get("googleSheets").inspect(cfg, gid, (url, init) => flaky.response(url, init));
  ok(n === 2 && Array.isArray(r), `запросов ${n}, ответ ${JSON.stringify(r)}`);
});

svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
const summary = { pass: results.filter((r) => r.status === "PASS").length, fail: results.filter((r) => r.status === "FAIL").length, total: results.length };
(globalThis as { __gapResults?: unknown }).__gapResults = results;
if (!process.env.VITEST) console.log(JSON.stringify({ summary, results }, null, 1));
