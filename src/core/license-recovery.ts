import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Service } from "./service.js";
import { tableHandlers } from "./modules/table.js";
import { rescueTrading } from "./modules/trading.js";

/** Safe, new files only. Never overwrites a source workbook or posts a document. */
export async function rescueWork(svc: Service) {
  const directory = path.join(svc.directory, "access-recovery", new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8));
  await fs.mkdir(directory, { recursive: true });
  const files: string[] = [], errors: string[] = [];
  for (const [token, entry] of svc.excel.files) {
    const file = path.join(directory, `${files.length + 1}.xlsx`);
    try { await tableHandlers.excelExportBook!(svc, { token }, { file }); files.push(file); }
    catch {
      // The complete editor values remain recoverable if the workbook writer fails.
      const fallback = path.join(directory, `${files.length + 1}.json`);
      try { await fs.writeFile(fallback, JSON.stringify({ name: entry.fileName, sheets: entry.sheets }), { flag: "wx" }); files.push(fallback); }
      catch { errors.push("Не удалось сохранить рабочую копию таблицы. Оставьте программу открытой и выгрузите её вручную."); }
    }
  }
  try { await rescueTrading(svc, directory); } catch { errors.push("Не удалось записать торговой черновик. Используйте «Сохранить сеанс как» до закрытия окна."); }
  await fs.writeFile(path.join(directory, "recovery.json"), JSON.stringify({ files, errors, note: "Копии редактора содержат значения, включая сохранённые результаты формул. Полное оформление и формулы исходной книги сохраняются только в инструментах, где это явно предусмотрено. Исходники не изменены." }, null, 2), { flag: "wx" });
  return { directory, files, errors };
}
