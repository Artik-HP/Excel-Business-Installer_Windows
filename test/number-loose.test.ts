import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Decimal } from "../src/core/table/decimal";
import { applyClean } from "../src/core/table/clean";
import { cleanOpSchema } from "../src/shared/clean";
import { runTransfer } from "../src/core/table/transfer";
import { transferDefSchema } from "../src/shared/transfer";

// Аудит 19.10: перевод текста в число отбрасывал все не-цифры и склеивал остаток: «100-120» → 100120,
// «12 шт 45,00» → 1245. Теперь число должно быть одно.
describe("Decimal.parseLoose", () => {
  it.each([
    ["125,50 грн", "125.5"],
    ["$12.50", "12.5"],
    ["-5 шт", "-5"],
    ["−5", "-5"],
    ["(15)", "-15"],
    ["+7", "7"],
    ["1 234,56", "1234.56"],
    ["12 шт", "12"],
    [".5", "0.5"],
    ["№12", "12"],
    ["~12.5", "12.5"],
    ["10%", "10"],
  ])("%s → %s", (raw, expected) => {
    expect(Decimal.parseLoose(raw)?.toString()).toBe(expected);
  });
  it.each(["100-120", "12 шт 45,00", "1/2", "2 x 6", "12-", "(−5)", "abc", "", "-", "5+3", "10.5-12.5"])(
    "не число: %s",
    (raw) => {
      expect(Decimal.parseLoose(raw)).toBeNull();
    },
  );
});

describe("очистка «текст → число» (по умолчанию символы отбрасываются)", () => {
  it("принимает одно число с символами и не склеивает несколько", () => {
    const op = cleanOpSchema.parse({ op: "toNumber", columns: ["A"] });
    const table = {
      headers: ["A"],
      rows: [["125,50 грн"], ["12 шт 45,00"], ["(15)"], ["100-120"], ["abc"], ["−5"]],
    };
    const result = applyClean(table, [op]);
    expect(result.table.rows.map((r) => r[0])).toEqual(["125.5", "12 шт 45,00", "-15", "100-120", "abc", "-5"]);
    expect(JSON.stringify(result.reports[0])).toMatch(/"errors":3/);
  });
});

describe("конструктор переноса: столбец типа «число»", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  it("строка, где в ячейке несколько чисел, попадает в ошибки, а не получает склеенное значение", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-loose-"));
    dirs.push(dir);
    const src = path.join(dir, "price.csv");
    fs.writeFileSync(src, ["SKU;Цена", "A-1;125,50 грн", "A-2;100-120", "A-3;12 шт 45,00", "A-4;(15)", "A-5;1 234,56"].join("\n"));
    const result = await runTransfer({
      def: transferDefSchema.parse({
        mode: "copy",
        columns: [
          { source: "SKU", target: "SKU" },
          { source: "Цена", target: "Цена", type: "number", decimals: 2 },
        ],
        onRowError: "skip",
      }),
      sources: [{ id: "s", name: "price.csv", path: src }],
      dryRun: false,
      hooks: { cancelled: () => false, progress: () => {} },
      output: { file: path.join(dir, "out.csv"), backupDir: path.join(dir, "b") },
    });
    expect(result.plan.errors).toBe(2);
    expect(result.plan.errorRows.map((e) => e.row)).toEqual([3, 4]);
    const lines = fs.readFileSync(result.outputs[0].file, "utf8").replace(/^﻿/, "").split(/\r?\n/).filter(Boolean);
    expect(lines).toEqual(["SKU;Цена", "A-1;125.50", "A-4;-15.00", "A-5;1234.56"]); // настройки записи не заданы — точка
  });

  it("десятичный знак настройки применяется к столбцам типа «число», но не к артикулам и тексту", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-loose-"));
    dirs.push(dir);
    const src = path.join(dir, "price.csv");
    fs.writeFileSync(src, ["SKU;Название;Цена", "1.5;Чай 0.5 л;125,50", "007;Кофе;3"].join("\n"));
    const run = async (write: object | undefined, name: string) => {
      const result = await runTransfer({
        def: transferDefSchema.parse({
          mode: "copy",
          columns: [
            { source: "SKU", target: "SKU" },
            { source: "Название", target: "Название" },
            { source: "Цена", target: "Цена", type: "number", decimals: 2 },
          ],
        }),
        sources: [{ id: "s", name: "price.csv", path: src }],
        dryRun: false,
        hooks: { cancelled: () => false, progress: () => {} },
        output: { file: path.join(dir, name), backupDir: path.join(dir, "b"), write },
      });
      return fs.readFileSync(result.outputs[0].file, "utf8").replace(/^\ufeff/, "").split(/\r?\n/).filter(Boolean);
    };
    // запятая: число получает запятую; артикул «1.5» и текст «Чай 0.5 л» остаются как есть
    expect(await run({ delimiter: ";", decimal: "," }, "comma.csv")).toEqual(["SKU;Название;Цена", "1.5;Чай 0.5 л;125,50", "007;Кофе;3,00"]);
    // запятая как разделитель столбцов: значение с запятой берётся в кавычки
    expect(await run({ delimiter: ",", decimal: "," }, "quoted.csv")).toEqual(["SKU,Название,Цена", '1.5,Чай 0.5 л,"125,50"', '007,Кофе,"3,00"']);
    // точка
    expect(await run({ delimiter: ";", decimal: "." }, "dot.csv")).toEqual(["SKU;Название;Цена", "1.5;Чай 0.5 л;125.50", "007;Кофе;3.00"]);
  });
});
