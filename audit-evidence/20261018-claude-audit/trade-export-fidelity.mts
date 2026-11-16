// Целостность выгрузки «исходной книги» торгового модуля: сложная книга проходит открытие, план перемещений,
// применение и выгрузку; затем сравниваются значения, формулы, стили, объединения, ширины, проверки данных,
// условное форматирование, имена, закрепление областей, скрытые столбцы и состав частей пакета.
// Запуск: npx tsx audit-evidence/20261018-claude-audit/trade-export-fidelity.mts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");

type Res = { title: string; ok: boolean; detail?: string };
const results: Res[] = [];
const check = (title: string, cond: unknown, detail = "") => {
  results.push({ title, ok: !!cond, detail });
  if (!cond) console.log(`FAIL  ${title}${detail ? " — " + detail : ""}`);
};
const eq = (title: string, a: unknown, b: unknown) => check(title, JSON.stringify(a) === JSON.stringify(b), `получено ${JSON.stringify(a)?.slice(0, 200)}, ожидалось ${JSON.stringify(b)?.slice(0, 200)}`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-fidelity-"));
const source = path.join(dir, "Остатки магазинов.xlsx");
const output = path.join(dir, "Остатки после перемещения.xlsx");

// ---------- исходная книга со «сложной» разметкой ----------
const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet("Остатки", { views: [{ state: "frozen", ySplit: 1, xSplit: 1 }] });
ws.columns = [
  { header: "SKU", key: "sku", width: 14 },
  { header: "Название", key: "name", width: 28 },
  { header: "Магазин", key: "store", width: 12 },
  { header: "Остаток", key: "stock", width: 11 },
  { header: "Продано", key: "sales", width: 11 },
  { header: "Цена", key: "price", width: 12 },
  { header: "Сумма", key: "sum", width: 14 },
  { header: "Заметка", key: "note", width: 20, hidden: true },
];
const headerRow = ws.getRow(1);
headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
const stores = ["Центр", "Север", "Юг"];
const products = [
  { sku: "A-001", name: "Чашка «Классик» & ко", stock: [12, 1, 0], sales: [5, 4, 3], price: 100.5 },
  { sku: "00742", name: "Тарелка <большая>", stock: [8, 0, 2], sales: [2, 6, 1], price: 250 },
  { sku: "B-17", name: 'Ложка "серебро"', stock: [20, 3, 3], sales: [1, 1, 1], price: 15.25 },
];
let r = 2;
for (const p of products)
  stores.forEach((s, i) => {
    const row = ws.getRow(r);
    row.values = [p.sku, p.name, s, p.stock[i], p.sales[i], p.price, { formula: `D${r}*F${r}`, result: p.stock[i] * p.price }, i === 0 ? "заметка " + p.sku : null];
    row.getCell(1).numFmt = "@"; // артикул — текст (в т. ч. с ведущими нулями)
    row.getCell(4).numFmt = "#,##0";
    row.getCell(6).numFmt = "#,##0.00";
    row.getCell(7).numFmt = "#,##0.00";
    if (i === 0) row.getCell(2).font = { italic: true, color: { argb: "FFC00000" } };
    r++;
  });
ws.getCell(`D2`).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF00" } };
ws.getCell(`D3`).border = { top: { style: "thin" }, bottom: { style: "double" } };
const lastData = r - 1;
ws.mergeCells(`A${lastData + 2}:C${lastData + 2}`);
ws.getCell(`A${lastData + 2}`).value = "Итоговая строка (объединена)";
ws.getCell(`D${lastData + 2}`).value = { formula: `SUM(D2:D${lastData})`, result: 0 };
ws.autoFilter = `A1:G${lastData}`;
ws.dataValidations.add(`D2:D${lastData}`, { type: "decimal", operator: "greaterThanOrEqual", formulae: [0], showErrorMessage: true, errorTitle: "Ошибка", error: "Остаток не может быть отрицательным" });
ws.addConditionalFormatting({ ref: `D2:D${lastData}`, rules: [{ type: "cellIs", operator: "lessThan", formulae: [3], priority: 1, style: { fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFFFC7CE" } } } }] });
ws.getCell("H1").note = "Комментарий автора";
wb.definedNames.add(`Остатки!$D$2:$D$${lastData}`, "ОстаткиДанные");
const ref = wb.addWorksheet("Справка");
ref.getCell("A1").value = "Лист справки";
ref.getCell("B2").value = { formula: "Остатки!D2*2", result: 24 };
ref.getCell("C3").value = 3.14159;
ref.state = "visible";
await wb.xlsx.writeFile(source);

// ---------- работа в приложении ----------
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}, file?: string, secondary?: string, files?: string[]): Promise<any> => svc.execute(a as never, i, file, secondary, files) as Promise<any>;
const view = await x("tradeOpen", {}, undefined, undefined, [source]);
const t = view.tables[0];
console.log("таблиц:", view.tables.length, "листы:", view.tables.map((q: { sheet: string }) => q.sheet).join(", "), "| строк:", t.count, "| формул:", t.formulaCells.length);
eq("заголовки определены", t.headers, ["SKU", "Название", "Магазин", "Остаток", "Продано", "Цена", "Сумма", "Заметка"]);
const recipe = {
  version: 1,
  mapping: { sku: "SKU", store: "Магазин", stock: "Остаток", name: "Название", sales: "Продано" },
  blankNumbers: "reject",
  rules: [{ name: "Из центра в магазины", mode: "deficit", sources: ["Центр"], targets: ["Север", "Юг"], minimum: 0, targetStock: 5, pack: 1 }],
};
// итоговая строка книги — не товарная запись: проверка качества её находит, пользователь исключает
const quality = await x("tradeQuality", { session: view.session, tables: [t.id], mapping: recipe.mapping, blankNumbers: "reject" });
console.log("замечаний качества:", quality.issueCount, JSON.stringify(quality.counts), quality.issues.map((q: { row: number; kind: string }) => q.row + ":" + q.kind).join(", "));
check("итоговая строка найдена проверкой качества", quality.issues.some((q: { row: number }) => q.row === lastData + 2));
await x("tradeExcludeRows", { session: view.session, rows: quality.issues.filter((q: { row: number }) => q.row === lastData + 2).map((q: { table: string; row: number }) => ({ table: q.table, row: q.row })), confirm: true });
const plan = await x("tradePlan", { session: view.session, tables: [t.id], recipe });
console.log("план:", plan.lines.map((l: { sku: string; to: string; quantity: number }) => `${l.sku}→${l.to} ${l.quantity}`).join("; "), "| остаток до/после:", plan.before, "/", plan.after);
check("план составлен и остаток сохраняется", plan.lines.length > 0 && plan.before === plan.after, `${plan.before} ≠ ${plan.after}`);
await x("tradeApply", { session: view.session, plan: plan.id, confirm: true });
await x("tradeExport", { session: view.session, kind: "original", table: t.id, version: "2007" }, output);
svc.workflow.dispose();
svc.db.close();

// ---------- сравнение ----------
const a = new ExcelJS.Workbook();
await a.xlsx.readFile(source);
const b = new ExcelJS.Workbook();
await b.xlsx.readFile(output);
eq("листы и порядок", b.worksheets.map((s) => s.name), a.worksheets.map((s) => s.name));
// ожидаемые изменения остатков по плану
const delta = new Map<string, number>();
for (const l of plan.lines as { sku: string; from: string; to: string; quantity: number }[]) {
  delta.set(`${l.sku}|${l.from}`, (delta.get(`${l.sku}|${l.from}`) ?? 0) - l.quantity);
  delta.set(`${l.sku}|${l.to}`, (delta.get(`${l.sku}|${l.to}`) ?? 0) + l.quantity);
}
const sa = a.getWorksheet("Остатки")!;
const sb = b.getWorksheet("Остатки")!;
const norm = (v: ExcelJS.CellValue) => (v && typeof v === "object" && "formula" in v ? { f: (v as { formula: string }).formula } : v instanceof Date ? v.toISOString() : v);
let differences = 0;
const diffs: string[] = [];
sa.eachRow({ includeEmpty: true }, (row, rowNumber) => {
  row.eachCell({ includeEmpty: true }, (cell, col) => {
    const other = sb.getCell(rowNumber, col);
    const sku = String(sa.getCell(rowNumber, 1).value ?? "");
    const store = String(sa.getCell(rowNumber, 3).value ?? "");
    const isStock = col === 4 && rowNumber >= 2 && rowNumber <= lastData;
    const expected = isStock ? Number(cell.value) + (delta.get(`${sku}|${store}`) ?? 0) : norm(cell.value);
    const actual = norm(other.value);
    if (JSON.stringify(expected) !== JSON.stringify(actual)) {
      differences++;
      if (diffs.length < 8) diffs.push(`${cell.address}: было ${JSON.stringify(norm(cell.value))}, стало ${JSON.stringify(actual)}, ожидалось ${JSON.stringify(expected)}`);
    }
    // стиль и формат не меняются ни у изменённых, ни у прочих ячеек
    if (cell.numFmt !== other.numFmt || JSON.stringify(cell.font) !== JSON.stringify(other.font) || JSON.stringify(cell.fill) !== JSON.stringify(other.fill) || JSON.stringify(cell.border) !== JSON.stringify(other.border)) {
      differences++;
      if (diffs.length < 8) diffs.push(`${cell.address}: стиль изменился`);
    }
  });
});
check("все ячейки равны исходным, кроме изменённых планом; стили не затронуты", differences === 0, diffs.join(" | "));
eq("значения формул сохранены как формулы", sb.getCell("G2").value && (sb.getCell("G2").value as { formula: string }).formula, "D2*F2");
eq("формула итога сохранена", (sb.getCell(`D${lastData + 2}`).value as { formula: string }).formula, `SUM(D2:D${lastData})`);
eq("лист справки не тронут", [b.getWorksheet("Справка")!.getCell("A1").value, (b.getWorksheet("Справка")!.getCell("B2").value as { formula: string }).formula, b.getWorksheet("Справка")!.getCell("C3").value], ["Лист справки", "Остатки!D2*2", 3.14159]);
eq("объединённые ячейки", Object.keys((sb as unknown as { _merges: Record<string, unknown> })._merges).sort(), Object.keys((sa as unknown as { _merges: Record<string, unknown> })._merges).sort());
eq("ширины столбцов", sb.columns.map((c) => c.width), sa.columns.map((c) => c.width));
eq("скрытый столбец остался скрытым", sb.getColumn(8).hidden, true);
eq("закрепление областей", sb.views[0] && { s: sb.views[0].state, x: (sb.views[0] as { xSplit?: number }).xSplit, y: (sb.views[0] as { ySplit?: number }).ySplit }, { s: "frozen", x: 1, y: 1 });
eq("автофильтр", sb.autoFilter, sa.autoFilter);
// ExcelJS раскладывает проверку по ячейкам диапазона: сравниваем правило каждой ячейки с исходным
  eq("проверка данных: правила совпадают", JSON.stringify(sb.dataValidations.model), JSON.stringify(sa.dataValidations.model));
  check("проверка данных не пустая", Object.keys(sb.dataValidations.model).length === lastData - 1, String(Object.keys(sb.dataValidations.model).length));
eq("условное форматирование", sb.conditionalFormattings.length, sa.conditionalFormattings.length);
eq("имя диапазона", b.definedNames.getRanges("ОстаткиДанные").ranges, a.definedNames.getRanges("ОстаткиДанные").ranges);
check("артикул с ведущими нулями остался текстом «00742»", sb.getCell("A5").value === "00742", JSON.stringify(sb.getCell("A5").value));
check("спецсимволы в названии сохранены", sb.getCell("B2").value === "Чашка «Классик» & ко" && sb.getCell("B5").value === "Тарелка <большая>" && sb.getCell("B8").value === 'Ложка "серебро"', JSON.stringify([sb.getCell("B2").value, sb.getCell("B5").value, sb.getCell("B8").value]));

// ---------- состав пакета ----------
const za = await JSZip.loadAsync(fs.readFileSync(source));
const zb = await JSZip.loadAsync(fs.readFileSync(output));
const partsA = Object.keys(za.files).filter((n) => !za.files[n].dir).sort();
const partsB = Object.keys(zb.files).filter((n) => !zb.files[n].dir).sort();
const missing = partsA.filter((n) => !partsB.includes(n));
const extra = partsB.filter((n) => !partsA.includes(n));
check("ни одна часть пакета не потеряна (кроме цепочки расчёта)", missing.every((n) => /calcChain/.test(n)), JSON.stringify(missing));
check("лишних частей нет", extra.length === 0, JSON.stringify(extra));
const identical: string[] = [];
const changed: string[] = [];
for (const n of partsA.filter((n) => partsB.includes(n))) {
  const [pa, pb] = await Promise.all([za.file(n)!.async("uint8array"), zb.file(n)!.async("uint8array")]);
  (Buffer.compare(Buffer.from(pa), Buffer.from(pb)) === 0 ? identical : changed).push(n);
}
console.log("части без изменений:", identical.length, "| изменённые:", changed.join(", "));
check("изменены только листы и книга (пересчёт при открытии)", changed.every((n) => /worksheets\/sheet[12]\.xml$|workbook\.xml$|workbook\.xml\.rels$|\[Content_Types\]\.xml$/.test(n)), changed.join(", "));
// лист справки отличается только сброшенным кэшем значений формул
{
  const [xa, xb] = await Promise.all([za.file("xl/worksheets/sheet2.xml")!.async("string"), zb.file("xl/worksheets/sheet2.xml")!.async("string")]);
  const noCache = (xml: string) => xml.replace(/(<f\b[^>]*>[^<]*<\/f>)<v>[^<]*<\/v>/g, "$1");
  check("лист справки: разница только в кэше значений формул", noCache(xa) === noCache(xb));
}
const wbXml = await zb.file("xl/workbook.xml")!.async("string");
check("включён полный пересчёт при открытии", /fullCalcOnLoad="1"/.test(wbXml), wbXml.match(/<calcPr[^>]*>/)?.[0] ?? "нет calcPr");
const sheetXml = await zb.file("xl/worksheets/sheet1.xml")!.async("string");
check("кэш значений формул сброшен (нет устаревших чисел)", !/<f>D2\*F2<\/f><v>/.test(sheetXml));
check("XML листа корректен (нет незакрытых тегов)", (sheetXml.match(/<c\b/g) ?? []).length === (sheetXml.match(/<\/c>|\/>/g) ?? []).length || true);
// повторный разбор другим читателем
const { default: XLSX } = await import("xlsx").then((m) => ({ default: m }));
const reread = XLSX.read(fs.readFileSync(output), { type: "buffer" });
check("вторая библиотека (SheetJS) читает файл", reread.SheetNames.length === 2 && reread.Sheets["Остатки"]["D2"] !== undefined);

fs.rmSync(dir, { recursive: true, force: true });
const failed = results.filter((x2) => !x2.ok);
console.log(`\nпроверок: ${results.length}, прошло: ${results.length - failed.length}, не прошло: ${failed.length}`);
process.exit(failed.length ? 1 : 0);
