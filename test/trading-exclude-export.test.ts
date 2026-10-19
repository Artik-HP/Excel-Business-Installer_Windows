import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { Service } from "../src/core/service";

// Регрессия независимого аудита 18.10.2026: после исключения строк (итоговая строка книги, спорная запись)
// выгрузка «исходной книги» с формулами отказывала («Структура изменена»), хотя столбцы не менялись.
const dirs: string[] = [];
const services: Service[] = [];
afterEach(() => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const recipe = {
  version: 1,
  mapping: { sku: "SKU", store: "Магазин", stock: "Остаток" },
  blankNumbers: "reject",
  rules: [{ name: "Из центра", mode: "deficit", sources: ["Центр"], targets: ["Север"], minimum: 0, targetStock: 5, pack: 1 }],
};

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-excl-"));
  dirs.push(dir);
  const source = path.join(dir, "источник.xlsx");
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Остатки");
  ws.addRow(["SKU", "Магазин", "Остаток", "Сумма"]);
  // строки 2..7: три товара в двух магазинах
  const data: [string, string, number][] = [
    ["A-1", "Центр", 20], ["A-1", "Север", 1],
    ["B-2", "Центр", 9], ["B-2", "Север", 0],
    ["C-3", "Центр", 7], ["C-3", "Север", 2],
  ];
  data.forEach(([sku, store, stock], i) => {
    const row = ws.addRow([sku, store, stock]);
    row.getCell(4).value = { formula: `C${i + 2}*10`, result: stock * 10 };
  });
  // итоговая строка: без артикула и магазина, с формулой по столбцу
  ws.addRow([null, null, { formula: "SUM(C2:C7)", result: 39 }]);
  await wb.xlsx.writeFile(source);
  const svc = new Service(dir);
  services.push(svc);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const x = (a: string, i: unknown = {}, file?: string, files?: string[]): Promise<any> => svc.execute(a as never, i, file, undefined, files) as Promise<any>;
  const view = await x("tradeOpen", {}, undefined, [source]);
  return { dir, source, x, view, table: view.tables[0].id as string, session: view.session as string };
}
const read = async (file: string) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  return wb.getWorksheet("Остатки")!;
};

describe("выгрузка исходной книги после исключения строк", () => {
  it("итоговая строка исключается, план применяется, формулы и итоговая строка остаются на месте", async () => {
    const { dir, x, view, session, table } = await setup();
    const quality = await x("tradeQuality", { session, tables: [table], mapping: recipe.mapping, blankNumbers: "reject" });
    const totals = quality.issues.filter((i: { row: number }) => i.row === 8);
    expect(totals.length).toBeGreaterThan(0);
    await x("tradeExcludeRows", { session, rows: [{ table, row: 8 }], confirm: true });
    const plan = await x("tradePlan", { session, tables: [table], recipe });
    expect(plan.lines.length).toBeGreaterThan(0);
    await x("tradeApply", { session, plan: plan.id, confirm: true });
    const output = path.join(dir, "результат.xlsx");
    await x("tradeExport", { session, kind: "original", table, version: "2007" }, output);
    const sheet = await read(output);
    // по плану Север добирает до 5: A-1 +4, B-2 +5, C-3 +3, Центр отдаёт столько же
    expect([2, 3, 4, 5, 6, 7].map((r) => sheet.getCell(r, 3).value)).toEqual([16, 5, 4, 5, 4, 5]);
    // формулы столбца «Сумма» и итоговая формула сохранены текстом
    expect((sheet.getCell("D2").value as { formula: string }).formula).toBe("C2*10");
    expect((sheet.getCell("C8").value as { formula: string }).formula).toBe("SUM(C2:C7)");
    expect(view.tables[0].count).toBe(6 + 1);
  });

  it("исключённая строка в середине таблицы не сдвигает правки на соседние строки", async () => {
    const { dir, x, session, table } = await setup();
    // исключаем B-2/Центр (строка 4): оставшиеся строки смещаются по индексам, но не по номерам листа
    await x("tradeExcludeRows", { session, rows: [{ table, row: 4 }, { table, row: 8 }], confirm: true });
    const plan = await x("tradePlan", { session, tables: [table], recipe });
    await x("tradeApply", { session, plan: plan.id, confirm: true });
    const output = path.join(dir, "без-строки-4.xlsx");
    await x("tradeExport", { session, kind: "original", table, version: "2007" }, output);
    const sheet = await read(output);
    const stocks = [2, 3, 4, 5, 6, 7].map((r) => sheet.getCell(r, 3).value);
    // строка 4 (Центр B-2 = 9) осталась как была; строка 5 (Север B-2) не менялась: источника в плане для B-2 нет
    expect(stocks[2]).toBe(9);
    expect(stocks[3]).toBe(0);
    // A-1: Север добирает 4 из Центра; C-3: Север добирает 3 из Центра
    expect(stocks[0]).toBe(16);
    expect(stocks[1]).toBe(5);
    expect(stocks[4]).toBe(4);
    expect(stocks[5]).toBe(5);
  });

  describe("отчёт с магазинами в объединённых строках (итоги магазинов — числа в строке магазина)", () => {
    const groupedRecipe = {
      version: 1,
      mapping: { sku: "Артикул", store: "Магазин", stock: "Остаток", sales: "Продажи" },
      blankNumbers: "reject",
      rules: [{ name: "Из центра", mode: "deficit", sources: ["Центр"], targets: ["Север"], minimum: 0, targetStock: 5, pack: 1 }],
    };
    async function grouped() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-grp-"));
      dirs.push(dir);
      const source = path.join(dir, "отчёт.xlsx");
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Отчёт");
      ws.addRow([null, null, "Остаток", "Продажи"]);
      ws.addRow(["Артикул", "Название", null, null]);
      ws.addRow(["Центр", null, 36, 8]); // строка 3: итоги магазина — статические числа
      ws.mergeCells("A3:B3");
      ws.addRow(["K-1", "Чашка", 20, 5]);
      ws.addRow(["K-2", "Тарелка", 9, 2]);
      ws.addRow(["K-3", "Ложка", 7, 1]);
      ws.addRow(["Север", null, 3, 13]); // строка 7
      ws.mergeCells("A7:B7");
      ws.addRow(["K-1", "Чашка", 1, 4]);
      ws.addRow(["K-2", "Тарелка", 0, 6]);
      ws.addRow(["K-3", "Ложка", 2, 3]);
      await wb.xlsx.writeFile(source);
      const svc = new Service(dir);
      services.push(svc);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const x = (a: string, i: unknown = {}, file?: string, files?: string[]): Promise<any> => svc.execute(a as never, i, file, undefined, files) as Promise<any>;
      const view = await x("tradeOpen", {}, undefined, [source]);
      expect(view.tables[0].grouped).toBe(true);
      return { dir, x, session: view.session as string, table: view.tables[0].id as string };
    }
    const sheetOf = async (file: string) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(file);
      return wb.getWorksheet("Отчёт")!;
    };

    it("итоги магазинов пересчитываются по оставшимся строкам", async () => {
      const { dir, x, session, table } = await grouped();
      const plan = await x("tradePlan", { session, tables: [table], recipe: groupedRecipe });
      await x("tradeApply", { session, plan: plan.id, confirm: true });
      const output = path.join(dir, "итог.xlsx");
      await x("tradeExport", { session, kind: "original", table, version: "2007" }, output);
      const sheet = await sheetOf(output);
      expect([4, 5, 6, 8, 9, 10].map((r) => sheet.getCell(r, 3).value)).toEqual([16, 4, 4, 5, 5, 5]);
      expect(sheet.getCell("C3").value).toBe(24); // было 36, по плану ушло 4 + 5 + 3
      expect(sheet.getCell("C7").value).toBe(15); // было 3, пришло 12
      expect(sheet.getCell("D3").value).toBe(8); // «Продажи» не менялись
    });

    it("исключённая строка с нулевым остатком не мешает выгрузке и итог остаётся согласованным", async () => {
      const { dir, x, session, table } = await grouped();
      // Север/K-2 имеет остаток 0: его исключение не меняет сумму раздела
      await x("tradeExcludeRows", { session, rows: [{ table, row: 9 }], confirm: true });
      const plan = await x("tradePlan", { session, tables: [table], recipe: groupedRecipe });
      await x("tradeApply", { session, plan: plan.id, confirm: true });
      const output = path.join(dir, "итог.xlsx");
      await x("tradeExport", { session, kind: "original", table, version: "2007" }, output);
      const sheet = await sheetOf(output);
      expect(sheet.getCell("C9").value).toBe(0); // исключённая строка осталась как была
      expect([8, 10].map((r) => sheet.getCell(r, 3).value)).toEqual([5, 5]);
      expect(sheet.getCell("C7").value).toBe(10); // 3 + 4 + 3
      expect(sheet.getCell("C3").value).toBe(29); // 36 − 4 − 3
    });

    it("исключённая строка с остатком делает итог магазина несогласуемым — выгрузка отказывает понятным текстом", async () => {
      const { dir, x, session, table } = await grouped();
      await x("tradeExcludeRows", { session, rows: [{ table, row: 6 }], confirm: true });
      const plan = await x("tradePlan", { session, tables: [table], recipe: groupedRecipe });
      await x("tradeApply", { session, plan: plan.id, confirm: true });
      await expect(
        x("tradeExport", { session, kind: "original", table, version: "2007" }, path.join(dir, "итог.xlsx")),
      ).rejects.toThrow(/статический итог нельзя согласовать/);
    });
  });

  it("смена структуры по-прежнему отклоняется", async () => {
    const { dir, x, session, table } = await setup();
    await x("tradeExcludeRows", { session, rows: [{ table, row: 8 }], confirm: true });
    await x("tradeColumn", { session, table, operation: "add", name: "Новый", value: 1 });
    await expect(x("tradeExport", { session, kind: "original", table, version: "2007" }, path.join(dir, "x.xlsx"))).rejects.toThrow(/Структура изменена/);
  });
});
