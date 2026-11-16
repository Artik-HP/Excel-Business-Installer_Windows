// Торговый модуль: две исходные книги в одном сеансе (магазины в разных файлах), план между файлами, отмена,
// повторный план и выгрузка «исходной книги» по каждому файлу с сохранением формул.
// Запуск: npx tsx audit-evidence/20261018-claude-audit/trade-multifile-probe.mts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");

type Res = { title: string; ok: boolean; detail?: string };
const results: Res[] = [];
const check = (title: string, cond: unknown, detail = "") => {
  results.push({ title, ok: !!cond, detail });
  if (!cond) console.log(`FAIL  ${title}${detail ? " — " + detail : ""}`);
};
const eq = (title: string, a: unknown, b: unknown) => check(title, JSON.stringify(a) === JSON.stringify(b), `получено ${JSON.stringify(a)}, ожидалось ${JSON.stringify(b)}`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-multi-"));
async function book(file: string, store: string, rows: [string, number][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Склад");
  ws.addRow(["Артикул", "Точка", "Количество", "Оценка"]);
  rows.forEach(([sku, qty], i) => {
    const r = ws.addRow([sku, store, qty]);
    r.getCell(4).value = { formula: `C${i + 2}*100`, result: qty * 100 };
  });
  await wb.xlsx.writeFile(file);
}
const centre = path.join(dir, "центр.xlsx");
const north = path.join(dir, "север.xlsx");
await book(centre, "Центр", [["K-1", 30], ["K-2", 6], ["K-3", 0]]);
await book(north, "Север", [["K-1", 2], ["K-2", 0], ["K-3", 4]]);

const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}, file?: string, files?: string[]): Promise<any> => svc.execute(a as never, i, file, undefined, files) as Promise<any>;
const view = await x("tradeOpen", {}, undefined, [centre, north]);
eq("два файла — две таблицы", view.tables.map((t: { file: string; sheet: string }) => `${t.file}/${t.sheet}`).sort(), ["север.xlsx/Склад", "центр.xlsx/Склад"]);
const ids = view.tables.map((t: { id: string }) => t.id);
const recipe = {
  version: 1,
  mapping: { sku: "Артикул", store: "Точка", stock: "Количество" },
  blankNumbers: "reject",
  rules: [{ name: "Центр → Север", mode: "deficit", sources: ["Центр"], targets: ["Север"], minimum: 0, targetStock: 5, pack: 1 }],
};
const plan1 = await x("tradePlan", { session: view.session, tables: ids, recipe });
// север добирает до 5: K-1 +3, K-2 +5, K-3 +1 (всего 9); центр отдаёт 9 (30→27, 6→1, 0→… нечего отдавать у K-3)
console.log("план:", plan1.lines.map((l: { sku: string; from: string; to: string; quantity: number }) => `${l.sku} ${l.from}→${l.to} ${l.quantity}`).join("; "), "| предупреждения:", JSON.stringify(plan1.warnings));
check("остаток сохраняется планом", plan1.before === plan1.after, `${plan1.before} ≠ ${plan1.after}`);
const moved = new Map<string, number>(plan1.lines.map((l: { sku: string; quantity: number }) => [l.sku, l.quantity]));
eq("K-1: 3, K-2: 5", [moved.get("K-1"), moved.get("K-2")], [3, 5]);
check("K-3: у центра нечего отдавать — перемещения нет", !moved.has("K-3"));

await x("tradeApply", { session: view.session, plan: plan1.id, confirm: true });
// повторное применение того же плана запрещено
await x("tradeApply", { session: view.session, plan: plan1.id, confirm: true }).then(
  () => check("повторное применение того же плана отклонено", false),
  (e: Error) => check("повторное применение того же плана отклонено", /уже применён|устарел/.test(e.message), e.message),
);
// новый план на изменённом состоянии не находит новых перемещений (всё уже выровнено)
const plan2 = await x("tradePlan", { session: view.session, tables: ids, recipe });
eq("после применения новый план пуст", plan2.lines.length, 0);

// отмена возвращает исходные остатки; повторный план совпадает с первым
await x("tradeUndo", { session: view.session });
const plan3 = await x("tradePlan", { session: view.session, tables: ids, recipe });
eq("после отмены план такой же, как первый", plan3.lines.map((l: { sku: string; quantity: number }) => [l.sku, l.quantity]), plan1.lines.map((l: { sku: string; quantity: number }) => [l.sku, l.quantity]));
// отчёт по плану выгружается до применения: после применения план считается израсходованным
const planFile = path.join(dir, "план.xlsx");
await x("tradeExport", { session: view.session, kind: "plan", version: "2007" }, planFile);
await x("tradeApply", { session: view.session, plan: plan3.id, confirm: true });
await x("tradeExport", { session: view.session, kind: "plan", version: "2007" }, path.join(dir, "после.xlsx")).then(
  () => check("после применения план не выгружается как актуальный", false),
  (e: Error) => check("после применения план не выгружается как актуальный", /актуальный план/.test(e.message), e.message),
);

// выгрузка исходных книг по каждому файлу
const tableOf = (file: string) => view.tables.find((t: { file: string }) => t.file === file).id as string;
const outCentre = path.join(dir, "центр-после.xlsx");
const outNorth = path.join(dir, "север-после.xlsx");
await x("tradeExport", { session: view.session, kind: "original", table: tableOf("центр.xlsx"), version: "2007" }, outCentre);
await x("tradeExport", { session: view.session, kind: "original", table: tableOf("север.xlsx"), version: "2007" }, outNorth);
const read = async (f: string) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(f);
  return wb.getWorksheet("Склад")!;
};
const sc = await read(outCentre);
const sn = await read(outNorth);
eq("центр после: остатки", [2, 3, 4].map((r) => sc.getCell(r, 3).value), [27, 1, 0]);
eq("север после: остатки (у K-3 в центре нечего отдавать)", [2, 3, 4].map((r) => sn.getCell(r, 3).value), [5, 5, 4]);
eq("формулы «Оценка» сохранены в обоих файлах", [sc, sn].map((s) => (s.getCell("D2").value as { formula: string }).formula), ["C2*100", "C2*100"]);
eq("исходные файлы не изменены", [await read(centre), await read(north)].map((s) => [2, 3, 4].map((r) => s.getCell(r, 3).value)), [[30, 6, 0], [2, 0, 4]]);
// защита исходного файла от перезаписи
await x("tradeExport", { session: view.session, kind: "original", table: tableOf("центр.xlsx"), version: "2007" }, centre).then(
  () => check("перезапись исходного файла запрещена", false),
  (e: Error) => check("перезапись исходного файла запрещена", /защищён/.test(e.message), e.message),
);
eq("исходный файл по-прежнему содержит прежние остатки", (await read(centre)).getCell(2, 3).value, 30);
// выгрузка плана и таблиц
const pw = new ExcelJS.Workbook();
await pw.xlsx.readFile(planFile);
eq("лист плана: строк перемещений", (pw.getWorksheet("План перемещений")!.rowCount - 1), plan1.lines.length);
const tablesFile = path.join(dir, "таблицы.xlsx");
await x("tradeExport", { session: view.session, kind: "tables", version: "2007" }, tablesFile);
const tw = new ExcelJS.Workbook();
await tw.xlsx.readFile(tablesFile);
eq("выгрузка таблиц: два листа", tw.worksheets.length, 2);

svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok);
console.log(`\nпроверок: ${results.length}, прошло: ${results.length - failed.length}, не прошло: ${failed.length}`);
process.exit(failed.length ? 1 : 0);
