import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  runTransfer,
  type RunOptions,
  type SourceHandle,
} from "../src/core/table/transfer";
import { readTableFile } from "../src/core/table/formats";
import {
  transferDefSchema,
  type TransferDefInput,
} from "../src/shared/transfer";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});
function dir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "sf-xfer-"));
  dirs.push(d);
  return d;
}
const hooks = { cancelled: () => false, progress: () => {} };
const file = (d: string, name: string, text: string) => {
  const p = path.join(d, name);
  fs.writeFileSync(p, text);
  return p;
};
const source = (
  p: string,
  extra: Partial<SourceHandle> = {},
): SourceHandle => ({
  id: "s",
  name: path.basename(p),
  path: p,
  ...extra,
});
const def = (d: TransferDefInput) => transferDefSchema.parse(d);
const read = async (p: string) => (await readTableFile(p)).sheets[0];
async function run(
  d: string,
  options: Omit<RunOptions, "hooks" | "output"> & { out?: string },
) {
  return runTransfer({
    ...options,
    hooks,
    output: options.dryRun
      ? undefined
      : {
          file: path.join(d, options.out ?? "result.csv"),
          backupDir: path.join(d, "backups"),
        },
  });
}
const cols = (...pairs: [string, string][]) =>
  pairs.map(([source, target]) => ({ source, target }));

const supplier = (d: string) =>
  file(
    d,
    "supplier.csv",
    [
      "Код;Наименование;Закупка;Кол-во;Категория",
      "007;Чай чёрный;10,50;3;Чай",
      "008;Кофе;20;0;Кофе",
      "009;Сок яблочный;7,25;12;Соки",
      "010;Вода;3;40;Соки",
    ].join("\n"),
  );
const mapping = cols(
  ["Код", "Артикул"],
  ["Наименование", "Товар"],
  ["Закупка", "Себестоимость"],
  ["Кол-во", "Остаток"],
);

describe("Copy: any structure → any structure", () => {
  it("copies with column mapping to a new file and leaves the source untouched", async () => {
    const d = dir();
    const src = supplier(d);
    const before = fs.readFileSync(src);
    const r = await run(d, {
      def: def({ mode: "copy", columns: mapping }),
      sources: [source(src)],
      dryRun: false,
    });
    expect(r.plan).toMatchObject({
      sourceRows: 4,
      selected: 4,
      inserted: 4,
      errors: 0,
    });
    const out = await read(r.outputs[0].file);
    expect(out.headers).toEqual([
      "Артикул",
      "Товар",
      "Себестоимость",
      "Остаток",
    ]);
    expect(out.rows[0]).toEqual(["007", "Чай чёрный", "10,50", "3"]); // leading zero kept, text copied as is
    expect(fs.readFileSync(src).equals(before)).toBe(true);
    expect(r.outputs[0]).toMatchObject({ role: "output", rows: 4 });
    expect(r.outputs[0].hash).toMatch(/^[0-9a-f]{64}$/);
  });
  it("dry run writes nothing but reports everything", async () => {
    const d = dir();
    const r = await run(d, {
      def: def({ mode: "copy", columns: mapping }),
      sources: [source(supplier(d))],
      dryRun: true,
    });
    expect(r.outputs).toEqual([]);
    expect(r.plan.dryRun).toBe(true);
    expect(r.plan.inserted).toBe(4);
    expect(r.plan.diffs[0]).toMatchObject({
      kind: "insert",
      row: 2,
      values: { Артикул: "007", Товар: "Чай чёрный" },
    });
    expect(fs.readdirSync(d)).toEqual(["supplier.csv"]);
  });
  it("filters rows by a nested rule and counts skipped ones with reasons", async () => {
    const d = dir();
    const r = await run(d, {
      def: def({
        mode: "copy",
        columns: mapping,
        filter: {
          type: "group",
          op: "and",
          rules: [
            { type: "cond", field: "Кол-во", op: "gt", value: "0" },
            {
              type: "group",
              op: "or",
              rules: [
                { type: "cond", field: "Категория", op: "eq", value: "Соки" },
                { type: "cond", field: "Закупка", op: "lt", value: "11" },
              ],
            },
          ],
        },
      }),
      sources: [source(supplier(d))],
      dryRun: false,
    });
    expect(r.plan).toMatchObject({ selected: 3, skipped: 1, inserted: 3 });
    expect(r.plan.skippedRows[0]).toMatchObject({
      row: 3,
      message: "не подошла по условию отбора",
    });
    expect((await read(r.outputs[0].file)).rows.map((x) => x[0])).toEqual([
      "007",
      "009",
      "010",
    ]);
  });
  it("converts types: numbers and dates to a target format; computed and constant columns", async () => {
    const d = dir();
    const src = file(
      d,
      "s.csv",
      "SKU;Цена;Дата\nA;1 234,50 грн;14.10.2026\nB;abc;01.02.2026\nC;7;31.02.2026\n",
    );
    const r = await run(d, {
      def: def({
        mode: "copy",
        onRowError: "skip",
        columns: [
          { source: "SKU", target: "Артикул" },
          { source: "Цена", target: "Цена", type: "number", decimals: 2 },
          {
            source: "Дата",
            target: "Дата",
            type: "date",
            dateFormat: "DD.MM.YYYY",
          },
          {
            expression:
              'ROUND(NUM(REGEXREPLACE([Цена], "[^0-9,.]", "")) * 1.2, 2)',
            target: "С наценкой",
            type: "text",
          },
          { constant: "Лист поставщика", target: "Источник" },
        ],
      }),
      sources: [source(src)],
      dryRun: false,
    });
    // B has a non-numeric price, C an impossible date: both are reported, neither is silently changed
    expect(r.plan).toMatchObject({ inserted: 1, errors: 2 });
    expect(r.plan.errorRows.map((e) => e.row)).toEqual([3, 4]);
    expect(r.plan.errorRows[0].message).toContain("не число");
    const out = await read(r.outputs[0].file);
    expect(out.rows).toEqual([
      ["A", "1234.50", "14.10.2026", "1481.4", "Лист поставщика"],
    ]);
  });
  it("fails fast when asked to, naming the row", async () => {
    const d = dir();
    const src = file(d, "s.csv", "SKU;Цена\nA;1\nB;oops\n");
    await expect(
      run(d, {
        def: def({
          mode: "copy",
          onRowError: "fail",
          columns: [
            { source: "SKU", target: "A" },
            { source: "Цена", target: "P", type: "number" },
          ],
        }),
        sources: [source(src)],
        dryRun: false,
      }),
    ).rejects.toThrow("Строка 3");
    expect(fs.readdirSync(d).filter((f) => f.startsWith("result"))).toEqual([]); // no partial output
  });
  it("pre-cleans the source (trim, dedupe) before mapping, keeping source row numbers in reports", async () => {
    const d = dir();
    const src = file(d, "s.csv", "SKU;Name\n a ;Tea\nA;tea\nB;Coffee\n");
    const r = await run(d, {
      def: def({
        mode: "copy",
        preClean: [{ op: "trim" }, { op: "dedupe", columns: ["SKU", "Name"] }],
        columns: [
          { source: "SKU", target: "SKU" },
          { source: "Name", target: "Name" },
        ],
      }),
      sources: [source(src)],
      dryRun: false,
    });
    expect(r.plan.inserted).toBe(2);
    expect((await read(r.outputs[0].file)).rows).toEqual([
      ["a", "Tea"],
      ["B", "Coffee"],
    ]);
  });
  it("combines several files into one and records the source of every record", async () => {
    const d = dir();
    const a = file(d, "a.csv", "Код;Название\n1;Чай\n2;Кофе\n");
    const b = file(d, "b.csv", "Артикул;Товар\n3;Сок\n");
    const r = await run(d, {
      def: def({
        mode: "copy",
        provenanceColumn: "Источник",
        columns: [
          { source: "Код", target: "Артикул" },
          { source: "Название", target: "Название" },
        ],
      }),
      sources: [
        source(a),
        source(b, {
          id: "b",
          columns: [
            { source: "Артикул", target: "Артикул", type: "text" },
            { source: "Товар", target: "Название", type: "text" },
          ],
        }),
      ],
      dryRun: false,
    });
    expect(r.plan.inserted).toBe(3);
    expect((await read(r.outputs[0].file)).rows).toEqual([
      ["1", "Чай", "a.csv"],
      ["2", "Кофе", "a.csv"],
      ["3", "Сок", "b.csv"],
    ]);
  });
  it("splits one file into several by a column value", async () => {
    const d = dir();
    const r = await run(d, {
      def: def({
        mode: "copy",
        splitBy: "Категория",
        columns: [...mapping, { source: "Категория", target: "Категория" }],
      }),
      sources: [source(supplier(d))],
      dryRun: false,
      out: "по-категориям.csv",
    });
    expect(r.outputs.map((o) => path.basename(o.file)).sort()).toEqual([
      "по-категориям - Кофе.csv",
      "по-категориям - Соки.csv",
      "по-категориям - Чай.csv",
    ]);
    const juice = r.outputs.find((o) => o.file.includes("Соки"))!;
    expect(juice.rows).toBe(2);
    expect(r.outputs.every((o) => o.role === "split")).toBe(true);
  });
});

describe("Move leaves the original and writes a remainder file", () => {
  it("moves selected rows; the rest (not matching or failed) go to the remainder", async () => {
    const d = dir();
    const src = supplier(d);
    const before = fs.readFileSync(src);
    const r = await run(d, {
      def: def({
        mode: "move",
        columns: mapping,
        filter: { type: "cond", field: "Кол-во", op: "gt", value: "0" },
      }),
      sources: [source(src)],
      dryRun: false,
    });
    expect(r.plan).toMatchObject({ inserted: 3, skipped: 1, remainder: 1 });
    expect(
      (await read(r.outputs.find((o) => o.role === "output")!.file)).rows,
    ).toHaveLength(3);
    const rest = r.outputs.find((o) => o.role === "remainder")!;
    expect(path.basename(rest.file)).toBe("result - остаток.csv");
    const remaining = await read(rest.file);
    expect(remaining.headers).toEqual([
      "Код",
      "Наименование",
      "Закупка",
      "Кол-во",
      "Категория",
    ]);
    expect(remaining.rows).toEqual([["008", "Кофе", "20", "0", "Кофе"]]);
    expect(fs.readFileSync(src).equals(before)).toBe(true); // the source itself is never modified
  });
  it("requires exactly one source file", async () => {
    const d = dir();
    await expect(
      run(d, {
        def: def({ mode: "move", columns: mapping }),
        sources: [source(supplier(d)), source(supplier(d), { id: "2" })],
        dryRun: true,
      }),
    ).rejects.toThrow("одним файлом");
  });
});

describe("Keyed modes: update, appendNew, merge", () => {
  const store = (d: string) =>
    file(
      d,
      "store.csv",
      [
        "Артикул;Товар;Себестоимость;Остаток;Заметка",
        "007;Чай чёрный;9,00;5;хит",
        "008;Кофе;20;1;",
        "100;Другое;1;1;x",
      ].join("\n"),
    );
  const keys = [{ source: "Код", target: "Артикул" }];
  it("update changes only matched rows and reports before/after, skipping absent keys", async () => {
    const d = dir();
    const r = await run(d, {
      def: def({ mode: "update", columns: mapping, key: keys }),
      sources: [source(supplier(d))],
      target: { name: "store.csv", path: store(d) },
      dryRun: false,
    });
    expect(r.plan).toMatchObject({
      // 007: себестоимость и остаток отличаются; 008: остаток 1 → 0 (ноль — настоящее значение)
      updated: 2,
      unchanged: 0,
      skipped: 2,
      conflicts: 2,
      inserted: 0,
    });
    const upd = r.plan.diffs.find(
      (x) => x.kind === "conflict" && x.key === "007",
    )!;
    expect(upd.changes).toEqual([
      { column: "Себестоимость", before: "9,00", after: "10,50" },
      { column: "Остаток", before: "5", after: "3" },
    ]);
    const out = await read(r.outputs[0].file);
    expect(out.headers).toEqual([
      "Артикул",
      "Товар",
      "Себестоимость",
      "Остаток",
      "Заметка",
    ]);
    expect(out.rows.map((x) => x[0])).toEqual(["007", "008", "100"]);
    expect(out.rows[0].slice(2, 5)).toEqual(["10,50", "3", "хит"]); // untouched column kept
    expect(out.rows[2]).toEqual(["100", "Другое", "1", "1", "x"]); // unmatched target row untouched
    expect(r.plan.skippedRows.map((s) => s.message).join(" ")).toContain(
      "нет в целевой таблице",
    );
  });
  it("update honours updateFields and keepTarget conflict policy", async () => {
    const d = dir();
    const only = await run(d, {
      def: def({
        mode: "update",
        columns: mapping,
        key: keys,
        updateFields: ["Остаток"],
      }),
      sources: [source(supplier(d))],
      target: { name: "store.csv", path: store(d) },
      dryRun: true,
    });
    expect(only.plan.diffs.find((x) => x.key === "007")!.changes).toEqual([
      { column: "Остаток", before: "5", after: "3" },
    ]);
    const keep = await run(d, {
      def: def({
        mode: "update",
        columns: mapping,
        key: keys,
        conflict: "keepTarget",
      }),
      sources: [source(supplier(d))],
      target: { name: "store.csv", path: store(d) },
      dryRun: true,
    });
    expect(keep.plan.updated).toBe(0);
    expect(keep.plan.conflicts).toBeGreaterThan(0);
  });
  it("conflict policies skipRow and fail", async () => {
    const d = dir();
    const skip = await run(d, {
      def: def({
        mode: "update",
        columns: mapping,
        key: keys,
        conflict: "skipRow",
      }),
      sources: [source(supplier(d))],
      target: { name: "store.csv", path: store(d) },
      dryRun: true,
    });
    expect(
      skip.plan.skippedRows.some((s) => s.message.includes("конфликт")),
    ).toBe(true);
    await expect(
      run(d, {
        def: def({
          mode: "update",
          columns: mapping,
          key: keys,
          conflict: "fail",
        }),
        sources: [source(supplier(d))],
        target: { name: "store.csv", path: store(d) },
        dryRun: true,
      }),
    ).rejects.toThrow("Конфликт");
  });
  it("an empty source value does not wipe the target unless asked", async () => {
    const d = dir();
    const src = file(d, "s.csv", "Код;Остаток\n007;\n");
    const t = { name: "store.csv", path: store(d) };
    const safe = await run(d, {
      def: def({
        mode: "update",
        columns: [
          { source: "Код", target: "Артикул" },
          { source: "Остаток", target: "Остаток" },
        ],
        key: keys,
      }),
      sources: [source(src)],
      target: t,
      dryRun: true,
    });
    expect(safe.plan.updated).toBe(0);
    // with skipEmptySource=false the blank is a deliberate value; the conflict policy then decides
    const wipe = await run(d, {
      def: def({
        mode: "update",
        skipEmptySource: false,
        columns: [
          { source: "Код", target: "Артикул" },
          { source: "Остаток", target: "Остаток" },
        ],
        key: keys,
      }),
      sources: [source(src)],
      target: t,
      dryRun: true,
    });
    expect(wipe.plan.updated).toBe(1);
  });
  it("appendNew adds only keys that are not present, once", async () => {
    const d = dir();
    const src = file(
      d,
      "s.csv",
      "Код;Наименование\n007;Чай\n500;Новый\n500;Новый дубль\n501;Ещё\n",
    );
    const r = await run(d, {
      def: def({
        mode: "appendNew",
        columns: cols(["Код", "Артикул"], ["Наименование", "Товар"]),
        key: keys,
      }),
      sources: [source(src)],
      target: { name: "store.csv", path: store(d) },
      dryRun: false,
    });
    expect(r.plan).toMatchObject({ inserted: 2, skipped: 2 });
    const out = await read(r.outputs[0].file);
    expect(out.rows.map((x) => x[0])).toEqual([
      "007",
      "008",
      "100",
      "500",
      "501",
    ]);
    expect(out.rows[3]).toEqual(["500", "Новый", "", "", ""]);
  });
  it("merge combines two tables by key, appends new columns and records provenance", async () => {
    const d = dir();
    const src = file(
      d,
      "prices.csv",
      "Код;Цена розница\n007;15\n100;3\n777;99\n",
    );
    const r = await run(d, {
      def: def({
        mode: "merge",
        provenanceColumn: "Источник",
        columns: cols(["Код", "Артикул"], ["Цена розница", "Цена"]),
        key: keys,
      }),
      sources: [source(src)],
      target: { name: "store.csv", path: store(d) },
      dryRun: false,
    });
    expect(r.plan).toMatchObject({ updated: 2, inserted: 1 });
    const out = await read(r.outputs[0].file);
    expect(out.headers).toEqual([
      "Артикул",
      "Товар",
      "Себестоимость",
      "Остаток",
      "Заметка",
      "Цена",
      "Источник",
    ]);
    const byKey = Object.fromEntries(out.rows.map((x) => [x[0], x]));
    expect(byKey["007"].slice(5)).toEqual(["15", "prices.csv"]);
    expect(byKey["008"].slice(5)).toEqual(["", ""]);
    expect(byKey["777"]).toEqual(["777", "", "", "", "", "99", "prices.csv"]);
  });
  it("normalises keys (case, separators) but keeps leading zeros significant", async () => {
    const d = dir();
    const t = file(d, "t.csv", "Артикул;Цена\nAB-001;1\n007;2\n");
    const r = await run(d, {
      def: def({
        mode: "update",
        columns: cols(["Код", "Артикул"], ["Цена", "Цена"]),
        key: keys,
      }),
      sources: [source(file(d, "s.csv", "Код;Цена\nab 001;5\n7;9\n"))],
      target: { name: "t.csv", path: t },
      dryRun: true,
    });
    expect(r.plan.updated).toBe(1); // "ab 001" == "AB-001"; "7" != "007"
    expect(r.plan.skipped).toBe(1);
  });
  it("reports ambiguous keys in the target instead of picking one row", async () => {
    const d = dir();
    const t = file(d, "t.csv", "Артикул;Цена\nA;1\nA;2\n");
    const r = await run(d, {
      def: def({
        mode: "update",
        columns: cols(["Код", "Артикул"], ["Цена", "Цена"]),
        key: keys,
      }),
      sources: [source(file(d, "s.csv", "Код;Цена\nA;5\n"))],
      target: { name: "t.csv", path: t },
      dryRun: true,
    });
    expect(r.plan.errors).toBe(1);
    expect(r.plan.errorRows[0].message).toContain(
      "повторяется в целевой таблице",
    );
  });
  it("needs a target table and key columns for keyed modes", async () => {
    const d = dir();
    await expect(
      run(d, {
        def: def({ mode: "update", columns: mapping, key: keys }),
        sources: [source(supplier(d))],
        dryRun: true,
      }),
    ).rejects.toThrow("целевая таблица");
    await expect(
      run(d, {
        def: def({ mode: "merge", columns: mapping }),
        sources: [source(supplier(d))],
        target: { name: "t", path: store(d) },
        dryRun: true,
      }),
    ).rejects.toThrow("ключевые столбцы");
  });
});

describe("Replace and safety", () => {
  it("replace writes only the mapped source rows (target content is not carried over)", async () => {
    const d = dir();
    const r = await run(d, {
      def: def({ mode: "replace", columns: mapping }),
      sources: [source(supplier(d))],
      dryRun: false,
    });
    expect(r.plan.mode).toBe("replace");
    expect((await read(r.outputs[0].file)).rows).toHaveLength(4);
  });
  it("never overwrites a source file", async () => {
    const d = dir();
    const src = supplier(d);
    await expect(
      runTransfer({
        def: def({ mode: "copy", columns: mapping }),
        sources: [source(src)],
        dryRun: false,
        hooks,
        output: { file: src, backupDir: path.join(d, "b") },
      }),
    ).rejects.toThrow("совпадает с источником");
  });
  it("backs up an existing output file before replacing it and keeps it on failure", async () => {
    const d = dir();
    const existing = file(d, "result.csv", "old;data\n1;2\n");
    const r = await run(d, {
      def: def({ mode: "copy", columns: mapping }),
      sources: [source(supplier(d))],
      dryRun: false,
    });
    expect(r.backup).not.toBeNull();
    expect(fs.readFileSync(r.backup!.copy, "utf8")).toBe("old;data\n1;2\n");
    expect(fs.readFileSync(existing, "utf8")).toContain("Артикул");
  });
  it("is atomic and clean when cancelled mid-way", async () => {
    const d = dir();
    const big = file(
      d,
      "big.csv",
      ["K;V", ...Array.from({ length: 30000 }, (_, i) => `${i};${i}`)].join(
        "\n",
      ),
    );
    let calls = 0;
    await expect(
      runTransfer({
        def: def({ mode: "copy", columns: cols(["K", "K"], ["V", "V"]) }),
        sources: [source(big)],
        dryRun: false,
        hooks: { cancelled: () => ++calls > 2, progress: () => {} },
        output: { file: path.join(d, "out.csv"), backupDir: path.join(d, "b") },
      }),
    ).rejects.toThrow("отменена");
    expect(fs.readdirSync(d).sort()).toEqual(["big.csv"]); // no partial/temp files left
  });
  it("reports missing source columns before reading data", async () => {
    const d = dir();
    await expect(
      run(d, {
        def: def({ mode: "copy", columns: cols(["Нет такого", "X"]) }),
        sources: [source(supplier(d))],
        dryRun: true,
      }),
    ).rejects.toThrow("нет столбцов");
  });
  it("refuses stateful pre-cleaning of huge files with a clear message", async () => {
    const d = dir();
    const huge = file(
      d,
      "huge.csv",
      ["K;V", ...Array.from({ length: 260_000 }, (_, i) => `${i};1`)].join(
        "\n",
      ),
    );
    await expect(
      run(d, {
        def: def({
          mode: "copy",
          preClean: [{ op: "dedupe" }],
          columns: cols(["K", "K"]),
        }),
        sources: [source(huge)],
        dryRun: true,
      }),
    ).rejects.toThrow("не должен превышать");
  });
  it("uses the target table in conditions: copy only rows that are missing there", async () => {
    const d = dir();
    const t = file(d, "t.csv", "Артикул\n007\n008\n");
    const r = await run(d, {
      def: def({
        mode: "copy",
        columns: mapping,
        filter: {
          type: "cond",
          field: "Код",
          op: "notInOther",
          other: "target",
          otherField: "Артикул",
        },
      }),
      sources: [source(supplier(d))],
      target: { name: "t.csv", path: t },
      dryRun: false,
    });
    expect((await read(r.outputs[0].file)).rows.map((x) => x[0])).toEqual([
      "009",
      "010",
    ]);
  });
});

describe("Formats in, formats out", () => {
  it.each([
    [
      "json",
      '[{"Код":"007","Наименование":"Чай","Закупка":"10,5","Кол-во":"3"},{"Код":"008","Наименование":"Кофе","Закупка":"20","Кол-во":"0"}]',
    ],
    [
      "xml",
      "<r><i><Код>007</Код><Наименование>Чай</Наименование><Закупка>10,5</Закупка><Кол-во>3</Кол-во></i><i><Код>008</Код><Наименование>Кофе</Наименование><Закупка>20</Закупка><Кол-во>0</Кол-во></i></r>",
    ],
  ])("transfers %s to xlsx, json, xml, html and sql", async (ext, text) => {
    const d = dir();
    const src = file(d, `in.${ext}`, text);
    for (const target of ["xlsx", "json", "xml", "html", "sql", "csv"]) {
      const r = await run(d, {
        def: def({ mode: "copy", columns: mapping }),
        sources: [source(src)],
        dryRun: false,
        out: `out.${target}`,
      });
      expect(r.plan.inserted, target).toBe(2);
      const back = await read(r.outputs[0].file);
      expect(back.rows[0][0], target).toBe("007");
    }
  });
});
