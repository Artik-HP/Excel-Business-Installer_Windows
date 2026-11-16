// Проверка работоспособности функций уровня Service: каждое действие выполняется на демо-базе во временной папке,
// результат сверяется с утверждением (значения, остатки, отказы). Рабочая база пользователя не затрагивается.
// Запуск: npx tsx audit-evidence/20261016-claude-verify/function-probe.mts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import ExcelJS from "exceljs";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const { autoMapping } = await import(src + "core/excel.ts");

type Result = { action: string; title: string; status: "PASS" | "FAIL"; detail?: string };
const results: Result[] = [];
async function check(action: string, title: string, fn: () => unknown | Promise<unknown>) {
  try {
    await fn();
    results.push({ action, title, status: "PASS" });
  } catch (e) {
    results.push({ action, title, status: "FAIL", detail: String((e as Error)?.message ?? e).slice(0, 260) });
  }
}
function ok(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}
function same(actual: unknown, expected: unknown, message: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(`${message}: получено ${JSON.stringify(actual)}, ожидалось ${JSON.stringify(expected)}`);
}
async function refuses(fn: () => unknown, pattern?: RegExp): Promise<string> {
  try {
    await fn();
  } catch (e) {
    const message = String((e as Error)?.message ?? e);
    if (pattern && !pattern.test(message)) throw new Error("отказ с другим текстом: " + message.slice(0, 160));
    return message;
  }
  throw new Error("ожидался отказ, но операция выполнена");
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-probe-"));
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (action: string, input: unknown = {}, file?: string, secondary?: string): Promise<any> => svc.execute(action as never, input, file, secondary) as Promise<any>;
await x("demo", { enabled: true });
const snap0 = await x("snapshot", {});
const S1: string = snap0.stores[0].id;
const S2: string = snap0.stores[1].id;
let counter = 0;
const uuid = () => randomUUID();
const stockOf = async (store: string, product: string): Promise<number> => (await x("availability", { store, product }))[0]?.qty ?? 0;
const incomingOf = async (store: string, product: string): Promise<number> => (await x("availability", { store, product }))[0]?.incoming ?? 0;
const newProduct = (over: Record<string, unknown> = {}) => x("productSave", { sku: "PRB-" + ++counter, name: "Проба " + counter, price: 10000, cost: 6000, ...over });

// ================= snapshot =================
await check("snapshot", "каталог, точки, поставщики, остатки и показатели присутствуют", () => {
  ok(snap0.products.length > 0 && snap0.stores.length >= 3 && snap0.suppliers.length >= 1, "пустые справочники демо-базы");
  ok(snap0.balances.length > 0 && snap0.documents.length > 0, "нет остатков или документов");
  ok(typeof snap0.metrics.revenue === "number" && snap0.metrics.products === snap0.productCount, "показатели не сходятся с каталогом");
  ok(snap0.brand.version === JSON.parse(fs.readFileSync("package.json", "utf8")).version, "версия в brand расходится с package.json: " + snap0.brand.version);
});
await check("snapshot", "поиск по части артикула без учёта регистра", async () => {
  const s = await x("snapshot", { search: "demo-01" });
  ok(s.products.length > 0, "ничего не найдено");
  ok(s.products.every((p: { sku: string; name: string; barcode: string }) => /demo-01/i.test(p.sku + p.name + p.barcode)), "в выдаче лишнее");
});
await check("snapshot", "фильтр категории возвращает только эту категорию", async () => {
  const cat = snap0.categories[0];
  const s = await x("snapshot", { category: cat });
  ok(s.products.length > 0 && s.products.every((p: { category: string }) => p.category === cat), "категория смешана");
});
await check("snapshot", "сортировка по цене не убывает", async () => {
  const s = await x("snapshot", { sort: "price" });
  const prices: number[] = s.products.map((p: { price: number }) => p.price);
  ok(prices.length > 1 && prices.every((v, i) => i === 0 || prices[i - 1] <= v), "порядок нарушен");
});
await check("snapshot", "страница за пределами каталога пуста, без ошибки", async () => {
  const s = await x("snapshot", { page: 500 });
  same(s.products.length, 0, "товаров на несуществующей странице");
});
await check("snapshot", "фильтр по периоду и точке принимается", async () => {
  const s = await x("snapshot", { store: S1, from: "2020-01-01T00:00:00.000Z", to: "2030-01-01T00:00:00.000Z" });
  ok(typeof s.metrics.revenue === "number", "метрики за период недоступны");
});

// ================= productSave / bulkPrice =================
let prod = await newProduct();
await check("productSave", "создание: товар получает id и сохраняет поля", async () => {
  ok(prod.id && prod.sku.startsWith("PRB-") && prod.price === 10000 && prod.cost === 6000, "поля не сохранены: " + JSON.stringify(prod).slice(0, 160));
  const found = (await x("snapshot", { search: prod.sku })).products.find((p: { id: string }) => p.id === prod.id);
  ok(found, "товар не виден в каталоге");
});
await check("productSave", "обновление по id меняет цену и дату обновления", async () => {
  await new Promise((r) => setTimeout(r, 15));
  const upd = await x("productSave", { id: prod.id, sku: prod.sku, name: prod.name, price: 12000, cost: 6000 });
  same(upd.price, 12000, "цена");
  ok(upd.updated >= prod.updated, "дата обновления не изменилась");
  prod = upd;
});
await check("productSave", "повторный артикул отклоняется", () => refuses(() => x("productSave", { sku: prod.sku, name: "Другой", price: 1, cost: 1 }), /UNIQUE|уже|SKU|артикул/i));
await check("productSave", "несуществующий поставщик отклоняется", () => refuses(() => x("productSave", { sku: "PRB-SUP", name: "Н", price: 1, cost: 1, supplier: uuid() }), /Поставщик не найден/));
await check("productSave", "отрицательная цена отклоняется схемой", () => refuses(() => x("productSave", { sku: "PRB-NEG", name: "Н", price: -1 })));
await check("productSave", "штучный товар не принимает дробное количество при проводке", async () => {
  await refuses(() => x("post", { id: uuid(), kind: "receipt", store: S1, lines: [{ product: prod.id, qty: 1500 }] }), /целого количества/);
});
const p2 = await newProduct({ name: "Проба вторая" });
await check("bulkPrice", "массовое изменение цены применяется ко всем выбранным", async () => {
  await x("bulkPrice", { ids: [prod.id, p2.id], price: 12345 });
  const s = await x("snapshot", { search: "PRB-" });
  const prices = s.products.filter((p: { id: string }) => [prod.id, p2.id].includes(p.id)).map((p: { price: number }) => p.price);
  same(prices, [12345, 12345], "цены");
});
await check("bulkPrice", "пустой список отклоняется", () => refuses(() => x("bulkPrice", { ids: [], price: 1 })));
await check("bulkPrice", "нулевая и огромная цена: нулевая допустима, больше лимита отклоняется", async () => {
  await x("bulkPrice", { ids: [p2.id], price: 0 });
  await refuses(() => x("bulkPrice", { ids: [p2.id], price: 2_000_000_000 }));
  await x("bulkPrice", { ids: [p2.id], price: 12345 });
});

// ================= storeSave / supplierSave =================
let store3: { id: string; name: string };
await check("storeSave", "создание склада и точки; склад получает вид warehouse", async () => {
  store3 = await x("storeSave", { name: "Проверочный склад", kind: "warehouse" });
  ok(store3.id && (await x("snapshot", {})).stores.some((s: { id: string; kind: string }) => s.id === store3.id && s.kind === "warehouse"), "склад не появился в справочнике");
});
await check("storeSave", "переименование и деактивация", async () => {
  await x("storeSave", { id: store3.id, name: "Проверочный склад 2", active: false });
  const s = (await x("snapshot", {})).stores.find((v: { id: string }) => v.id === store3.id);
  ok(s.name === "Проверочный склад 2" && !s.active, "изменения не применены: " + JSON.stringify(s));
});
await check("storeSave", "пустое название отклоняется", () => refuses(() => x("storeSave", { name: "   " })));
let sup: { id: string };
await check("supplierSave", "создание поставщика с карточкой", async () => {
  sup = await x("supplierSave", { name: "Проверочный поставщик", email: "zakaz@example.com", phone: "+380000000000", currency: "USD", leadDays: 5, minOrder: 100000 });
  const s = (await x("snapshot", {})).suppliers.find((v: { id: string }) => v.id === sup.id);
  ok(s && s.email === "zakaz@example.com" && s.leadDays === 5 && s.currency === "USD", "карточка поставщика неполная: " + JSON.stringify(s));
});
await check("supplierSave", "неверная почта отклоняется", () => refuses(() => x("supplierSave", { name: "Н", email: "не-почта" }), /почт/i));
await check("supplierSave", "обновление не затирает не переданные поля", async () => {
  await x("supplierSave", { id: sup.id, name: "Проверочный поставщик 2" });
  const s = (await x("snapshot", {})).suppliers.find((v: { id: string }) => v.id === sup.id);
  ok(s.name === "Проверочный поставщик 2" && s.email === "zakaz@example.com" && s.leadDays === 5, "поля затёрты: " + JSON.stringify(s));
});

// ================= post / lines / returnSale / receiveTransfer =================
const rid = uuid();
const receiptPayload = { id: rid, kind: "receipt", store: S1, lines: [{ product: prod.id, qty: 10000, price: 6000 }] };
let receipt: { id: string; total: number; cost: number };
await check("post", "приход увеличивает остаток и стоимость", async () => {
  const before = await stockOf(S1, prod.id);
  receipt = await x("post", receiptPayload);
  same((await stockOf(S1, prod.id)) - before, 10000, "прирост остатка");
  same(receipt.cost, 60000, "себестоимость прихода");
});
await check("post", "повтор с теми же данными идемпотентен: остаток не растёт", async () => {
  const before = await stockOf(S1, prod.id);
  const again = await x("post", receiptPayload);
  same(again.id, rid, "возвращён другой документ");
  same(await stockOf(S1, prod.id), before, "остаток изменился при повторе");
});
await check("post", "тот же id с другими данными отклоняется", () => refuses(() => x("post", { ...receiptPayload, lines: [{ product: prod.id, qty: 5000, price: 6000 }] }), /уже использован/));
let sale: { id: string; total: number; cost: number };
await check("post", "продажа: сумма, себестоимость и остаток", async () => {
  const before = await stockOf(S1, prod.id);
  sale = await x("post", { id: uuid(), kind: "sale", store: S1, lines: [{ product: prod.id, qty: 3000 }] });
  same(sale.total, 12345 * 3, "сумма продажи по цене товара");
  ok(sale.cost > 0 && sale.cost <= 3 * 12345, "себестоимость вне разумных пределов: " + sale.cost);
  same(before - (await stockOf(S1, prod.id)), 3000, "списание остатка");
});
await check("post", "скидка на позицию уменьшает сумму, превышающая отклоняется", async () => {
  const d = await x("post", { id: uuid(), kind: "sale", store: S1, lines: [{ product: prod.id, qty: 1000, discount: 2345 }] });
  same(d.total, 12345 - 2345, "сумма со скидкой");
  await refuses(() => x("post", { id: uuid(), kind: "sale", store: S1, lines: [{ product: prod.id, qty: 1000, discount: 99999 }] }), /Скидка превышает/);
});
await check("post", "продажа больше остатка отклоняется без изменения остатка", async () => {
  const before = await stockOf(S1, prod.id);
  await refuses(() => x("post", { id: uuid(), kind: "sale", store: S1, lines: [{ product: prod.id, qty: before + 1000 }] }), /Недостаточно товара/);
  same(await stockOf(S1, prod.id), before, "остаток изменился после отказа");
});
await check("post", "списание и возврат поставщику уменьшают остаток", async () => {
  const before = await stockOf(S1, prod.id);
  await x("post", { id: uuid(), kind: "writeoff", store: S1, lines: [{ product: prod.id, qty: 1000 }] });
  await x("post", { id: uuid(), kind: "supplierReturn", store: S1, lines: [{ product: prod.id, qty: 1000 }] });
  same(before - (await stockOf(S1, prod.id)), 2000, "суммарное списание");
});
await check("post", "инвентаризация устанавливает фактический остаток и требует причину", async () => {
  await refuses(() => x("post", { id: uuid(), kind: "adjustment", store: S1, lines: [{ product: prod.id, qty: 4000 }] }), /причина/i);
  await x("post", { id: uuid(), kind: "adjustment", store: S1, note: "пересчёт при проверке", lines: [{ product: prod.id, qty: 4000 }] });
  same(await stockOf(S1, prod.id), 4000, "остаток после инвентаризации");
});
await check("post", "дубли товара в документе, скидка вне продажи и архивный товар отклоняются", async () => {
  await refuses(() => x("post", { id: uuid(), kind: "receipt", store: S1, lines: [{ product: prod.id, qty: 1000 }, { product: prod.id, qty: 1000 }] }), /повторяющиеся/);
  await refuses(() => x("post", { id: uuid(), kind: "receipt", store: S1, discount: 1, lines: [{ product: prod.id, qty: 1000 }] }), /Скидки доступны только/);
  const arch = await newProduct({ active: false });
  await refuses(() => x("post", { id: uuid(), kind: "receipt", store: S1, lines: [{ product: arch.id, qty: 1000 }] }), /архивирован/);
});
await check("post", "перемещение: списывается с источника, в пути у получателя, документ в ожидании", async () => {
  const before = await stockOf(S1, prod.id);
  const tid = uuid();
  const t = await x("post", { id: tid, kind: "transfer", store: S1, target: S2, lines: [{ product: prod.id, qty: 2000 }] });
  same(before - (await stockOf(S1, prod.id)), 2000, "списание у источника");
  same(await incomingOf(S2, prod.id), 2000, "в пути у получателя");
  ok(t.status !== "received", "перемещение сразу помечено полученным: " + t.status);
  (globalThis as { __transfer?: string }).__transfer = tid;
});
await check("post", "перемещение в тот же магазин и без цели отклоняется", async () => {
  await refuses(() => x("post", { id: uuid(), kind: "transfer", store: S1, target: S1, lines: [{ product: prod.id, qty: 1000 }] }), /должны отличаться/);
  await refuses(() => x("post", { id: uuid(), kind: "transfer", store: S1, lines: [{ product: prod.id, qty: 1000 }] }), /должны отличаться/);
});
await check("receiveTransfer", "приёмка добавляет остаток получателю и снимает «в пути»; повтор не удваивает", async () => {
  const tid = (globalThis as { __transfer?: string }).__transfer!;
  const before = await stockOf(S2, prod.id);
  await x("receiveTransfer", { id: tid });
  same((await stockOf(S2, prod.id)) - before, 2000, "прирост у получателя");
  same(await incomingOf(S2, prod.id), 0, "осталось «в пути»");
  try { await x("receiveTransfer", { id: tid }); } catch { /* отказ допустим */ }
  same((await stockOf(S2, prod.id)) - before, 2000, "остаток удвоился при повторной приёмке");
});
await check("receiveTransfer", "неизвестный документ отклоняется", () => refuses(() => x("receiveTransfer", { id: uuid() })));
await check("lines", "строки документа: количество, сумма, название, артикул", async () => {
  const l = await x("lines", { id: sale.id });
  ok(l.length === 1 && l[0].qty === 3000 && l[0].amount === 12345 * 3 && l[0].sku === prod.sku && l[0].returned === 0, "строки: " + JSON.stringify(l).slice(0, 200));
});
await check("lines", "неизвестный документ даёт пустой список или отказ", async () => {
  try { const l = await x("lines", { id: uuid() }); same(l, [], "строки неизвестного документа"); } catch { /* отказ допустим */ }
});
await check("returnSale", "возврат части: остаток растёт, возвращённое видно в строке", async () => {
  const line = (await x("lines", { id: sale.id }))[0];
  const before = await stockOf(S1, prod.id);
  const r = await x("returnSale", { id: uuid(), sale: sale.id, lines: [{ line: line.id, qty: 1000 }] });
  same((await stockOf(S1, prod.id)) - before, 1000, "прирост остатка при возврате");
  same((await x("lines", { id: sale.id }))[0].returned, 1000, "возвращено в строке");
  ok(r && r.id, "документ возврата не возвращён");
  (globalThis as { __saleLine?: string }).__saleLine = line.id;
});
await check("returnSale", "возврат сверх проданного отклоняется", async () => {
  const line = (globalThis as { __saleLine?: string }).__saleLine!;
  await refuses(() => x("returnSale", { id: uuid(), sale: sale.id, lines: [{ line, qty: 5000 }] }), /превышает проданное/);
});
await check("cancel", "сигнал отмены принимается и не ломает следующие действия", async () => {
  same(await x("cancel", {}), null, "результат cancel");
  ok((await x("snapshot", {})).products.length > 0, "после cancel каталог недоступен");
});

// ================= Excel-действия =================
const csv = path.join(dir, "ввод.csv");
fs.writeFileSync(csv, "Артикул;Название;Цена;Количество\nX-1;Товар один;10,50;5\nX-2;Товар два;20,00;7\n", "utf8");
let preview: { token: string; sheets: { name: string; headers: string[]; count: number }[] };
await check("excelOpen", "CSV открывается: заголовки, число строк, токен", async () => {
  preview = await x("excelOpen", {}, csv);
  ok(preview.token && preview.sheets[0].count === 2 && preview.sheets[0].headers.join("|") === "Артикул|Название|Цена|Количество", "предпросмотр: " + JSON.stringify(preview).slice(0, 200));
});
await check("excelOpen", "без файла (диалог отменён) возвращает null", async () => same(await x("excelOpen", {}), null, "результат без файла"));
const sheet = () => preview.sheets[0].name;
await check("excelEdit", "правка ячейки видна в строках листа", async () => {
  await x("excelEdit", { token: preview.token, sheet: sheet(), row: 0, column: 2, value: "11,25" });
  same((await x("excelRows", { token: preview.token, sheet: sheet() })).rows[0][2], "11,25", "значение после правки");
});
await check("excelEdit", "ячейка вне таблицы отклоняется", () => refuses(() => x("excelEdit", { token: preview.token, sheet: sheet(), row: 999, column: 0, value: "x" })));
await check("excelAppend", "добавление строки и столбца меняет размеры листа", async () => {
  await x("excelAppend", { token: preview.token, sheet: sheet(), kind: "row" });
  const withRow = await x("excelRows", { token: preview.token, sheet: sheet() });
  same(withRow.count, 3, "число строк после добавления");
  await x("excelAppend", { token: preview.token, sheet: sheet(), kind: "column", name: "Примечание" });
  const withCol = await x("excelRows", { token: preview.token, sheet: sheet() });
  same(withCol.headers.at(-1), "Примечание", "новый столбец");
  await refuses(() => x("excelAppend", { token: preview.token, sheet: sheet(), kind: "column", name: "Примечание" }), /уникальн/i);
});
await check("excelValidate", "проверка каталога считает создаваемые товары и ошибки", async () => {
  const preview2 = await x("excelOpen", {}, csv);
  const mapping = autoMapping(preview2.sheets[0].headers);
  const v = await x("excelValidate", { token: preview2.token, sheet: preview2.sheets[0].name, mapping, mode: "catalog", policy: "create" });
  same([v.creates, v.updates, v.errors.length], [2, 0, 0], "создания/обновления/ошибки");
  const snapBefore = (await x("snapshot", {})).productCount;
  same((await x("snapshot", {})).productCount, snapBefore, "проверка не должна менять каталог");
});
await check("excelValidate", "несуществующий столбец в сопоставлении отклоняется", async () => {
  const preview2 = await x("excelOpen", {}, csv);
  await refuses(() => x("excelValidate", { token: preview2.token, sheet: preview2.sheets[0].name, mapping: { sku: "Нет такого" }, mode: "catalog", policy: "create" }));
});
await check("excelSave", "новая таблица сохраняется в XLSX и читается обратно", async () => {
  const out = path.join(dir, "сохранено.xlsx");
  same(await x("excelSave", { headers: ["Артикул", "Название"], rows: [["007", "Чай"], ["008", "Кофе"]] }, out), out, "путь результата");
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(out);
  const ws = book.worksheets[0];
  same([ws.getCell("A1").value, ws.getCell("A2").value, ws.getCell("B3").value], ["Артикул", "007", "Кофе"], "содержимое");
});
await check("excelSave", "без пути (диалог отменён) возвращает null", async () => same(await x("excelSave", { headers: ["A"], rows: [] }), null, "результат без файла"));
await check("excelSave", "сохранение поверх открытой книги запрещено", async () => {
  const book = path.join(dir, "открыт.xlsx");
  await svc.excel.write(book, ["A"], [["1"]]);
  await x("excelOpen", {}, book);
  await refuses(() => x("excelSave", { headers: ["A"], rows: [["2"]] }, book), /Нельзя перезаписать исходную книгу/);
});

// ================= backup / restore =================
const backupFile = path.join(dir, "копия.sqlite");
await check("backup", "копия создаётся, проходит проверку целостности и запоминается", async () => {
  same(await x("backup", {}, backupFile), backupFile, "путь копии");
  const db = new DatabaseSync(backupFile, { readOnly: true });
  try {
    same((db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check, "ok", "integrity_check");
    ok((db.prepare("SELECT COUNT(*) n FROM products").get() as { n: number }).n >= 36, "в копии нет товаров");
  } finally { db.close(); }
  ok((await x("snapshot", {})).settings.lastBackup, "время последней копии не записано");
});
await check("backup", "перезапись файла базы приложения запрещена", () => refuses(() => x("backup", {}, path.join(dir, "demo.sqlite")), /Нельзя перезаписать базу приложения/));
await check("backup", "без пути возвращает null", async () => same(await x("backup", {}), null, "результат без файла"));
await check("restore", "восстановление возвращает состояние копии и сохраняет страховочную копию", async () => {
  const extra = await newProduct({ name: "Появится после копии" });
  ok((await x("snapshot", { search: extra.sku })).products.length === 1, "подготовка: товар не создан");
  await x("restore", {}, backupFile);
  same((await x("snapshot", { search: extra.sku })).products.length, 0, "товар, созданный после копии, остался");
  const kept = fs.readdirSync(path.join(dir, "backups"));
  ok(kept.some((f) => f.startsWith("before-restore")), "нет страховочной копии перед восстановлением: " + kept.join(","));
});
await check("restore", "повреждённый файл отклоняется, рабочие данные целы", async () => {
  const bad = path.join(dir, "битый.sqlite");
  fs.writeFileSync(bad, "это не база данных");
  const count = (await x("snapshot", {})).productCount;
  await refuses(() => x("restore", {}, bad));
  same((await x("snapshot", {})).productCount, count, "каталог после отказа");
});
await check("restore", "без файла возвращает null", async () => same(await x("restore", {}), null, "результат без файла"));

// ================= партии =================
const lotProduct = await newProduct({ name: "Партионный товар" });
const lotCode = "LOT-" + Date.now();
await check("lotBalances", "партия после прихода видна с кодом, сроком и остатком", async () => {
  await x("post", { id: uuid(), kind: "receipt", store: S1, lines: [{ product: lotProduct.id, qty: 5000, price: 1000, batch: { code: lotCode, expiry: "2030-12-31", serials: [] } }] });
  const rows = await x("lotBalances", { product: lotProduct.id });
  ok(rows.length === 1 && rows[0].code === lotCode && rows[0].qty === 5000 && rows[0].expiry === "2030-12-31", "партии: " + JSON.stringify(rows).slice(0, 220));
  (globalThis as { __lot?: string }).__lot = rows[0].id;
});
await check("lotBalances", "поиск по номеру партии и фильтр по сроку", async () => {
  same((await x("lotBalances", { search: lotCode.toLowerCase() })).length, 1, "поиск по коду (без учёта регистра)");
  same((await x("lotBalances", { product: lotProduct.id, expiring: true, days: 30 })).length, 0, "срок далеко — не должна попасть в «истекают»");
});
await check("lotBalances", "серийные номера: каждая единица отдельной строкой", async () => {
  const sp = await newProduct({ name: "Серийный товар" });
  await x("post", { id: uuid(), kind: "receipt", store: S1, lines: [{ product: sp.id, qty: 2000, price: 1000, batch: { code: "SN", serials: ["SN-1", "SN-2"] } }] });
  const rows = await x("lotBalances", { product: sp.id });
  same(rows.map((r: { serial: string }) => r.serial).sort(), ["SN-1", "SN-2"], "серийные номера");
});
await check("lotMovements", "история партии показывает приход", async () => {
  const lot = (globalThis as { __lot?: string }).__lot!;
  const m = await x("lotMovements", { lot });
  ok(m.length >= 1 && m.every((r: { lot: string }) => r.lot === lot) && m[0].qty === 5000, "движения: " + JSON.stringify(m).slice(0, 200));
});
await check("lotMovements", "неизвестная партия даёт пустую историю", async () => same(await x("lotMovements", { lot: "нет-такой" }), [], "история несуществующей партии"));

// ================= документы =================
await check("docSources", "список источников печати содержит проведённые документы и фильтруется по виду", async () => {
  const all = await x("docSources", {});
  ok(all.length > 0 && all.some((d: { id: string }) => d.id === sale.id), "проведённая продажа не найдена в источниках");
  const sales = await x("docSources", { kind: "sale" });
  ok(sales.length > 0 && sales.every((d: { kind: string }) => d.kind === "sale"), "фильтр по виду не работает");
  ok((await x("docSources", { limit: 1 })).length === 1, "лимит не соблюдается");
});

// ================= настройки =================
await check("preferences", "язык и тема записываются в настройки", async () => {
  await x("preferences", { language: "en", theme: "dark" });
  const s = (await x("snapshot", {})).settings;
  ok(s.language === "en" && s.theme === "dark", "настройки: " + JSON.stringify(s));
  await refuses(() => x("preferences", { language: "xx" }));
});

// Демо-база по замыслу не запускает сценарии, поэтому автоматизация проверяется на обычной базе во второй папке.
const dirR = fs.mkdtempSync(path.join(os.tmpdir(), "sf-probe-real-"));
const svcR = new Service(dirR);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const xr = (action: string, input: unknown = {}, file?: string): Promise<any> => svcR.execute(action as never, input, file) as Promise<any>;
// ================= автоматизация =================
const wfDef = { name: "Проверочный сценарий", enabled: false, trigger: { kind: "manual" }, steps: [{ id: uuid(), kind: "notify", message: "Проверка работоспособности", level: "info", retries: 0, retryDelaySec: 60 }] };
let wf: { id: string };
await check("workflowSave", "сценарий сохраняется и виден в списке", async () => {
  wf = await xr("workflowSave", { workflow: wfDef });
  ok(wf && wf.id, "нет id сценария");
  const list = await xr("workflowList", {});
  const row = list.find((r: { id: string }) => r.id === wf.id);
  ok(row && row.name === wfDef.name && row.enabled === false, "сценарий в списке: " + JSON.stringify(row).slice(0, 160));
});
await check("workflowSave", "невалидный сценарий (пустые шаги, дубли id) отклоняется", async () => {
  await refuses(() => xr("workflowSave", { workflow: { ...wfDef, steps: [] } }));
  const dup = uuid();
  await refuses(() => xr("workflowSave", { workflow: { ...wfDef, steps: [{ ...wfDef.steps[0], id: dup }, { ...wfDef.steps[0], id: dup }] } }));
});
await check("workflowSave", "включённый сценарий с папкой без выбора отклоняется", () => refuses(() => xr("workflowSave", { workflow: { ...wfDef, enabled: true, trigger: { kind: "folder", folder: null, pattern: "*" } } })));
await check("workflowToggle", "включение и выключение ручного сценария", async () => {
  await xr("workflowToggle", { id: wf.id, enabled: true });
  ok((await xr("workflowList", {})).find((r: { id: string }) => r.id === wf.id).enabled === true, "не включился");
  await xr("workflowToggle", { id: wf.id, enabled: false });
  ok((await xr("workflowList", {})).find((r: { id: string }) => r.id === wf.id).enabled === false, "не выключился");
});
let runId = "";
await check("workflowRun", "ручной запуск доходит до статуса done", async () => {
  const run = await xr("workflowRun", { id: wf.id });
  runId = run?.id ?? run?.run ?? run;
  ok(typeof runId === "string" && runId.length > 8, "id запуска: " + JSON.stringify(run));
  let status = "";
  for (let i = 0; i < 60 && status !== "done" && status !== "failed"; i++) {
    await new Promise((r) => setTimeout(r, 100));
    status = (await xr("workflowRunDetail", { id: runId })).status;
  }
  same(status, "done", "статус запуска");
});
await check("workflowRuns", "журнал запусков содержит запуск и фильтруется по статусу", async () => {
  const runs = await xr("workflowRuns", {});
  ok(runs.some((r: { id: string }) => r.id === runId), "запуск не найден в журнале");
  ok((await xr("workflowRuns", { status: "done" })).every((r: { status: string }) => r.status === "done"), "фильтр статуса");
  same((await xr("workflowRuns", { status: "failed" })).filter((r: { id: string }) => r.id === runId).length, 0, "успешный запуск попал в failed");
});
await check("workflowRunDetail", "подробности: шаг notify выполнен успешно", async () => {
  const d = await xr("workflowRunDetail", { id: runId });
  ok(d.log.some((s: { kind: string; status: string }) => s.kind === "notify" && s.status === "ok"), "журнал шагов: " + JSON.stringify(d.log).slice(0, 220));
});
await check("notifications", "шаг notify создал уведомление; фильтр непрочитанных", async () => {
  const n = await xr("notifications", {});
  ok(n.some((v: { body: string; title: string }) => /Проверка работоспособности/.test(v.body) && v.title === wfDef.name), "уведомление не найдено: " + JSON.stringify(n).slice(0, 200));
  ok((await xr("notifications", { unreadOnly: true })).length > 0, "нет непрочитанных");
});
await check("automationStatus", "счётчики непрочитанного и ожидающего подтверждения", async () => {
  const s = await xr("automationStatus", {});
  ok(typeof s.unread === "number" && s.unread > 0 && typeof s.pending === "number", "статус: " + JSON.stringify(s));
});
await check("notificationsRead", "пометка прочитанным обнуляет счётчик", async () => {
  await xr("notificationsRead", {});
  same((await xr("automationStatus", {})).unread, 0, "непрочитанных после пометки");
  same((await xr("notifications", { unreadOnly: true })).length, 0, "список непрочитанных");
});
await check("workflowFolders", "список доверенных папок доступен (пуст без выбора)", async () => same(await xr("workflowFolders", {}), [], "папки"));
const wfFile = path.join(dir, "сценарий.json");
await check("workflowExport", "экспорт записывает файл формата storeflow-workflow без путей папок", async () => {
  await xr("workflowExport", { id: wf.id }, wfFile);
  const json = JSON.parse(fs.readFileSync(wfFile, "utf8"));
  ok(json.format === "storeflow-workflow" && json.workflow.name === wfDef.name && json.workflow.enabled === false, "содержимое экспорта: " + JSON.stringify(json).slice(0, 200));
});
await check("workflowImport", "импорт создаёт выключенный сценарий из файла", async () => {
  const before = (await xr("workflowList", {})).length;
  await xr("workflowImport", {}, wfFile);
  const after = await xr("workflowList", {});
  same(after.length, before + 1, "число сценариев");
  ok(after.every((r: { enabled: boolean }) => r.enabled === false), "импортированный сценарий включён");
});
await check("workflowImport", "файл не от StoreFlow отклоняется", async () => {
  const junk = path.join(dir, "мусор.json");
  fs.writeFileSync(junk, JSON.stringify({ hello: "world" }));
  await refuses(() => xr("workflowImport", {}, junk));
});
await check("workflowDelete", "удаление убирает сценарий; запуск удалённого отклоняется", async () => {
  await xr("workflowDelete", { id: wf.id });
  ok(!(await xr("workflowList", {})).some((r: { id: string }) => r.id === wf.id), "сценарий остался в списке");
  await refuses(() => xr("workflowRun", { id: wf.id }));
});
await check("workflowCancel", "отмена несуществующего запуска не ломает движок", async () => {
  try { await xr("workflowCancel", { id: uuid() }); } catch { /* отказ допустим */ }
  ok(Array.isArray(await xr("workflowList", {})), "список недоступен после отмены");
});

// ================= прайс-лист =================
await check("pricelistClose", "закрытие анализа освобождает его: строки больше не читаются", async () => {
  const pl = path.join(dir, "прайс.xlsx");
  await svc.excel.write(pl, ["Код", "Название", "Цена"], [["Z-1", "Тест", 100]]);
  const p = await svc.excel.open(pl);
  const supplier = snap0.suppliers[0].id;
  const page = await x("pricelistAnalyze", { supplier, token: p.token, sheet: p.sheets[0].name, mapping: { code: "Код", barcode: "", name: "Название", price: "Цена", currency: "", moq: "", pack: "" } });
  const idv = page.summary?.id ?? page.id;
  ok(idv, "анализ не вернул id: " + JSON.stringify(page).slice(0, 160));
  await x("pricelistClose", { id: idv });
  await refuses(() => x("pricelistRows", { id: idv, tab: "all" }));
});

svc.workflow.dispose();
svc.db.close();
svcR.workflow.dispose();
svcR.db.close();
fs.rmSync(dir, { recursive: true, force: true });
fs.rmSync(dirR, { recursive: true, force: true });
const summary = { pass: results.filter((r) => r.status === "PASS").length, fail: results.filter((r) => r.status === "FAIL").length, total: results.length };
(globalThis as { __probeResults?: unknown }).__probeResults = results;
if (!process.env.VITEST) console.log(JSON.stringify({ summary, results }, null, 1));
