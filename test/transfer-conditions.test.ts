import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runTransfer } from "../src/core/table/transfer";
import { readTableFile } from "../src/core/table/formats";
import { transferDefSchema } from "../src/shared/transfer";
import { categories, brands, notes, evalNode, randomTree, rng, type OracleNode } from "./helpers/rule-oracle";

// Перенос строк «по условиям» в конструкторе: какие строки выбраны, куда ушли остальные,
// отличаются ли артикулы с ведущими нулями, ничего ли не теряется и не дублируется.
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const dir = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "sf-xcond-"));
  dirs.push(d);
  return d;
};
const hooks = { cancelled: () => false, progress: () => {} };
const headers = ["Row", "SKU", "Stock", "Sales", "Reserve", "Category", "Brand", "Note"];
const sourceFile = (d: string, rows: (string | number)[][]) => {
  const p = path.join(d, "stock.csv");
  fs.writeFileSync(p, [headers.join(";"), ...rows.map((r) => r.join(";"))].join("\n"));
  return p;
};
const columns = headers.map((h) => ({ source: h, target: h }));
const rowsOf = async (p: string) => (await readTableFile(p)).sheets[0].rows.map((r) => Number(r[0]));

describe("перенос по условиям: выбор строк", () => {
  it("артикул «007» выбирает только «007», а не «7», «07» и «7.0»", async () => {
    const d = dir();
    const src = sourceFile(d, [
      [1, "7", 5, 0, 0, "Чай", "A", ""],
      [2, "007", 5, 0, 0, "Чай", "A", ""],
      [3, "07", 5, 0, 0, "Чай", "A", ""],
      [4, "7.0", 5, 0, 0, "Чай", "A", ""],
      [5, "0007", 5, 0, 0, "Чай", "A", ""],
    ]);
    const run = async (rule: object) =>
      (
        await runTransfer({
          def: transferDefSchema.parse({ mode: "copy", columns, filter: rule }),
          sources: [{ id: "s", name: "stock.csv", path: src }],
          dryRun: false,
          hooks,
          output: { file: path.join(d, `out-${Math.random()}.csv`), backupDir: path.join(d, "b") },
        })
      ).outputs[0].file;
    expect(await rowsOf(await run({ type: "cond", field: "SKU", op: "eq", value: "007" }))).toEqual([2]);
    expect(await rowsOf(await run({ type: "cond", field: "SKU", op: "in", value: "007|0007" }))).toEqual([2, 5]);
    expect(await rowsOf(await run({ type: "cond", field: "SKU", op: "eq", value: "7" }))).toEqual([1, 4]);
  });

  it("выбранные строки совпадают с независимым вычислителем (случайные условия и данные)", async () => {
    const r = rng(20261019);
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)];
    const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
    let selectedTotal = 0;
    for (let it = 0; it < 120; it++) {
      const d = dir();
      const rows = Array.from({ length: int(1, 40) }, (_, i) => [i + 1, pick(["A-1", "007", "7", "B-2"]), int(0, 60), int(0, 40), int(0, 6), pick(categories), pick(brands), pick(notes)]);
      const tree = randomTree(r);
      const src = sourceFile(d, rows);
      const result = await runTransfer({
        def: transferDefSchema.parse({ mode: "copy", columns, filter: tree }),
        sources: [{ id: "s", name: "stock.csv", path: src }],
        dryRun: false,
        hooks,
        output: { file: path.join(d, "out.csv"), backupDir: path.join(d, "b") },
      });
      const expected = rows.filter((row) => evalNode(tree as OracleNode, row, headers)).map((row) => Number(row[0]));
      expect(result.plan.selected).toBe(expected.length);
      expect(await rowsOf(result.outputs[0].file)).toEqual(expected);
      selectedTotal += expected.length;
    }
    expect(selectedTotal).toBeGreaterThan(300);
  });

  it("move: выбранное и остаток вместе дают весь источник без потерь и дублей", async () => {
    const r = rng(11);
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)];
    const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
    for (let it = 0; it < 60; it++) {
      const d = dir();
      const rows = Array.from({ length: int(1, 40) }, (_, i) => [i + 1, pick(["A-1", "007", "7"]), int(0, 60), int(0, 40), int(0, 6), pick(categories), pick(brands), pick(notes)]);
      const tree = randomTree(r);
      const src = sourceFile(d, rows);
      const result = await runTransfer({
        def: transferDefSchema.parse({ mode: "move", columns, filter: tree }),
        sources: [{ id: "s", name: "stock.csv", path: src }],
        dryRun: false,
        hooks,
        output: { file: path.join(d, "moved.csv"), backupDir: path.join(d, "b") },
      });
      const moved = await rowsOf(result.outputs.find((o) => o.role === "output")!.file);
      const remainderOutput = result.outputs.find((o) => o.role === "remainder");
      const rest = remainderOutput ? await rowsOf(remainderOutput.file) : [];
      expect([...moved, ...rest].sort((a, b) => a - b)).toEqual(rows.map((row) => Number(row[0])));
      expect(new Set([...moved, ...rest]).size).toBe(rows.length);
      expect(moved).toEqual(rows.filter((row) => evalNode(tree as OracleNode, row, headers)).map((row) => Number(row[0])));
    }
  });

  it("пробный запуск ничего не пишет и сообщает те же числа", async () => {
    const d = dir();
    const src = sourceFile(d, [
      [1, "A-1", 5, 0, 0, "Чай", "A", ""],
      [2, "A-2", 0, 0, 0, "", "B", "акция"],
    ]);
    const before = fs.readdirSync(d).sort();
    const dry = await runTransfer({
      def: transferDefSchema.parse({ mode: "copy", columns, filter: { type: "cond", field: "Category", op: "notEmpty" } }),
      sources: [{ id: "s", name: "stock.csv", path: src }],
      dryRun: true,
      hooks,
    });
    expect(dry.plan).toMatchObject({ sourceRows: 2, selected: 1 });
    expect(fs.readdirSync(d).sort()).toEqual(before);
  });
});
