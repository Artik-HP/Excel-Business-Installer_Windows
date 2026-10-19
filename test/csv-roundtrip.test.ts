import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Service } from "../src/core/service";
import { autoMapping } from "../src/core/excel";

// Выгрузка каталога в CSV с десятичной запятой и повторный импорт: цены, закупочные цены и остальные
// значения должны вернуться без потерь (деньги — целые копейки).
describe("круговой обмен каталога через CSV", () => {
  const dirs: string[] = [];
  const services: Service[] = [];
  afterEach(() => {
    for (const s of services.splice(0)) {
      s.workflow.dispose();
      s.db.close();
    }
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  const open = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-roundtrip-"));
    dirs.push(dir);
    const svc = new Service(dir);
    services.push(svc);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const x = (a: string, i: unknown = {}, file?: string): Promise<any> => svc.execute(a as never, i, file) as Promise<any>;
    return { dir, svc, x };
  };
  const base = { language: "ru", theme: "light", currency: "UAH", autoBackup: "off" };
  const prices = [
    { sku: "R-1", name: "Молоко 2,5%", price: 12050, cost: 9999 },
    { sku: "R-2", name: "Хлеб «Дарницкий»", price: 75, cost: 1 },
    { sku: "R-3", name: "Набор; с точкой с запятой", price: 100099, cost: 99999 },
    { sku: "R-4", name: "Целая цена", price: 20000, cost: 10000 },
    { sku: "R-5", name: "Крупа 0.5 кг", price: 999999999, cost: 5 }, // 9 999 999,99 — предел цены
  ];

  for (const [delimiter, decimal, label] of [
    [";", "auto", "«;» и автоматическая запятая"],
    [";", "comma", "«;» и явная запятая"],
    [";", "dot", "«;» и явная точка"],
    [",", "auto", "«,» и автоматическая точка"],
    ["|", "comma", "«|» и явная запятая"],
  ] as const)
    it(`${label}: значения совпадают после повторного импорта`, async () => {
      const a = open();
      await a.x("settings", { ...base, csvDelimiter: delimiter, csvDecimal: decimal });
      for (const p of prices) await a.x("productSave", { ...p, unit: "kg" });
      const file = path.join(a.dir, "каталог.csv");
      await a.x("export", { report: "catalog" }, file);
      const text = fs.readFileSync(file, "utf8").replace(/^﻿/, "");
      const expectedSeparator = decimal === "comma" || (decimal === "auto" && delimiter === ";") ? "," : ".";
      // дробные числа в строке R-1 записаны выбранным разделителем; название с точкой и «;» не искажено
      const row = text.split("\r\n").find((l) => l.includes("R-1"))!;
      expect(row).toContain(expectedSeparator === "," ? (delimiter === "," ? '"120,5"' : "120,5") : "120.5");
      expect(text).toContain("Крупа 0.5 кг");

      const b = open();
      const opened = await b.svc.excel.open(file);
      const sheet = opened.sheets[0];
      await b.x("excelCommit", {
        id: randomUUID(),
        token: opened.token,
        sheet: sheet.name,
        mapping: autoMapping(sheet.headers),
      });
      const imported = (await b.x("snapshot", {})).products as { sku: string; name: string; price: number; cost: number }[];
      expect(imported.map((p) => [p.sku, p.name, p.price, p.cost]).sort()).toEqual(
        prices.map((p) => [p.sku, p.name, p.price, p.cost]).sort(),
      );
    });
});
