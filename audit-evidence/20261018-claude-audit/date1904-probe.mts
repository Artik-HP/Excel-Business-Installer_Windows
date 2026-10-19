// Книги из Excel для Mac могут хранить даты в системе 1904 года: прочитанная дата не должна сдвигаться на 4 года и 1 день.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(path.resolve("src") + path.sep).href;
const { Service } = await import(src + "core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-1904-"));
const svc = new Service(dir);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const x = (a: string, i: unknown = {}, file?: string, files?: string[]): Promise<any> => svc.execute(a as never, i, file, undefined, files) as Promise<any>;
let failed = 0;
for (const system of [false, true]) {
  const file = path.join(dir, `dates-${system ? 1904 : 1900}.xlsx`);
  const wb = new ExcelJS.Workbook();
  wb.properties.date1904 = system;
  const ws = wb.addWorksheet("Лист");
  ws.addRow(["SKU", "Дата", "Остаток"]);
  ws.addRow(["A", new Date(Date.UTC(2026, 9, 18)), 5]);
  ws.addRow(["B", new Date(Date.UTC(2024, 1, 29)), 6]); // 29 февраля високосного года
  ws.addRow(["C", new Date(Date.UTC(2000, 0, 1)), 7]);
  ws.getColumn(2).numFmt = "dd.mm.yyyy";
  await wb.xlsx.writeFile(file);
  const opened = await x("excelOpen", {}, file);
  const rows = await x("excelRows", { token: opened.token, sheet: opened.sheets[0].name, offset: 0, limit: 10 });
  const cells = (rows.rows ?? rows).map((r: unknown[] | { cells: unknown[] }) => (Array.isArray(r) ? r : r.cells));
  const dates = cells.map((r: unknown[]) => String(r[1]));
  console.log(`${system ? "1904" : "1900"}: excel-модуль →`, dates.join(" | "));
  const view = await x("tradeOpen", {}, undefined, [file]);
  const sample = view.tables[0].sample.map((r: unknown[]) => String(r[1]));
  console.log(`${system ? "1904" : "1900"}: торговый модуль →`, sample.join(" | "));
  const ok = dates.every((d: string, i: number) => d.includes(["2026-10-18", "2024-02-29", "2000-01-01"][i]) || d.includes(["18.10.2026", "29.02.2024", "01.01.2000"][i]));
  const okTrade = sample.every((d: string, i: number) => d.includes(["2026-10-18", "2024-02-29", "2000-01-01"][i]) || d.includes(["18.10.2026", "29.02.2024", "01.01.2000"][i]));
  if (!ok || !okTrade) failed++;
  console.log(ok && okTrade ? "  OK" : "  ДАТЫ СДВИНУТЫ");
}
svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
