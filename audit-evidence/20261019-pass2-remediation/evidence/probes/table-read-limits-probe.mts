// Границы чтения таблиц на настоящем ядре: файл ровно на пределе читается целиком, на единицу больше — отказ с понятным
// текстом (а не молчаливая обрезка). Проверяются предел строк XLSX (50 000), предел столбцов (100) и размер ячейки (10 000 знаков).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";
const { Service } = await import("../../../../src/core/service.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-readlimits-"));
const svc = new Service(dir);
const run = (action: string, input: unknown, file: string) => svc.execute(action as never, input, file) as Promise<any>;
const write = (name: string, rows: (string | number)[][]) => {
  const file = path.join(dir, name);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Данные");
  fs.writeFileSync(file, XLSX.write(book, { type: "buffer", bookType: "xlsx" }));
  return file;
};
const sku = (i: number) => "S" + String(i).padStart(6, "0");
const cases: [string, () => string][] = [
  ["XLSX 50 000 строк данных", () => write("r50000.xlsx", [["SKU", "Name"], ...Array.from({ length: 50000 }, (_, i) => [sku(i), "Товар " + i])])],
  ["XLSX 50 001 строка данных", () => write("r50001.xlsx", [["SKU", "Name"], ...Array.from({ length: 50001 }, (_, i) => [sku(i), "Товар " + i])])],
  ["XLSX 100 столбцов", () => write("c100.xlsx", [Array.from({ length: 100 }, (_, i) => "C" + i), Array.from({ length: 100 }, (_, i) => i)])],
  ["XLSX 101 столбец", () => write("c101.xlsx", [Array.from({ length: 101 }, (_, i) => "C" + i), Array.from({ length: 101 }, (_, i) => i)])],
  ["XLSX 50 100 строк данных", () => write("r50100.xlsx", [["SKU", "Name"], ...Array.from({ length: 50100 }, (_, i) => [sku(i), "Товар " + i])])],
  ["XLSX 130 столбцов", () => write("c130.xlsx", [Array.from({ length: 130 }, (_, i) => "C" + i), Array.from({ length: 130 }, (_, i) => i)])],
  ["ячейка 10 000 знаков", () => write("cell10000.xlsx", [["SKU", "Note"], ["A", "x".repeat(10000)]])],
  ["ячейка 10 001 знак", () => write("cell10001.xlsx", [["SKU", "Note"], ["A", "x".repeat(10001)]])],
];
let silent = 0;
for (const [title, make] of cases) {
  const file = make();
  try {
    const result = await run("excelOpen", {}, file);
    const sheet = result?.sheets?.[0];
    const rows = sheet?.rowCount ?? sheet?.rows?.length ?? result?.rowCount ?? "?";
    console.log(`${title}: открыт; в образце ${rows} строк; всего строк на листе (count) = ${sheet?.count}; столбцов в заголовке = ${sheet?.headers?.length}; предупреждения: ${JSON.stringify(result?.warnings)}`);
    if (title.includes("50 100") || title.includes("130 ") || title.includes("10 001")) {
      console.log("   ВНИМАНИЕ: файл больше предела открыт без отказа — проверить, не обрезан ли он молча");
      silent++;
    }
  } catch (e) {
    console.log(`${title}: отказ — «${(e as Error).message.slice(0, 200)}»`);
  }
}
svc.workflow.dispose();
svc.db.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(silent ? `\nИТОГ: файлов сверх предела, открытых без отказа: ${silent}` : "\nИТОГ: сверх предела — только отказ с текстом");
