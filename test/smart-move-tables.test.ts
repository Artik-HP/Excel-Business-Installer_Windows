import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { Service } from "../src/core/service";
import type { Action } from "../src/shared/contracts";
import type { TradeTable, TradeView } from "../src/shared/trading";
import type {
  SmartMoveSchema,
  SmartMoveSpecInput,
  SmartMoveTableCatalog,
  SmartMoveTablePlan,
  SmartMoveTableSuggestion,
  SmartTableMapping,
} from "../src/shared/smart-move";
import { planSmartMove } from "../src/core/smart-move/engine";
import { applyToTables, buildTableDataset } from "../src/core/smart-move/table-source";
import { roleOf, suggestRoles } from "../src/shared/smart-synonyms";
import { capabilityOf } from "../src/shared/permissions";

const roots: string[] = [],
  services: Service[] = [];
afterEach(async () => {
  for (const s of services.splice(0)) {
    s.workflow.dispose();
    s.db.close();
  }
  for (const r of roots.splice(0)) await fs.rm(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const mapping: SmartTableMapping = {
  storeFrom: "column",
  store: "Магазин",
  sku: "Артикул",
  name: "Название",
  stock: "Остаток",
  sales: "Продажи",
};
function table(rows: TradeTable["rows"], extra: Partial<TradeTable> = {}, headers?: string[]): TradeTable {
  return {
    id: randomUUID(),
    file: "stock.xlsx",
    sheet: "Лист1",
    headers: headers ?? ["Магазин", "Артикул", "Название", "Остаток", "Продажи", "Приход", "Вес"],
    rows,
    rowNumbers: rows.map((_, i) => i + 2),
    formulaCells: [],
    warnings: [],
    ...extra,
  };
}
const build = (t: TradeTable[], m: SmartTableMapping = mapping, blank: "reject" | "zero" = "reject") =>
  buildTableDataset(t, m, { blank, lang: "ru" });
const plan = (t: TradeTable[], spec: SmartMoveSpecInput = {}, m: SmartTableMapping = mapping) =>
  planSmartMove(build(t, m).dataset, spec);

describe("Smart move over Excel tables (pure adapter)", () => {
  const rows = (): TradeTable["rows"] => [
    ["Магазин 1", "A", "Чай", 10, 1, null, 7],
    ["Магазин 2", "A", "Чай", 0, 8, 5, 3],
    ["Магазин 3", "A", "Чай", 2, 4, "", 9],
    ["Магазин 4", "A", "Чай", 1, 0, "  ", 1],
  ];

  it("T23 uses any user column in conditions and as a ranking metric", () => {
    const t = table(rows());
    const p = plan([t], {
      sources: { mode: "only", stores: ["Магазин 1"] },
      constraints: { targetStock: 4000 },
      strategy: { kind: "ranked", keys: [{ metric: { field: "Вес" }, dir: "desc" }], fill: "sequential" },
      filter: { type: "cond", field: "Вес", op: "gte", value: "7" },
    });
    expect(p.ok).toBe(true);
    // по Весу (3, 9, 1): сначала Магазин 3, но его место (2 из 4) — 2, затем Магазин 2, потом Магазин 4
    expect(p.lines.map((l) => [l.toName, l.qty / 1000])).toEqual([
      ["Магазин 3", 2],
      ["Магазин 2", 4],
      ["Магазин 4", 3],
    ]);
  });

  it("T5 keeps empty, zero, spaces and empty-formula results distinct", () => {
    const t = table([
      ["М1", "E1", "", 3, 1, null, 0],
      ["М1", "E2", "", 3, 1, "", 0],
      ["М1", "E3", "", 3, 1, "   ", 0],
      ["М1", "E4", "", 3, 1, 0, 0],
      ["М1", "E5", "", 3, 1, "0", 0],
      // получателем может быть только магазин, у которого артикул есть в таблице
      ...["E1", "E2", "E3", "E4", "E5"].map((sku): TradeTable["rows"][number] => ["М2", sku, "", 0, 1, null, 0]),
    ]);
    const only = (op: "empty" | "blank" | "whitespace" | "numberZero" | "textZero") =>
      [
        ...new Set(
          plan([t], {
            sources: { mode: "only", stores: ["М1"] },
            filter: { type: "cond", field: "Приход", op },
          }).lines.map((l) => l.sku),
        ),
      ].sort();
    expect(only("empty")).toEqual(["E1", "E2", "E3"]);
    expect(only("blank")).toEqual(["E1", "E2"]);
    expect(only("whitespace")).toEqual(["E3"]);
    expect(only("numberZero")).toEqual(["E4"]);
    expect(only("textZero")).toEqual(["E5"]);
  });

  it("takes the store from the sheet name or the file name", () => {
    const a = table([["x", "A", "", 5, 1]], { sheet: "Центр" }, ["x", "Артикул", "Название", "Остаток", "Продажи"]);
    const b = table([["x", "A", "", 0, 3]], { sheet: "Юг" }, ["x", "Артикул", "Название", "Остаток", "Продажи"]);
    const m: SmartTableMapping = { storeFrom: "sheet", sku: "Артикул", stock: "Остаток", sales: "Продажи", name: "Название" };
    const p = plan([a, b], {}, m);
    expect(p.lines.map((l) => [l.fromName, l.toName, l.qty / 1000])).toEqual([["Центр", "Юг", 5]]);
    const files = plan(
      [{ ...a, file: "m1.xlsx" }, { ...b, file: "m2.xlsx" }],
      {},
      { ...m, storeFrom: "file" },
    );
    expect(files.lines.map((l) => [l.fromName, l.toName])).toEqual([["m1.xlsx", "m2.xlsx"]]);
    // одинаковые названия листов в разных файлах нельзя считать разными магазинами
    const clash = plan([a, { ...b, sheet: "Центр" }], {}, m);
    expect(clash.ok).toBe(false);
    expect(clash.problems[0]).toContain("Названия листов");
    // «Магазин» доступен в условиях даже когда его нет столбцом
    const byStore = plan([a, b], { filter: { type: "cond", field: "Магазин", op: "eq", value: "Центр" } }, m);
    expect(byStore.lines.map((l) => l.fromName)).toEqual(["Центр"]);
  });

  it("a real «Магазин» column is not overwritten by the sheet or file name", () => {
    const headers = ["Магазин", "Артикул", "Название", "Остаток", "Продажи"];
    const a = table([["Южный", "A", "", 5, 1]], { sheet: "Центр" }, headers);
    const b = table([["Северный", "A", "", 0, 3]], { sheet: "Юг" }, headers);
    const m: SmartTableMapping = { storeFrom: "sheet", sku: "Артикул", stock: "Остаток", sales: "Продажи", name: "Название" };
    const p = plan([a, b], { filter: { type: "cond", field: "Магазин", op: "eq", value: "Южный" } }, m);
    // условие читает значение из настоящего столбца, а магазином остаётся лист
    expect(p.lines.map((l) => [l.fromName, l.toName, l.qty / 1000])).toEqual([["Центр", "Юг", 5]]);
  });

  it("the period of the sales column comes from the request, not a fixed 30 days", () => {
    const t = table([
      ["М1", "A", "", 100, 0, null, 0],
      ["М2", "A", "", 0, 8, null, 0],
      ["М3", "A", "", 4, 2, null, 0],
    ]);
    const spec: SmartMoveSpecInput = {
      sources: { mode: "only", stores: ["М1"] },
      strategy: { preset: "forecastDemand" },
      constraints: { coverDays: 120 },
    };
    const days = (periodDays?: number) => {
      const b = buildTableDataset([t], mapping, { blank: "reject", lang: "ru", periodDays });
      return { days: b.dataset.periodDays, to: [...new Set(planSmartMove(b.dataset, spec).lines.map((l) => l.toName))] };
    };
    expect(days()).toEqual({ days: 30, to: ["М2", "М3"] });
    // за 90 дней те же продажи означают меньший спрос: у М3 хватает остатка, получатель один
    expect(days(90)).toEqual({ days: 90, to: ["М2"] });
  });

  it("excludes rows that cannot be trusted and tells why: formula, blank, text, negative, no SKU", () => {
    const t = table(
      [
        ["М1", "A", "", 5, 1],
        ["М2", "A", "", "=SUM(D3:D4)", 1],
        ["М3", "A", "", null, 1],
        ["М4", "A", "", "#N/A", 1],
        ["М5", "A", "", -3, 1],
        ["М6", "", "", 4, 1],
        ["М7", "A", "", 0, 1],
      ],
      { formulaCells: ["3:3"] },
    );
    const b = build([t]);
    const reasons = b.excluded.map((e) => e.reason).join(" | ");
    expect(reasons).toContain("формула");
    expect(reasons).toContain("пустое число");
    expect(reasons).toContain("не число");
    expect(reasons).toContain("отрицательный");
    expect(reasons).toContain("пустой артикул");
    expect(b.dataset.rows.map((r) => r.store)).toEqual(["М1", "М7"]);
    expect(b.dataset.warnings!.join(" ")).toContain("Строк вне расчёта: 5");
    const p = planSmartMove(b.dataset, {});
    expect(p.lines.map((l) => [l.fromName, l.toName])).toEqual([["М1", "М7"]]);
    // явная настройка: пустое считается нулём, но формула и текст остаются исключёнными
    const zero = build([t], mapping, "zero");
    expect(zero.dataset.rows.map((r) => r.store)).toEqual(["М1", "М3", "М7"]);
  });

  it("treats blank or text sales as unknown, never as zero", () => {
    const t = table([
      ["М1", "A", "", 9, null],
      ["М2", "A", "", 0, ""],
      ["М3", "A", "", 0, "n/a"],
      ["М4", "A", "", 0, 2],
    ]);
    const b = build([t]);
    expect(b.dataset.rows.map((r) => r.sales)).toEqual([null, null, null, 2000]);
    const p = planSmartMove(b.dataset, {
      sources: { mode: "only", stores: ["М1"] },
      constraints: { targetStock: 3000 },
      strategy: { preset: "lowestSales" },
    });
    expect(p.lines.map((l) => l.toName)).toEqual(["М4", "М2", "М3"]);
    expect(p.warnings.join(" ")).toContain("Нет данных");
    expect(b.dataset.warnings!.join(" ")).toContain("не число");
  });

  it("reports missing mapped columns and damaged sheets as blocking problems", () => {
    const damaged = table([["М1", "A", "", 3]], { sheet: "Повреждённый" }, ["Магазин", "Артикул", "Название", "Остаток"]);
    const healthy = table(rows());
    const p = plan([healthy, damaged]);
    expect(p.ok).toBe(false);
    expect(p.lines).toEqual([]);
    expect(p.problems.join(" ")).toContain("Повреждённый");
    expect(p.problems.join(" ")).toContain("Продажи");
    const empty = plan([table([])]);
    expect(empty.ok).toBe(false);
    expect(empty.problems[0]).toContain("нет строк");
  });

  it("rejects the same SKU twice in one store instead of summing silently", () => {
    const t = table([["М1", "A", "", 3, 1], ["М1", "A", "", 4, 1], ["М2", "A", "", 0, 1]]);
    const p = plan([t]);
    expect(p.ok).toBe(false);
    expect(p.problems[0]).toContain("Повторная строка");
  });

  it("resolves condition names through synonyms of mapped columns", () => {
    const t = table(
      [["М1", "A", "", 8, 1, null], ["М2", "A", "", 0, 5, 3]],
      {},
      ["Точка", "Код товара", "Название", "Остаток", "Продано", "Поступило"],
    );
    const m: SmartTableMapping = { storeFrom: "column", store: "Точка", sku: "Код товара", stock: "Остаток", sales: "Продано", name: "Название", receipts: "Поступило" };
    // «Приход», «Реализация» и «Артикул» — синонимы ролей, а столбцы названы иначе
    const p = plan([t], { filter: { type: "group", op: "and", rules: [
      { type: "cond", field: "Приход", op: "empty" },
      { type: "cond", field: "Реализация", op: "lt", value: "3" },
      { type: "cond", field: "Артикул", op: "eq", value: "A" },
    ] } }, m);
    expect(p.ok).toBe(true);
    expect(p.lines.map((l) => l.fromName)).toEqual(["М1"]);
  });

  it("applies the plan to a working copy without touching formulas or other cells", () => {
    const t = table(
      [
        ["М1", "A", "Чай", 10, 1, null, 7],
        ["М2", "A", "Чай", 0, 8, null, 3],
        ["М3", "A", "Чай", "=D2+1", 5, null, 3],
      ],
      { formulaCells: ["4:3"] },
    );
    const b = build([t]);
    const p = planSmartMove(b.dataset, { sources: { mode: "only", stores: ["М1"] } });
    expect(p.lines.map((l) => [l.toName, l.qty / 1000])).toEqual([["М2", 10]]);
    const [after] = applyToTables([t], b, p);
    expect(after.rows[0][3]).toBe(0);
    expect(after.rows[1][3]).toBe(10);
    expect(after.rows[2]).toBe(t.rows[2]);
    expect(t.rows[0][3]).toBe(10);
  });

  it("handles fractional goods in thousandths and whole pieces otherwise", () => {
    const t = table([["М1", "kg", "", 5.5, 1], ["М2", "kg", "", 0, 1], ["М1", "pc", "", 5, 1], ["М2", "pc", "", 0, 1]]);
    const p = plan([t], { sources: { mode: "only", stores: ["М1"] } });
    expect(p.lines.map((l) => [l.sku, l.qty])).toEqual([["kg", 5500], ["pc", 5000]]);
  });

  it("T22 plans a large workbook quickly and deterministically", () => {
    const stores = Array.from({ length: 25 }, (_, i) => "Магазин " + (i + 1));
    const big: TradeTable["rows"] = [];
    for (let s = 0; s < 4000; s++)
      for (const st of stores)
        big.push([st, "SKU" + s, "Товар", (s * 7 + st.length * 3) % 23, (s + st.length) % 11, null, 1]);
    const t = table(big);
    const started = performance.now();
    const first = plan([t], { filter: { type: "cond", field: "Остаток", op: "gt", value: "15" }, constraints: { targetStock: 12000 } });
    const elapsed = performance.now() - started;
    expect(first.ok).toBe(true);
    expect(first.lines.length).toBeGreaterThan(1000);
    expect(plan([t], { filter: { type: "cond", field: "Остаток", op: "gt", value: "15" }, constraints: { targetStock: 12000 } }).hash).toBe(first.hash);
    expect(elapsed).toBeLessThan(15000);
  });
});

describe("Smart move synonyms and saved file schemas", () => {
  it("recognises store, SKU, receipts and sales in Russian, Ukrainian and English", () => {
    expect(roleOf("Торговая точка")).toBe("store");
    expect(roleOf("Склад")).toBe("store");
    expect(roleOf("SKU")).toBe("sku");
    expect(roleOf("Код товара")).toBe("sku");
    expect(roleOf("Поступление")).toBe("receipts");
    expect(roleOf("Получено")).toBe("receipts");
    expect(roleOf("Реализация")).toBe("sales");
    expect(roleOf("Продано")).toBe("sales");
    expect(roleOf("Залишок")).toBe("stock");
    expect(suggestRoles(["Точка", "Артикул", "Остаток", "Продано", "Приход", "Остаток2"])).toMatchObject({
      store: "Точка",
      sku: "Артикул",
      stock: "Остаток",
      sales: "Продано",
      receipts: "Приход",
    });
    // два подходящих столбца — не угадываем
    expect(suggestRoles(["Остаток", "Количество"]).stock).toBeUndefined();
  });
});

async function session() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sf-smart-tables-"));
  roots.push(root);
  const svc = new Service(path.join(root, "data"));
  services.push(svc);
  const file = path.join(root, "stock.xlsx");
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Данные");
  sheet.addRows([
    ["Магазин", "Артикул", "Название", "Остаток", "Продажи", "Приход", "Сумма"],
    ["Магазин 1", "A", "Чай", 10, 1, null, 0],
    ["Магазин 2", "A", "Чай", 0, 8, 5, 0],
    ["Магазин 3", "A", "Чай", 4, 2, null, 0],
    ["Магазин 4", "A", "Чай", 1, 0, null, 0],
  ]);
  for (let r = 2; r <= 5; r++) sheet.getCell(`G${r}`).value = { formula: `D${r}*2`, result: 0 };
  sheet.getCell("A1").font = { bold: true };
  sheet.getCell("D2").numFmt = "0.000";
  await book.xlsx.writeFile(file);
  const call = <T>(action: Action, input: unknown, caps: readonly ("data" | "stock")[] = ["data", "stock"]) =>
    svc.execute(action, input, undefined, undefined, action === "tradeOpen" ? [file] : undefined, caps, "alice") as Promise<T>;
  const view = await call<TradeView>("tradeOpen", {});
  return { svc, call, view, file, root };
}

describe("Smart move over a real workbook session", () => {
  it("plans from the session, applies to the working copy and keeps formulas and formatting in the original copy export", async () => {
    const x = await session();
    const tables = x.view.tables.map((t) => t.id);
    const m: SmartTableMapping = { storeFrom: "column", store: "Магазин", sku: "Артикул", stock: "Остаток", name: "Название", sales: "Продажи", receipts: "Приход" };
    const spec: SmartMoveSpecInput = {
      name: "Приход пуст",
      sources: { mode: "only", stores: ["Магазин 1", "Магазин 3"] },
      filter: { type: "cond", field: "Приход", op: "empty" },
      strategy: { preset: "lowestSales" },
    };
    const catalog = await x.call<SmartMoveTableCatalog>("smartMoveTableCatalog", { session: x.view.session, tables, mapping: m });
    expect(catalog.stores.map((s) => s.name)).toEqual(["Магазин 1", "Магазин 2", "Магазин 3", "Магазин 4"]);
    expect(catalog.fields.map((f) => f.name)).toContain("Сумма");
    const plan1 = await x.call<SmartMoveTablePlan>("smartMoveTablePlan", { session: x.view.session, tables, mapping: m, spec });
    expect(plan1.ok).toBe(true);
    expect(plan1.tradePlan).toBeTruthy();
    // источники М1=10 и М3=4 (14 штук); получатели М4 (продажи 0) и М2 (продажи 8) — по 7
    const got: Record<string, number> = {};
    for (const l of plan1.lines) got[l.toName] = (got[l.toName] ?? 0) + l.qty / 1000;
    expect(got).toEqual({ "Магазин 4": 7, "Магазин 2": 7 });
    const view = await x.call<TradeView>("tradeApply", { session: x.view.session, plan: plan1.tradePlan, confirm: true });
    expect(view.canUndo).toBe(true);
    const out = path.join(x.root, "result.xlsx");
    await x.svc.execute("tradeExport", { session: x.view.session, kind: "original", table: tables[0], version: "2007" }, out, undefined, undefined, ["data"], "alice");
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(out);
    const ws = book.getWorksheet("Данные")!;
    // исходная книга правится точечно: новые остатки, а формулы и оформление прежние
    expect([2, 3, 4, 5].map((r) => ws.getCell(`D${r}`).value)).toEqual([0, 7, 0, 8]);
    expect((ws.getCell("G2").value as { formula: string }).formula).toBe("D2*2");
    expect((ws.getCell("G5").value as { formula: string }).formula).toBe("D5*2");
    expect(ws.getCell("A1").font?.bold).toBe(true);
    expect(ws.getCell("D2").numFmt).toBe("0.000");
    // исходный файл пользователя не тронут
    const original = new ExcelJS.Workbook();
    await original.xlsx.readFile(x.file);
    expect(original.getWorksheet("Данные")!.getCell("D2").value).toBe(10);
    // повторное применение того же плана запрещено
    await expect(x.call("tradeApply", { session: x.view.session, plan: plan1.tradePlan, confirm: true })).rejects.toThrow("уже применён");
  });

  it("the period in the request reaches the table plan through the service", async () => {
    const x = await session();
    const tables = x.view.tables.map((t) => t.id);
    const m: SmartTableMapping = { storeFrom: "column", store: "Магазин", sku: "Артикул", stock: "Остаток", name: "Название", sales: "Продажи" };
    const spec = (days: number): SmartMoveSpecInput => ({
      sources: { mode: "only", stores: ["Магазин 1"] },
      strategy: { preset: "forecastDemand" },
      constraints: { coverDays: 120 },
      period: { days },
    });
    const to = async (days: number) => {
      const p = await x.call<SmartMoveTablePlan>("smartMoveTablePlan", { session: x.view.session, tables, mapping: m, spec: spec(days) });
      return [...new Set(p.lines.map((l) => l.toName))].sort();
    };
    expect(await to(30)).toEqual(["Магазин 2", "Магазин 3"]);
    expect(await to(90)).toEqual(["Магазин 2"]);
  });

  it("a priority column mapped in the table is enough for the priority strategy", async () => {
    const t = table(
      [
        ["М1", "A", "", 10, 0, 0],
        ["М2", "A", "", 0, 0, 1],
        ["М3", "A", "", 0, 0, 9],
      ],
      {},
      ["Магазин", "Артикул", "Название", "Остаток", "Продажи", "Приоритет"],
    );
    const m: SmartTableMapping = { ...mapping, priority: "Приоритет" };
    const p = plan(
      [t],
      { sources: { mode: "only", stores: ["М1"] }, strategy: { preset: "priority" }, constraints: { maxAtTarget: 4000 } },
      m,
    );
    expect(p.ok).toBe(true);
    expect(p.lines[0].toName).toBe("М3");
    // без сопоставленного столбца приоритетов расчёт честно отказывает
    const none = plan([t], { sources: { mode: "only", stores: ["М1"] }, strategy: { preset: "priority" } });
    expect(none.ok).toBe(false);
  });

  it("suggests a mapping and remembers a schema for the same set of headers", async () => {
    const x = await session();
    const table = x.view.tables[0];
    const first = await x.call<SmartMoveTableSuggestion>("smartMoveTableSuggest", { session: x.view.session, table: table.id });
    expect(first.source).toBe("synonyms");
    expect(first.mapping).toMatchObject({ store: "Магазин", sku: "Артикул", stock: "Остаток", sales: "Продажи", receipts: "Приход" });
    const mapping = { storeFrom: "column" as const, store: "Магазин", sku: "Артикул", stock: "Остаток", sales: "Продажи", name: "Название" };
    const saved = await x.call<SmartMoveSchema[]>("smartMoveSchemaSave", { name: "Выгрузка 1С", headers: table.headers, mapping });
    expect(saved.map((s) => s.name)).toEqual(["Выгрузка 1С"]);
    const again = await x.call<SmartMoveTableSuggestion>("smartMoveTableSuggest", { session: x.view.session, table: table.id });
    expect(again).toMatchObject({ source: "schema", schema: "Выгрузка 1С" });
    expect(again.mapping).toMatchObject(mapping);
    await expect(
      x.call("smartMoveSchemaSave", { name: "Плохая", headers: table.headers, mapping: { ...mapping, sales: "Нет такого" } }),
    ).rejects.toThrow("нет столбца");
    expect(await x.call<SmartMoveSchema[]>("smartMoveSchemaDelete", { name: "Выгрузка 1С" })).toEqual([]);
  });

  it("is classified under the data capability, like the trade module it works with", () => {
    for (const action of ["smartMoveTablePlan", "smartMoveTableCatalog", "smartMoveTableSuggest", "smartMoveSchemaSave"] as const)
      expect(capabilityOf(action)).toBe("data");
    expect(capabilityOf("smartMovePost")).toBe("stock");
  });
});
