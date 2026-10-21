// D-9: загрузка таблицы из облака в .csv/.tsv должна учитывать настройки записи (разделитель, кодировка, BOM).
// Проба воспроизводит РЕАЛЬНУЮ цепочку классов без живого облака: Service во временной папке (настоящая база настроек),
// Connections с подменённым транспортом (REST-ответ), разовая загрузка и загрузка по профилю синхронизации.
// Четвёртым аргументом Connections передаётся источник настроек записи так, как это делает main.ts (запрос к рабочему
// потоку): в коде ДО исправления лишний аргумент игнорируется — проба показывает дефект; ПОСЛЕ исправления — применяется.
// Ожидания считаются независимо от исправляемого кода: собственный разбор CSV и собственные правила кодировки.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const { Connections } = await import(src + "core/connections/index.ts");
const { ConnectionStore } = await import(src + "core/connections/store.ts");
const { SyncProfiles } = await import(src + "core/connections/sync.ts");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "sf-d9-"));
const data = path.join(root, "profile");
fs.mkdirSync(data);
const svc = new Service(data);

// Данные «из облака»: артикул с ведущими нулями, кириллица, разделители и кавычки внутри значений, перенос строки.
const REST = [
  { SKU: "007", Name: "Чай «Эрл Грей»", Note: 'a;b|c,d "кавычки"\nвторая строка' },
  { SKU: "0123", Name: "Кофе", Note: "обычный" },
];
const headers = ["SKU", "Name", "Note"];
const expectedRows = REST.map((r) => [r.SKU, r.Name, r.Note]);

const store = new ConnectionStore(path.join(data, "vault.json"), {
  available: () => true,
  encrypt: (s: string) => Buffer.from(s),
  decrypt: (b: Buffer) => b.toString(),
});
const id = store.save({ name: "REST", provider: "rest", baseUrl: "http://127.0.0.1:9999/", clientId: "", tenant: "common" }).id;
// Как main.ts: настройки записи запрашиваются у рабочего потока (здесь — у того же Service) один раз на операцию.
let optionCalls = 0;
const fromWorker = async (extension: string) => {
  optionCalls++;
  return svc.execute("textWriteOptions", { extension });
};
const connections = new (Connections as any)(
  store,
  async () => new Response(JSON.stringify(REST), { headers: { "content-type": "application/json" } }),
  async () => {},
  fromWorker,
);
const profiles = new SyncProfiles(data, connections);

// ---- независимые ожидания
type Combo = { name: string; delimiter: ";" | "," | "\t" | "|"; encoding: "utf-8-bom" | "utf-8" | "windows-1251" };
const combos: Combo[] = [
  { name: "по умолчанию", delimiter: ";", encoding: "utf-8-bom" },
  { name: "запятая + UTF-8 с BOM", delimiter: ",", encoding: "utf-8-bom" },
  { name: "«|» + windows-1251", delimiter: "|", encoding: "windows-1251" },
  { name: "табуляция + UTF-8 без BOM", delimiter: "\t", encoding: "utf-8" },
];
const decode = (bytes: Buffer, encoding: Combo["encoding"]) => {
  if (encoding === "windows-1251") return new TextDecoder("windows-1251").decode(bytes);
  return bytes.toString("utf8").replace(/^﻿/, "");
};
/** Независимый разбор CSV (RFC 4180): поля в кавычках, удвоенные кавычки, разделитель и переносы внутри поля. */
function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delimiter) { row.push(field); field = ""; }
    else if (c === "\r") continue;
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}
const hex = (b: Buffer, n = 8) => [...b.subarray(0, n)].map((x) => x.toString(16).padStart(2, "0")).join(" ");
let failures = 0;
function check(label: string, file: string, wantDelimiter: string, wantEncoding: Combo["encoding"]) {
  const bytes = fs.readFileSync(file);
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const problems: string[] = [];
  if (hasBom !== (wantEncoding === "utf-8-bom")) problems.push(`BOM: ${hasBom ? "есть" : "нет"}, ожидалось ${wantEncoding === "utf-8-bom" ? "есть" : "нет"}`);
  const text = decode(bytes, wantEncoding);
  const parsed = parseCsv(text, wantDelimiter);
  const wantAll = [headers, ...expectedRows];
  if (JSON.stringify(parsed) !== JSON.stringify(wantAll)) problems.push(`разбор с разделителем ${JSON.stringify(wantDelimiter)} и кодировкой ${wantEncoding} не даёт исходных данных (получено строк: ${parsed.length}, полей в первой: ${parsed[0]?.length})`);
  const ok = problems.length === 0;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label.padEnd(46)} байты: ${hex(bytes)}${ok ? "" : "\n        " + problems.join("\n        ")}`);
}

for (const combo of combos) {
  await svc.execute("settings", { language: "ru", theme: "light", currency: "UAH", autoBackup: "off", csvDelimiter: combo.delimiter, csvEncoding: combo.encoding });
  console.log(`\n== настройки: ${combo.name}`);
  const csv = path.join(root, `once-${combos.indexOf(combo)}.csv`);
  await connections.download(id, "data", "", csv);
  check(".csv, разовая загрузка", csv, combo.delimiter, combo.encoding);
  const tsv = path.join(root, `once-${combos.indexOf(combo)}.tsv`);
  await connections.download(id, "data", "", tsv);
  check(".tsv, разовая загрузка (разделитель всегда табуляция)", tsv, "\t", combo.encoding);
  const profileFile = path.join(root, `sync-${combos.indexOf(combo)}.csv`);
  const list = await profiles.save({ id, direction: "download", resource: "data", range: "" }, profileFile);
  await profiles.run(list[list.length - 1].id);
  check(".csv, профиль синхронизации", profileFile, combo.delimiter, combo.encoding);
}
// .xlsx не должен зависеть от настроек CSV и не должен требовать запроса настроек
const before = optionCalls;
const xlsx = path.join(root, "once.xlsx");
await connections.download(id, "data", "", xlsx);
const xlsxHead = fs.readFileSync(xlsx).subarray(0, 2).toString("latin1");
console.log(`\n.xlsx: сигнатура ${JSON.stringify(xlsxHead)} (ожидается "PK"); запросов настроек для .xlsx: ${optionCalls - before} (ожидается 0)`);
if (xlsxHead !== "PK" || optionCalls - before !== 0) failures++;
console.log(`\nИТОГ: ${failures === 0 ? "дефекта нет" : `ДЕФЕКТ ВОСПРОИЗВЕДЁН, расхождений: ${failures}`}; запросов настроек у «рабочего потока»: ${optionCalls}`);
svc.db.close();
fs.rmSync(root, { recursive: true, force: true });
process.exit(failures === 0 ? 0 : 1);
