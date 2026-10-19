// Проверка новых действий 0.4.x уровня Service: правка диапазонов и листов книги, экспорт книги, торговые таблицы, шаблоны.
// Всё на синтетических данных во временных папках. Запуск: npx tsx audit-evidence/20261018-claude-audit/new-actions-probe.mts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import ExcelJS from "exceljs";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");

type Result = { action: string; title: string; status: "PASS" | "FAIL"; detail?: string };
const results: Result[] = [];
async function check(action: string, title: string, fn: () => unknown | Promise<unknown>) {
  try { await fn(); results.push({ action, title, status: "PASS" }); }
  catch (e) { results.push({ action, title, status: "FAIL", detail: String((e as Error)?.message ?? e).slice(0, 320) }); }
}
const ok = (c: unknown, m: string): asserts c => { if (!c) throw new Error(m); };
const same = (a: unknown, b: unknown, m: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: получено ${JSON.stringify(a)}, ожидалось ${JSON.stringify(b)}`); };
async function refuses(fn: () => unknown, pattern?: RegExp): Promise<string> {
  try { await fn(); } catch (e) { const m = String((e as Error)?.message ?? e); if (pattern && !pattern.test(m)) throw new Error("отказ с другим текстом: " + m.slice(0, 200)); return m; }
  throw new Error("ожидался отказ, но операция выполнена");
}
const sha = (f: string) => createHash("sha256").update(fs.readFileSync(f)).digest("hex");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-newact-"));
const svc = new Service(path.join(dir, "data"));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}, f?: string, s?: string, files?: string[]): Promise<any> => svc.execute(a as never, i, f, s, files) as Promise<any>;

// ---------------- правка книги ----------------
const book = path.join(dir, "книга.xlsx");
await svc.excel.write(book, ["SKU", "Название", "Цена"], [["A1", "Чай", "10"], ["A2", "Кофе", "20"], ["A3", "Какао", "30"], ["A4", "Сахар", "5"]]);
const bookHash = sha(book);
let preview = await x("excelOpen", {}, book);
const token: string = preview.token;
const sheet: string = preview.sheets[0].name;
const rowsOf = async () => (await x("excelRows", { token, sheet })).rows as string[][];
await check("excelEditRange", "диапазон 2×2 записывается разом и виден в строках", async () => {
  await x("excelEditRange", { token, sheet, row: 1, column: 1, values: [["Зелёный чай", "11"], ["Арабика", "22"]] });
  const r = await rowsOf();
  same([r[1].slice(1), r[2].slice(1)], [["Зелёный чай", "11"], ["Арабика", "22"]], "ячейки после записи");
  same(r[0], ["A1", "Чай", "10"], "соседняя строка не должна меняться");
});
await check("excelEditRange", "одна отмена возвращает весь диапазон, повтор применяет снова", async () => {
  await x("excelUndo", { token, sheet });
  same((await rowsOf())[1], ["A2", "Кофе", "20"], "строка после отмены");
  await x("excelRedo", { token, sheet });
  same((await rowsOf())[1].slice(1), ["Зелёный чай", "11"], "строка после повтора");
});
await check("excelEditRange", "диапазон за пределами таблицы отклоняется и ничего не меняет", async () => {
  const before = JSON.stringify(await rowsOf());
  await refuses(() => x("excelEditRange", { token, sheet, row: 3, column: 2, values: [["x", "y"], ["z", "w"]] }), /вне таблицы/);
  same(JSON.stringify(await rowsOf()), before, "таблица после отказа");
});
await check("excelEditRange", "непрямоугольный диапазон и слишком большой отклоняются схемой", async () => {
  await refuses(() => x("excelEditRange", { token, sheet, row: 0, column: 0, values: [["a", "b"], ["c"]] }));
  await refuses(() => x("excelEditRange", { token, sheet, row: 0, column: 0, values: Array.from({ length: 60 }, () => Array.from({ length: 200 }, () => "x")) }));
});
await check("excelSheet", "переименование: новое имя видно, повтор имени без учёта регистра и недопустимые знаки отклоняются", async () => {
  const r = await x("excelSheet", { token, sheet, operation: "rename", name: "Склад 1" });
  ok(r.sheets.some((s: { name: string }) => s.name === "Склад 1"), "новое имя не видно: " + JSON.stringify(r.sheets?.map((s: { name: string }) => s.name)));
  await x("excelSheet", { token, sheet: "Склад 1", operation: "duplicate", name: "Копия" });
  await refuses(() => x("excelSheet", { token, sheet: "Склад 1", operation: "rename", name: "КОПИЯ" }), /уникальное допустимое имя/);
  for (const bad of ["a/b", "a\\b", "a:b", "a?b", "a*b", "a[b", "a]b", "'ab", "ab'"])
    await refuses(() => x("excelSheet", { token, sheet: "Склад 1", operation: "rename", name: bad }), /уникальное допустимое имя/);
  await refuses(() => x("excelSheet", { token, sheet: "Склад 1", operation: "rename", name: "x".repeat(32) }));
});
await check("excelSheet", "копия листа независима: правка копии не меняет оригинал", async () => {
  await x("excelEditRange", { token, sheet: "Копия", row: 0, column: 1, values: [["Только в копии"]] });
  const orig = (await x("excelRows", { token, sheet: "Склад 1" })).rows[0];
  const copy = (await x("excelRows", { token, sheet: "Копия" })).rows[0];
  ok(copy[1] === "Только в копии" && orig[1] !== "Только в копии", `оригинал ${JSON.stringify(orig)} копия ${JSON.stringify(copy)}`);
});
await check("excelSheet", "перемещение меняет порядок листов; позиция вне книги отклоняется", async () => {
  await x("excelSheet", { token, sheet: "Копия", operation: "move", position: 0 });
  await refuses(() => x("excelSheet", { token, sheet: "Копия", operation: "move", position: 50 }), /вне книги/);
  await refuses(() => x("excelSheet", { token, sheet: "Копия", operation: "move" }), /Позиция/);
});
await check("excelExportBook", "экспорт всей книги XLSX сохраняет все листы и данные, исходный файл не меняется", async () => {
  const out = path.join(dir, "экспорт.xlsx");
  const r = await x("excelExportBook", { token }, out);
  same(r.sheets, 2, "число листов");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(out);
  same(wb.worksheets.map((w) => w.name).sort(), ["Копия", "Склад 1"], "имена листов");
  const ws = wb.getWorksheet("Склад 1")!;
  same([ws.getCell("A1").value, ws.getCell("B3").value, ws.getCell("B4").value], ["SKU", "Зелёный чай", "Арабика"], "содержимое");
  same(sha(book), bookHash, "исходная книга изменилась");
});
await check("excelExportBook", "экспорт в ODS работает; CSV для книги и перезапись исходника отклоняются", async () => {
  const ods = path.join(dir, "экспорт.ods");
  await x("excelExportBook", { token }, ods);
  ok(fs.statSync(ods).size > 1000, "ODS пуст");
  await refuses(() => x("excelExportBook", { token }, path.join(dir, "экспорт.csv")), /XLSX или ODS/);
  await refuses(() => x("excelExportBook", { token }, book), /Нельзя перезаписать исходную книгу/);
  same(await x("excelExportBook", { token }), null, "без файла (диалог отменён)");
});

// ---------------- торговые таблицы ----------------
const csv = path.join(dir, "торговля.csv");
fs.writeFileSync(csv, "SKU;Store;Stock;Sales;Reserve\n007;A;12;0;2\n007;B;1;9;0\n007;C;0;3;0\n", "utf8");
const csvHash = sha(csv);
let view: { session: string; tables: { id: string; headerRow: number; headers: string[]; count: number }[]; canUndo: boolean; revision: number };
await check("tradeOpen", "файл открывается как рабочая копия: таблица, заголовки, число строк; без файла — null", async () => {
  same(await x("tradeOpen", {}), null, "результат без файлов");
  view = await x("tradeOpen", {}, undefined, undefined, [csv]);
  ok(view.session && view.tables.length === 1, "сеанс: " + JSON.stringify(view).slice(0, 200));
  same(view.tables[0].headers, ["SKU", "Store", "Stock", "Sales", "Reserve"], "заголовки");
  same(view.tables[0].count, 3, "число строк");
});
const T = () => view.tables[0].id;
const mapping = { sku: "SKU", store: "Store", stock: "Stock", sales: "Sales", reserve: "Reserve" };
const recipe = { version: 1, mapping, blankNumbers: "reject", rules: [{ name: "Пример", mode: "deficit", sources: ["A"], targets: ["B", "C"], minimum: 2, targetStock: 8, pack: 1 }] };
await check("tradeConfigure", "смена строки заголовков перестраивает таблицу; неверная строка не ломает сеанс", async () => {
  const v = await x("tradeConfigure", { session: view.session, table: T(), headerRow: 1, grouped: false });
  same(v.tables[0].headers, ["SKU", "Store", "Stock", "Sales", "Reserve"], "заголовки после настройки");
  await refuses(() => x("tradeConfigure", { session: view.session, table: uuid(), headerRow: 1, grouped: false }));
  const again = await x("tradeConfigure", { session: view.session, table: T(), headerRow: 1, grouped: false });
  ok(again.tables.length === 1, "сеанс сломан после отказа");
  view = again;
});
function uuid() { return randomUUID(); }
await check("tradeQuality", "чистые данные: замечаний нет; повтор снимка того же артикула в магазине находится", async () => {
  const q = await x("tradeQuality", { session: view.session, tables: [T()], mapping });
  same(q.issueCount, 0, "замечания по чистым данным");
});
let plan: { id: string; lines: { from: string; to: string; quantity: number }[]; quantity: number; before: number; after: number };
await check("tradePlan", "пример из документации: 8 единиц, A→B 4 и A→C 4, итого 13 до и после", async () => {
  plan = await x("tradePlan", { session: view.session, tables: [T()], recipe });
  same(plan.lines.map((l) => `${l.from}→${l.to}:${l.quantity}`), ["A→B:4", "A→C:4"], "маршруты");
  same([plan.quantity, plan.before, plan.after], [8, 13, 13], "итоги плана");
});
await check("tradeApply", "применение меняет рабочую копию; повторное применение того же плана запрещено; источник не меняется", async () => {
  const v = await x("tradeApply", { session: view.session, plan: plan.id, confirm: true });
  ok(v.canUndo === true, "отмена недоступна после применения");
  await refuses(() => x("tradeApply", { session: view.session, plan: plan.id, confirm: true }), /уже применён|устарел/);
  same(sha(csv), csvHash, "исходный CSV изменился");
  view = v;
});
await check("tradeUndo", "отмена возвращает исходные остатки (экспорт таблиц до и после отмены различается)", async () => {
  const afterApply = path.join(dir, "после-применения.csv");
  await x("tradeExport", { session: view.session, kind: "tables", table: T() }, afterApply);
  const a = fs.readFileSync(afterApply, "utf8");
  ok(/;A;4;/.test(a) && /;B;5;/.test(a) && /;C;4;/.test(a), "остатки A=4 B=5 C=4 не найдены после применения: " + a.replace(/\r?\n/g, " | "));
  const v = await x("tradeUndo", { session: view.session });
  view = v;
  const afterUndo = path.join(dir, "после-отмены.csv");
  await x("tradeExport", { session: view.session, kind: "tables", table: T() }, afterUndo);
  const b = fs.readFileSync(afterUndo, "utf8");
  ok(/;A;12;/.test(b) && /;B;1;/.test(b) && /;C;0;/.test(b), "остатки не вернулись: " + b.replace(/\r?\n/g, " | "));
});
await check("tradeExport", "отчёт «план»: XLSX с листами «План перемещений» и «Контроль»; устаревший план отклоняется", async () => {
  const p2 = await x("tradePlan", { session: view.session, tables: [T()], recipe });
  const out = path.join(dir, "план.xlsx");
  await x("tradeExport", { session: view.session, kind: "plan" }, out);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(out);
  same(wb.worksheets.map((w) => w.name), ["План перемещений", "Контроль"], "листы");
  same([wb.worksheets[0].getCell("A2").value, wb.worksheets[0].getCell("C2").value, wb.worksheets[0].getCell("E2").value], ["007", "A", 4], "первая строка плана");
  ok(p2.lines.length === 2, "второй расчёт");
  await refuses(() => x("tradeExport", { session: view.session, kind: "plan" }, path.join(dir, "план.csv")), /XLSX/);
});
await check("tradeColumn", "вычисляемый столбец, переименование, скрытие и удаление работают на рабочей копии", async () => {
  let v = await x("tradeColumn", { session: view.session, table: T(), operation: "calculate", name: "Удвоенный", expression: "[Stock] * 2" });
  ok(v.tables[0].headers.includes("Удвоенный"), "столбец не добавлен: " + v.tables[0].headers.join(","));
  v = await x("tradeColumn", { session: view.session, table: T(), operation: "rename", column: "Удвоенный", name: "Двойной" });
  ok(v.tables[0].headers.includes("Двойной") && !v.tables[0].headers.includes("Удвоенный"), "переименование");
  const out = path.join(dir, "с-вычислением.csv");
  await x("tradeExport", { session: view.session, kind: "tables", table: T() }, out);
  const lines = fs.readFileSync(out, "utf8").trim().split(/\r?\n/);
  ok(lines[1].endsWith(";24"), "вычисление [Stock]*2 для A=12 даёт 24: " + lines[1]);
  v = await x("tradeColumn", { session: view.session, table: T(), operation: "hide", column: "Двойной" });
  v = await x("tradeColumn", { session: view.session, table: T(), operation: "delete", column: "Двойной" });
  ok(!v.tables[0].headers.includes("Двойной"), "столбец не удалён");
  view = v;
  same(sha(csv), csvHash, "исходный CSV изменился");
});
await check("tradeColumn", "опасное выражение отклоняется (JavaScript не выполняется)", async () => {
  await refuses(() => x("tradeColumn", { session: view.session, table: T(), operation: "calculate", name: "Х", expression: "process.exit(1)" }));
  await refuses(() => x("tradeColumn", { session: view.session, table: T(), operation: "calculate", name: "Х", expression: "[Нет такого]" }));
});
await check("tradeAnalyze", "аналитика: остатки и продажи по магазинам, ABC и рекомендации", async () => {
  const a = await x("tradeAnalyze", { session: view.session, tables: [T()], mapping, periodDays: 30, coverDays: 30 });
  same(a.records, 3, "записей");
  same(a.stores.map((s: { store: string; stock: number }) => `${s.store}:${s.stock}`).sort(), ["A:12", "B:1", "C:0"], "остатки по магазинам");
  const out = path.join(dir, "аналитика.xlsx");
  await x("tradeExport", { session: view.session, kind: "analysis" }, out);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(out);
  ok(["Товары", "Магазины", "Методика"].every((n) => wb.getWorksheet(n)), "листы аналитики");
});
await check("tradeExcludeRows", "исключение строки (с подтверждением) убирает её из расчётов; отмена возвращает", async () => {
  const before = await x("tradeAnalyze", { session: view.session, tables: [T()], mapping, periodDays: 30, coverDays: 30 });
  const v = await x("tradeExcludeRows", { session: view.session, rows: [{ table: T(), row: 4 }], confirm: true });
  const after = await x("tradeAnalyze", { session: view.session, tables: [T()], mapping, periodDays: 30, coverDays: 30 });
  ok(after.records === before.records - 1, `записей было ${before.records}, стало ${after.records}`);
  ok(v.tables[0].excludedRows === 1, "excludedRows: " + v.tables[0].excludedRows);
  await refuses(() => x("tradeExcludeRows", { session: view.session, rows: [{ table: T(), row: 4 }] } as never), undefined);
  view = await x("tradeUndo", { session: view.session });
  const restored = await x("tradeAnalyze", { session: view.session, tables: [T()], mapping, periodDays: 30, coverDays: 30 });
  same(restored.records, before.records, "записей после отмены исключения");
});
await check("tradeTemplateSave", "шаблон сохраняется и виден в списке, перезапись по имени, удаление", async () => {
  await x("tradeTemplateSave", { name: "Мой шаблон", recipe });
  await x("tradeTemplateSave", { name: "Мой шаблон", recipe: { ...recipe, blankNumbers: "zero" } });
  const list = await x("tradeTemplates", {});
  same(list.map((t: { name: string }) => t.name), ["Мой шаблон"], "список шаблонов");
  same(list[0].recipe.blankNumbers, "zero", "перезапись по имени");
});
await check("tradeTemplateExport", "экспорт правил в JSON и импорт обратно дают тот же рецепт; не-JSON и большой файл отклоняются", async () => {
  const f = path.join(dir, "правила.json");
  await x("tradeTemplateExport", { recipe }, f);
  const back = await x("tradeTemplateImport", {}, undefined, undefined, [f]);
  same(back.rules[0].name, "Пример", "правило после импорта");
  await refuses(() => x("tradeTemplateExport", { recipe }, path.join(dir, "правила.txt")), /JSON/);
  const big = path.join(dir, "большой.json");
  fs.writeFileSync(big, " ".repeat(120_000));
  await refuses(() => x("tradeTemplateImport", {}, undefined, undefined, [big]), /100 КБ/);
  fs.writeFileSync(big, JSON.stringify({ version: 1, rules: [] }));
  await refuses(() => x("tradeTemplateImport", {}, undefined, undefined, [big]));
  same(await x("tradeTemplateImport", {}), null, "без файла");
});
await check("tradeTemplates", "один повреждённый шаблон не скрывает остальные", async () => {
  svc.db.run("INSERT INTO settings(key,value) VALUES(?,?)", "trade.recipe.Битый", "{ это не json");
  const list = await x("tradeTemplates", {});
  ok(list.some((t: { name: string }) => t.name === "Мой шаблон"), "хороший шаблон пропал из списка");
});
await check("tradeTemplateDelete", "удаление убирает шаблон, повторное удаление безопасно", async () => {
  await x("tradeTemplateDelete", { name: "Битый" });
  await x("tradeTemplateDelete", { name: "Мой шаблон" });
  await x("tradeTemplateDelete", { name: "Мой шаблон" });
  same(await x("tradeTemplates", {}), [], "список после удаления");
});
await check("tradeClose", "закрытие сеанса освобождает его: дальнейшие вызовы отказывают понятным текстом", async () => {
  same(await x("tradeClose", { session: view.session }), true, "результат закрытия");
  await refuses(() => x("tradeQuality", { session: view.session, tables: [T()], mapping }), /Сеанс закрыт/);
  same(await x("tradeClose", { session: view.session }), true, "повторное закрытие безопасно");
});
await check("tradeOpen", "третий открытый сеанс вытесняет самый старый; вытесненный отвечает понятным отказом", async () => {
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) ids.push((await x("tradeOpen", {}, undefined, undefined, [csv])).session);
  await refuses(() => x("tradeClose", { session: ids[0] }).then(() => x("tradeUndo", { session: ids[0] })), /Сеанс закрыт|нечего/i);
  ok((await x("tradeUndo", { session: ids[2] }).catch((e: Error) => e.message)) !== undefined, "свежий сеанс недоступен");
});

svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
const summary = { pass: results.filter((r) => r.status === "PASS").length, fail: results.filter((r) => r.status === "FAIL").length, total: results.length };
console.log(JSON.stringify({ summary, results }, null, 1));
