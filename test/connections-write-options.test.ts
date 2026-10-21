import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Service } from "../src/core/service";
import { Connections } from "../src/core/connections";
import { ConnectionStore } from "../src/core/connections/store";
import { SyncProfiles } from "../src/core/connections/sync";
import { readTableFile } from "../src/core/table/formats";
import { actions } from "../src/shared/contracts";
import { parseTextWriteOptions } from "../src/shared/system";
import { capabilityOf, internalActions } from "../src/shared/permissions";
import { decodeCsv, hasUtf8Bom, parseCsv, teaBytes, type CsvEncoding } from "./helpers/csv-oracle";

// D-9 (проход 2, 19.10.2026): загрузка таблицы из облака в .csv/.tsv — и разовая, и по профилю синхронизации —
// писала файл с параметрами библиотеки по умолчанию (`;`, UTF-8 с BOM), а не с разделителем и кодировкой из «Настроек».
// Настройки лежат в базе рабочего потока, а файл пишет основной процесс: он запрашивает параметры служебным
// действием `textWriteOptions`. Здесь проверяется настоящая цепочка классов: Service (база настроек во временной папке),
// Connections с подменённым транспортом (REST-ответ), SyncProfiles и писатель файлов; ожидания считаются независимо
// (собственный разбор CSV по RFC 4180, собственные байты кириллицы для windows-1251: test/helpers/csv-oracle.ts).

type Delimiter = ";" | "," | "\t" | "|";
const REST = [
  { SKU: "007", Name: "Чай «Эрл Грей»", Note: 'a;b|c,d "кавычки"\nвторая строка' },
  { SKU: "0123", Name: "Кофе", Note: "обычный" },
  { SKU: "A-9", Name: "Формула", Note: "=1+1" },
];
const HEADERS = ["SKU", "Name", "Note"];
// Защита от формул сохраняется: «=1+1» записывается как текст с апострофом (параметр neutralize остаётся включённым).
const EXPECTED = REST.map((r) => [r.SKU, r.Name, r.Note.startsWith("=") ? "'" + r.Note : r.Note]);

const cipher = {
  available: () => true,
  encrypt: (s: string) => Buffer.from(s),
  decrypt: (b: Buffer) => b.toString(),
};
const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const svc of services.splice(0)) {
    svc.workflow.dispose();
    svc.db.close();
  }
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function harness(options?: { source?: (extension: string) => Promise<unknown> }) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "sf-d9-")));
  dirs.push(root);
  const data = path.join(root, "profile");
  fs.mkdirSync(data);
  const svc = new Service(data);
  services.push(svc);
  const store = new ConnectionStore(path.join(data, "vault.json"), cipher);
  const id = store.save({ name: "REST", provider: "rest", baseUrl: "http://127.0.0.1:9999/", clientId: "", tenant: "common" }).id;
  const calls: string[] = [];
  const connections = new Connections(
    store,
    async () => new Response(JSON.stringify(REST), { headers: { "content-type": "application/json" } }),
    async () => {},
    // Как main.ts: запрос к рабочему потоку (здесь — к тому же Service) один раз на загрузку.
    async (extension) => {
      calls.push(extension);
      const answer = options?.source ? await options.source(extension) : await svc.execute("textWriteOptions", { extension });
      return parseTextWriteOptions(answer);
    },
  );
  const profiles = new SyncProfiles(data, connections);
  const configure = (delimiter: Delimiter, encoding: CsvEncoding, extra: { csvDecimal?: "auto" | "comma" | "dot" } = {}) =>
    svc.execute("settings", { language: "ru", theme: "light", currency: "UAH", autoBackup: "off", csvDelimiter: delimiter, csvEncoding: encoding, ...extra });
  return { root, data, svc, id, calls, connections, profiles, configure };
}

function expectFile(file: string, delimiter: string, encoding: CsvEncoding) {
  const bytes = fs.readFileSync(file);
  expect(hasUtf8Bom(bytes), "BOM").toBe(encoding === "utf-8-bom");
  expect(bytes.includes(teaBytes(encoding)), "кириллица в нужной кодировке").toBe(true);
  expect(parseCsv(decodeCsv(bytes, encoding), delimiter)).toEqual([HEADERS, ...EXPECTED]);
}

const COMBOS: { name: string; delimiter: Delimiter; encoding: CsvEncoding }[] = [
  { name: "по умолчанию («;», UTF-8 с BOM)", delimiter: ";", encoding: "utf-8-bom" },
  { name: "запятая, UTF-8 с BOM", delimiter: ",", encoding: "utf-8-bom" },
  { name: "«|», windows-1251", delimiter: "|", encoding: "windows-1251" },
  { name: "табуляция, UTF-8 без BOM", delimiter: "\t", encoding: "utf-8" },
];

describe("загрузка из облака в файл пишет таблицу по настройкам программы (D-9)", () => {
  it.each(COMBOS)("разовая загрузка и профиль синхронизации: $name", async ({ delimiter, encoding }) => {
    const h = harness();
    await h.configure(delimiter, encoding);
    const csv = path.join(h.root, "once.csv");
    await h.connections.download(h.id, "data", "", csv);
    expectFile(csv, delimiter, encoding);
    // .tsv всегда разделён табуляцией, кодировка и BOM — из настроек
    const tsv = path.join(h.root, "once.tsv");
    await h.connections.download(h.id, "data", "", tsv);
    expectFile(tsv, "\t", encoding);
    const profile = path.join(h.root, "sync.csv");
    const list = await h.profiles.save({ id: h.id, direction: "download", resource: "data", range: "" }, profile);
    await h.profiles.run(list[0].id);
    expectFile(profile, delimiter, encoding);
    // второе мнение: собственный читатель программы возвращает те же значения, артикулы с нулями остаются текстом
    const read = await readTableFile(csv);
    const sheet = read.sheets[0];
    expect(sheet.headers).toEqual(HEADERS);
    expect(sheet.rows.map((r) => r[0])).toEqual(["007", "0123", "A-9"]);
  });

  it("настройки, изменённые между двумя загрузками, действуют со следующей операции", async () => {
    const h = harness();
    const file = path.join(h.root, "table.csv");
    await h.configure(";", "utf-8-bom");
    await h.connections.download(h.id, "data", "", file);
    expectFile(file, ";", "utf-8-bom");
    await h.configure("|", "windows-1251");
    await h.connections.download(h.id, "data", "", file);
    expectFile(file, "|", "windows-1251");
    await h.configure(",", "utf-8");
    await h.connections.download(h.id, "data", "", file);
    expectFile(file, ",", "utf-8");
    // прежние версии файла сохраняются копиями перед заменой (это поведение не менялось)
    expect(fs.readdirSync(h.root).filter((f) => f.includes("before-sync")).length).toBe(2);
  });

  it("настройки меняются и мимо действия «settings» (замена базы, ручная правка): значения читаются из базы в момент загрузки", async () => {
    const h = harness();
    await h.configure(";", "utf-8-bom");
    const file = path.join(h.root, "table.csv");
    await h.connections.download(h.id, "data", "", file);
    expectFile(file, ";", "utf-8-bom");
    h.svc.db.run("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", "csvDelimiter", "|");
    h.svc.db.run("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", "csvEncoding", "windows-1251");
    await h.connections.download(h.id, "data", "", file);
    expectFile(file, "|", "windows-1251");
  });

  it("настройки запрашиваются один раз на загрузку и только для текстовых файлов; XLSX не зависит от них", async () => {
    const h = harness();
    await h.configure("|", "windows-1251");
    await h.connections.download(h.id, "data", "", path.join(h.root, "a.csv"));
    await h.connections.download(h.id, "data", "", path.join(h.root, "b.TSV"));
    expect(h.calls).toEqual([".csv", ".tsv"]);
    const xlsx = path.join(h.root, "c.xlsx");
    await h.connections.download(h.id, "data", "", xlsx);
    expect(h.calls).toEqual([".csv", ".tsv"]);
    expect(fs.readFileSync(xlsx).subarray(0, 2).toString("latin1")).toBe("PK");
    // книга читается обратно теми же значениями, артикулы с нулями остаются текстом
    const read = await readTableFile(xlsx);
    expect(read.sheets[0].rows.map((r) => r[0])).toEqual(["007", "0123", "A-9"]);
  });

  it("если настройки получить не удалось, загрузка останавливается ошибкой: файла нет, копий нет, прежний файл не тронут", async () => {
    const failing = harness({ source: async () => Promise.reject(new Error("Рабочий процесс остановлен. Перезапустите StoreFlow.")) });
    const fresh = path.join(failing.root, "fresh.csv");
    await expect(failing.connections.download(failing.id, "data", "", fresh)).rejects.toThrow("Рабочий процесс остановлен");
    expect(fs.existsSync(fresh)).toBe(false);
    const existing = path.join(failing.root, "existing.csv");
    fs.writeFileSync(existing, "прежнее содержимое");
    await expect(failing.connections.download(failing.id, "data", "", existing)).rejects.toThrow("Рабочий процесс остановлен");
    expect(fs.readFileSync(existing, "utf8")).toBe("прежнее содержимое");
    expect(fs.readdirSync(failing.root).filter((f) => f.includes("before-sync") || f.endsWith(".tmp"))).toEqual([]);
    // та же защита для профиля синхронизации: сбой фиксируется в журнале профиля и файл остаётся прежним
    const list = await failing.profiles.save({ id: failing.id, direction: "download", resource: "data", range: "" }, existing);
    await expect(failing.profiles.run(list[0].id)).rejects.toThrow("Рабочий процесс остановлен");
    expect(failing.profiles.list()[0].lastRun?.ok).toBe(false);
    expect(fs.readFileSync(existing, "utf8")).toBe("прежнее содержимое");
  });

  it("повреждённый или неожиданный ответ настроек не превращается в произвольные параметры записи", async () => {
    for (const bad of [null, undefined, "csv", {}, { delimiter: "xyz", encoding: "utf-8", bom: true, decimal: "," }, { encoding: "latin1", bom: true, decimal: "." }, { encoding: "utf-8", bom: "yes", decimal: "." }, { encoding: "utf-8", bom: true, decimal: ".", currency: "UAH" }]) {
      const h = harness({ source: async () => bad });
      const file = path.join(h.root, "x.csv");
      await expect(h.connections.download(h.id, "data", "", file), JSON.stringify(bad)).rejects.toThrow("Настройки записи CSV недоступны или повреждены");
      expect(fs.existsSync(file)).toBe(false);
    }
  });

  it("файл занят другой программой: понятная ошибка вместо «EBUSY: …», прежнее содержимое цело, временных файлов нет", async () => {
    const h = harness();
    await h.configure(";", "utf-8-bom");
    const target = path.join(h.root, "Остатки.csv");
    fs.writeFileSync(target, "прежнее содержимое");
    const spy = vi.spyOn(fsp, "rename").mockImplementation(async (from) => {
      throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${String(from)}' -> '${target}'`), { code: "EBUSY" });
    });
    await expect(h.connections.download(h.id, "data", "", target)).rejects.toThrow(/Файл «Остатки\.csv» занят другой программой/);
    spy.mockRestore();
    expect(fs.readFileSync(target, "utf8")).toBe("прежнее содержимое");
    expect(fs.readdirSync(h.root).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("защита от формул и кавычки сохраняются при любых настройках: «=1+1» записывается текстом", async () => {
    const h = harness();
    await h.configure("|", "windows-1251");
    const file = path.join(h.root, "x.csv");
    await h.connections.download(h.id, "data", "", file);
    const text = decodeCsv(fs.readFileSync(file), "windows-1251");
    expect(text).toContain("'=1+1");
    expect(text).not.toMatch(/(^|\|)=1\+1/m);
  });
});

describe("служебное действие textWriteOptions", () => {
  it("по умолчанию возвращает параметры по умолчанию (контракт отсутствующих настроек)", async () => {
    const h = harness();
    expect(await h.svc.execute("textWriteOptions", { extension: ".csv" })).toEqual({ delimiter: ";", encoding: "utf-8", bom: true, decimal: "," });
    // TSV: разделитель всегда табуляция (его не отдаём), десятичный знак «автоматически» — точка
    expect(await h.svc.execute("textWriteOptions", { extension: ".tsv" })).toEqual({ encoding: "utf-8", bom: true, decimal: "." });
  });

  it("отражает настройки сразу после сохранения и отдаёт только четыре параметра записи, а не настройки целиком", async () => {
    const h = harness();
    await h.configure("|", "windows-1251", { csvDecimal: "comma" });
    const answer = (await h.svc.execute("textWriteOptions", { extension: ".csv" })) as Record<string, unknown>;
    expect(answer).toEqual({ delimiter: "|", encoding: "windows-1251", bom: false, decimal: "," });
    expect(Object.keys(answer).sort()).toEqual(["bom", "decimal", "delimiter", "encoding"]);
    await h.configure(";", "utf-8", { csvDecimal: "dot" });
    expect(await h.svc.execute("textWriteOptions", { extension: ".csv" })).toEqual({ delimiter: ";", encoding: "utf-8", bom: false, decimal: "." });
  });

  it("принимает только расширение файла: пути, пустое значение и слишком длинные значения отклоняются схемой", () => {
    const schema = actions.textWriteOptions;
    for (const bad of ["", ".", "csv", "..", ".a/b", ".a\\b", ".c sv", ".toolongextension", 1])
      expect(schema.safeParse({ extension: bad }).success, JSON.stringify(bad)).toBe(false);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse(null).success).toBe(false);
    expect(schema.parse({ extension: " .CSV " })).toEqual({ extension: ".csv" });
    expect(schema.parse({ extension: ".tsv" })).toEqual({ extension: ".tsv" });
  });

  it("служебное: окно его вызвать не может, и ни одно право роли его не открывает", () => {
    // main отклоняет действия из `internalActions` для окна до любой проверки ролей (см. test/ui/connections.spec.ts)
    expect(internalActions as readonly string[]).toContain("textWriteOptions");
    expect(capabilityOf("textWriteOptions")).toBeUndefined();
  });
});

describe("проверка ответа рабочего потока", () => {
  it("принимает допустимые наборы параметров", () => {
    for (const ok of [
      { delimiter: ";", encoding: "utf-8", bom: true, decimal: "," },
      { delimiter: "|", encoding: "windows-1251", bom: false, decimal: "." },
      { encoding: "utf-8", bom: false, decimal: "." },
      { delimiter: "\t", encoding: "utf-8", bom: true, decimal: "." },
    ])
      expect(parseTextWriteOptions(ok)).toEqual(ok);
  });
  it("отклоняет неизвестные значения, лишние поля и неверные типы", () => {
    for (const bad of [null, 5, [], { delimiter: ";" }, { delimiter: "ab", encoding: "utf-8", bom: true, decimal: "." }, { encoding: "utf-16le", bom: true, decimal: "." }, { encoding: "utf-8", bom: 1, decimal: "." }, { encoding: "utf-8", bom: true, decimal: ";" }, { encoding: "utf-8", bom: true, decimal: ".", extra: 1 }])
      expect(() => parseTextWriteOptions(bad), JSON.stringify(bad)).toThrow("Настройки записи CSV недоступны или повреждены");
  });
});
