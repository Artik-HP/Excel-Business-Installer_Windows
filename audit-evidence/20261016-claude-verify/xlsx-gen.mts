// Генерация XLSX (отдельный процесс): <строк> <файл> [repeat]
import ExcelJS from "exceljs";
const [rows, file, mode] = [Number(process.argv[2]), process.argv[3], process.argv[4]];
const unique = mode !== "repeat";
const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: file, useSharedStrings: true, useStyles: false });
const ws = wb.addWorksheet("Data");
ws.addRow(["SKU", "Название", "Цена", "Категория"]).commit();
const cats = ["Чай", "Кофе", "Сладости", "Посуда", "Прочее"];
for (let i = 1; i <= rows; i++) ws.addRow([unique ? "SKU-" + i : "SKU-" + (i % 1000), unique ? "Товар номер " + i : "Товар " + (i % 1000), (i % 9973) / 100, cats[i % 5]]).commit();
await ws.commit(); await wb.commit();
