import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { readTableFile } from "../src/core/table/formats";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

// Книга из Excel хранит текст в таблице общих строк. Малая таблица читается из памяти, большая — через
// индекс на диске, и результат должен быть одинаковым при любом пороге перехода.
async function book(rows: number) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-sst-"));
  dirs.push(dir);
  const file = path.join(dir, "shared.xlsx");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Data");
  sheet.addRow(["SKU", "Название", "Заметка"]);
  for (let i = 0; i < rows; i++)
    sheet.addRow([`S-${i % 700}`, `Товар № ${i} <&> "кавычки"`, i % 5 ? "" : "Повтор"]);
  await workbook.xlsx.writeFile(file);
  return file;
}

it("reads shared strings from memory, from disk and across the switch with identical results", async () => {
  const file = await book(3000);
  const memory = await readTableFile(file, {});
  const disk = await readTableFile(file, { memoryStrings: { count: 0, chars: 0 } });
  const midway = await readTableFile(file, { memoryStrings: { count: 500, chars: 1e9 } });
  const byChars = await readTableFile(file, { memoryStrings: { count: 1e9, chars: 2000 } });
  expect(memory.sheets[0].rows).toHaveLength(3000);
  expect(memory.sheets[0].rows[1]).toEqual(['S-1', 'Товар № 1 <&> "кавычки"', ""]);
  for (const other of [disk, midway, byChars])
    expect(other.sheets[0].rows).toEqual(memory.sheets[0].rows);
});

it("the in-memory path is faster than the disk index", async () => {
  const file = await book(20000);
  const time = async (options: object) => {
    const started = Date.now();
    await readTableFile(file, options);
    return Date.now() - started;
  };
  await time({}); // прогрев
  const fast = await time({});
  const slow = await time({ memoryStrings: { count: 0, chars: 0 } });
  expect(fast).toBeLessThan(slow);
});
