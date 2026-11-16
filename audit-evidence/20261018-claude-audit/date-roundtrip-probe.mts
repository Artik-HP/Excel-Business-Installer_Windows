// Даты в Excel-модуле: открыть книгу с датами, экспортировать в CSV и XLSX, прочитать результат.
// Дата без времени не должна превращаться в «2026-10-18T00:00:00.000Z» в выгрузке для пользователя.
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
const x = (a: string, i: unknown = {}, file?: string): Promise<any> => svc.execute(a as never, i, file) as Promise<any>;
const file = path.join(dir, "даты.xlsx");
const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet("Лист");
ws.addRow(["SKU", "Дата", "Время", "Остаток"]);
ws.addRow(["A", new Date(Date.UTC(2026, 9, 18)), new Date(Date.UTC(2026, 9, 18, 14, 30, 15)), 5]);
ws.addRow(["B", new Date(Date.UTC(2024, 1, 29)), new Date(Date.UTC(2024, 1, 29, 0, 0, 1)), 6]);
ws.getColumn(2).numFmt = "dd.mm.yyyy";
ws.getColumn(3).numFmt = "dd.mm.yyyy hh:mm:ss";
await wb.xlsx.writeFile(file);
const opened = await x("excelOpen", {}, file);
const sheet = opened.sheets[0].name;
let bad = 0;
for (const ext of ["csv", "xlsx", "txt"]) {
  const out = path.join(dir, `выгрузка.${ext}`);
  try {
    await x("excelExport", { token: opened.token, sheet }, out);
  } catch (e) {
    console.log(`${ext}: ОШИБКА ${(e as Error).message}`);
    bad++;
    continue;
  }
  if (ext === "xlsx") {
    const r = new ExcelJS.Workbook();
    await r.xlsx.readFile(out);
    const s = r.worksheets[0];
    const cell = (a: string) => s.getCell(a);
    console.log(`xlsx: B2=${JSON.stringify(cell("B2").value)} fmt=${cell("B2").numFmt} | C2=${JSON.stringify(cell("C2").value)} fmt=${cell("C2").numFmt}`);
    const isDate = cell("B2").value instanceof Date;
    if (!isDate) {
      console.log("  ВНИМАНИЕ: в XLSX дата стала не датой Excel, а значением:", typeof cell("B2").value);
      bad++;
    }
  } else {
    const text = fs.readFileSync(out, "utf8").replace(/^﻿/, "");
    console.log(`${ext}:\n${text.split(/\r?\n/).slice(0, 3).map((l) => "   " + l).join("\n")}`);
    if (/T00:00:00(\.000)?Z/.test(text)) {
      console.log("  ВНИМАНИЕ: в текстовой выгрузке даты записаны с «T00:00:00.000Z»");
      bad++;
    }
  }
}
svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
