// Проба O2: что происходит с датами Excel в редакторе книги (открыть -> изменить соседнюю ячейку -> сохранить).
// Запуск: npx tsx audit-remediation-results/evidence/probes/excel-dates-probe.mts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-dates-"));
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}, ...rest: unknown[]): Promise<any> => (svc.execute as any)(a, i, ...rest);
try {
  const file = path.join(dir, "Прайс.xlsx");
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet("Лист1");
  ws.addRow(["Артикул", "Название", "Срок годности", "Цена", "Дата прихода"]);
  ws.addRow(["007", "Молоко", new Date(Date.UTC(2026, 9, 18)), 45.5, new Date(Date.UTC(2026, 8, 1, 14, 30))]);
  ws.addRow(["008", "Кефир", new Date(Date.UTC(2026, 10, 2)), 38, new Date(Date.UTC(2026, 8, 3, 9, 0))]);
  ws.getColumn(3).numFmt = "dd.mm.yyyy";
  ws.getColumn(5).numFmt = "dd.mm.yyyy hh:mm";
  await book.xlsx.writeFile(file);

  const opened = await x("excelOpenPath", { path: file }, file);
  console.log("открыто:", JSON.stringify(opened).slice(0, 300));
  const token = opened.token ?? opened.session ?? opened?.book?.token;
  const sheet = opened.sheets?.[0]?.name ?? "Лист1";
  console.log("строки в редакторе:", JSON.stringify(opened.sheets[0].rows));
  void sheet;
  const out = path.join(dir, "out.xlsx");
  const exported = await x("excelExportBook", { token }, out);
  console.log("экспорт:", JSON.stringify(exported).slice(0, 200));
  const back = new ExcelJS.Workbook();
  await back.xlsx.readFile(out);
  const row = back.worksheets[0].getRow(2);
  for (const c of [1, 3, 4, 5]) {
    const cell = row.getCell(c);
    console.log(`ячейка ${c}: Date=${cell.value instanceof Date} тип=${typeof cell.value} значение=${JSON.stringify(cell.value)} формат=${cell.numFmt}`);
  }
} catch (e) {
  console.log("ОШИБКА пробы:", (e as Error).message);
} finally {
  svc.workflow.dispose();
  svc.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
