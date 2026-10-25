import { describe, expect, it } from "vitest";
import {
  assistantTableOpSchema,
  type AssistantTableOpInput,
} from "../src/shared/assistant-table-ops";
import { cleanOpSchema } from "../src/shared/clean";
import type { ExcelSheet } from "../src/shared/contracts";
import { applyAssistantTableOp } from "../src/core/assistant/table-ops";
import { nativeRows, rememberCellValues } from "../src/core/table/cell-values";
import { ERROR_CATALOG } from "../src/shared/error-catalog";
import { localizeError } from "../src/shared/error-i18n";
import { LIMITS } from "../src/core/table/sheet";

const sheet = (
  headers: string[],
  rows: string[][],
  name = "target",
): ExcelSheet => ({
  name,
  headers,
  rows,
  rowNumbers: rows.map((_, i) => i + 2),
});
const run = (
  s: ExcelSheet,
  op: AssistantTableOpInput,
  sheets: ExcelSheet[] = [],
) => applyAssistantTableOp(s, assistantTableOpSchema.parse(op), sheets);
const join = {
  op: "lookup",
  sourceSheet: "source",
  key: "id",
  sourceKey: "id",
  columns: [{ from: "price", to: "price" }],
} satisfies AssistantTableOpInput;

describe("standalone assistant table operations", () => {
  it("concatenates a source in header order and preserves native values", () => {
    const a = sheet(["id", "price"], [["007", "1"]]);
    const b = sheet(["price", "id"], [["2", "008"]], "source");
    rememberCellValues(b, new Map([[2, [2, "008"]]]));
    const result = run(a, { op: "appendSheet", sourceSheet: "source" }, [b]);
    expect(result.sheet.rows).toEqual([
      ["007", "1"],
      ["008", "2"],
    ]);
    expect(nativeRows(result.sheet)[1]).toEqual(["008", 2]);
    expect(result.reports[0].added).toBe(1);
    expect(a.rows).toEqual([["007", "1"]]);
    expect(() =>
      run(a, { op: "appendSheet", sourceSheet: "source" }, [
        sheet(["id"], [["x"]], "source"),
      ]),
    ).toThrow("заголовки");
  });
  it("does not use blank keys to invent a lookup match", () => {
    const a = sheet(
      ["id", "price"],
      [
        ["", "old"],
        ["007", "old"],
      ],
    );
    const b = sheet(
      ["id", "price"],
      [
        ["", "99"],
        ["", "88"],
        ["007", "12"],
      ],
      "source",
    );
    expect(run(a, join, [b]).sheet.rows).toEqual([
      ["", "old"],
      ["007", "12"],
    ]);
  });
  it("includes every legacy schema option and delegates clean operations", () => {
    for (const option of cleanOpSchema.options)
      expect(
        assistantTableOpSchema.options.some(
          (o) => o.shape.op.value === option.shape.op.value,
        ),
      ).toBe(true);
    const result = run(sheet(["id"], [[" 007 "]]), { op: "trim" });
    expect(result.sheet.rows).toEqual([["007"]]);
    expect(result.reports[0]).toMatchObject({ op: "trim", changed: 1 });
  });
  it("rejects unknown fields, empty updates, excessive cells and unsafe operations", () => {
    for (const op of [
      { op: "appendRows", rows: [["x"]], code: "x" },
      { op: "trim", code: "x" },
      { op: "removeEmptyRows", hallucinated: true },
      { op: "appendRows", rows: [] },
      { op: "appendRows", rows: [["x".repeat(LIMITS.maxCell + 1)]] },
      {
        op: "updateRows",
        values: {},
        rule: { type: "group", op: "and", rules: [] },
      },
      { op: "eval", code: "process.exit()" },
    ])
      expect(assistantTableOpSchema.safeParse(op).success).toBe(false);
  });
  it("keeps the global clean schema permissive while making assistant legacy options strict", () => {
    expect(
      cleanOpSchema.safeParse({ op: "trim", hallucinated: true }).success,
    ).toBe(true);
    for (const option of assistantTableOpSchema.options) {
      expect(
        option.safeParse({ op: option.shape.op.value, hallucinated: true })
          .success,
      ).toBe(false);
    }
  });
  it("localizes schema messages and parameterized errors", () => {
    const invalid = assistantTableOpSchema.safeParse({ ...join, key: " " });
    expect(invalid.success).toBe(false);
    if (!invalid.success)
      expect(invalid.error.issues[0].message).toBe(
        "Имя столбца не может состоять только из пробелов",
      );
    const update = assistantTableOpSchema.safeParse({
      op: "updateRows",
      values: {},
      rule: { type: "group", op: "and", rules: [] },
    });
    expect(update.success).toBe(false);
    if (!update.success)
      expect(
        update.error.issues.some(
          (i) => i.message === "Укажите от 1 до 200 столбцов для обновления",
        ),
      ).toBe(true);
    expect(localizeError("Столбец не найден: price", "en")).toBe(
      "Column not found: price",
    );
    expect(
      localizeError("Нечисловое значение в столбце price, строка 12", "uk"),
    ).toBe("Нечислове значення у стовпці price, рядок 12");
  });
  it("uses descriptive report labels and warns about rounding only for means", () => {
    const s = sheet(["id", "price"], [["007", "1"]]);
    const reports = [
      run(s, { op: "appendRows", rows: [["008", "2"]] }).reports[0],
      run(s, {
        op: "updateRows",
        rule: { type: "group", op: "and", rules: [] },
        values: { price: "2" },
      }).reports[0],
      run(s, join, [sheet(["id", "price"], [["007", "3"]], "source")])
        .reports[0],
      run(s, {
        op: "aggregate",
        metrics: [{ name: "total", fn: "sum", column: "price" }],
      }).reports[0],
    ];
    expect(reports.map((r) => r.label)).toEqual([
      "Добавление строк",
      "Обновление строк по условию",
      "Подстановка значений по ключу",
      "Группировка и расчёт показателей",
    ]);
    expect(reports[3].warnings).toEqual([
      "Числовые результаты сохранены как текст для сохранения десятичной точности.",
    ]);
    const mean = run(s, {
      op: "aggregate",
      metrics: [{ name: "avg", fn: "mean", column: "price" }],
    }).reports[0];
    expect(mean.warnings).toEqual([
      "Средние значения округляются до 30 знаков после запятой.",
      ...reports[3].warnings,
    ]);
    for (const message of [...reports.map((r) => r.label), ...mean.warnings]) {
      const entry = ERROR_CATALOG.find(([ru]) => ru === message);
      expect(entry, message).toBeDefined();
      expect(localizeError(message, "uk")).toBe(entry![1]);
      expect(localizeError(message, "en")).toBe(entry![2]);
    }
  });
  it("appends exact-width rows with fresh row numbers and preserves native cells", () => {
    const s = { ...sheet(["id", "price"], [["007", "1"]]), rowNumbers: [9] };
    rememberCellValues(s, new Map([[9, ["007", 1]]]));
    const result = run(s, { op: "appendRows", rows: [["008", "2"]] });
    expect(result.sheet.rowNumbers).toEqual([9, 10]);
    expect(nativeRows(result.sheet)).toEqual([
      ["007", 1],
      ["008", "2"],
    ]);
    expect(result.reports[0].added).toBe(1);
    for (const row of [["x"], ["x", "y", "z"]])
      expect(() => run(s, { op: "appendRows", rows: [row] })).toThrow(
        /числом заголовков/,
      );
    expect(s.rows).toEqual([["007", "1"]]);
  });
  it("updates matching rows only, invalidates edited native types and resolves columns strictly", () => {
    const s = sheet(
      ["id", "price"],
      [
        ["007", "1"],
        ["7", "2"],
      ],
    );
    rememberCellValues(
      s,
      new Map([
        [2, ["007", 1]],
        [3, ["7", 2]],
      ]),
    );
    const op = {
      op: "updateRows",
      rule: { type: "cond", field: "id", op: "eq", value: "007" },
      values: { price: "1" },
    } as const;
    expect(nativeRows(run(s, op).sheet)).toEqual([
      ["007", "1"],
      ["7", 2],
    ]);
    const result = run(s, { ...op, values: { price: "3" } });
    expect(result.sheet.rows).toEqual([
      ["007", "3"],
      ["7", "2"],
    ]);
    expect(result.reports[0].changed).toBe(1);
    expect(() => run(s, { ...op, values: { Price: "3" } })).toThrow(
      /Столбец не найден/,
    );
    expect(() =>
      run(s, { ...op, rule: { ...op.rule, field: "missing" } }),
    ).toThrow();
    expect(nativeRows(s)[0][1]).toBe(1);
  });
  it("joins exact keys without dropping rows and carries source native values", () => {
    const s = sheet(
      ["id", "price"],
      [
        ["007", "old"],
        ["7", "keep"],
        ["007", "again"],
      ],
    );
    const source = sheet(["id", "price"], [["007", "0.1"]], "source");
    rememberCellValues(source, new Map([[2, ["007", 0.1]]]));
    const result = run(s, join, [source]);
    expect(result.sheet.rows).toEqual([
      ["007", "0.1"],
      ["7", "keep"],
      ["007", "0.1"],
    ]);
    expect(nativeRows(result.sheet)[0][1]).toBe(0.1);
    expect(
      run(s, { ...join, unmatched: "blank" }, [source]).sheet.rows[1][1],
    ).toBe("");
    expect(() => run(s, { ...join, unmatched: "fail" }, [source])).toThrow(
      /не найдено соответствие/,
    );
    expect(s.rows[0][1]).toBe("old");
    expect(
      run(sheet(["id"], [["007"], ["x"]]), join, [source]).sheet.rows,
    ).toEqual([
      ["007", "0.1"],
      ["x", ""],
    ]);
  });
  it("fails closed on duplicate source keys, missing columns and collisions", () => {
    const s = sheet(["id"], [["007"]]);
    const source = sheet(
      ["id", "price"],
      [
        ["007", "1"],
        ["007", "1"],
      ],
      "source",
    );
    expect(() => run(s, join, [source])).toThrow(
      /Ключ исходного листа повторяется/,
    );
    source.rows.pop();
    source.rowNumbers?.pop();
    expect(() => run(s, join)).toThrow(/Исходный лист/);
    expect(() => run(s, join, [source, source])).toThrow(/неоднозначно/);
    expect(() =>
      run(s, { ...join, columns: [{ from: "missing", to: "x" }] }, [source]),
    ).toThrow(/Столбец не найден/);
    expect(() =>
      run(s, { ...join, columns: [join.columns[0], join.columns[0]] }, [
        source,
      ]),
    ).toThrow(/Имена выходных столбцов повторяются/);
    expect(() =>
      run(s, { ...join, columns: [{ from: "price", to: "id" }] }, [source]),
    ).toThrow(/ключевой столбец/);
  });
  it("aggregates exact decimals, large integers, blank counts and stable groups", () => {
    const s = sheet(
      ["group", "v"],
      [
        ["a", "0.1"],
        ["a", "0.2"],
        ["a", ""],
        ["b", "9007199254740993.01"],
      ],
    );
    const result = run(s, {
      op: "aggregate",
      groupBy: ["group"],
      metrics: [
        { name: "rows", fn: "count" },
        { name: "filled", column: "v", fn: "count" },
        { name: "total", column: "v", fn: "sum" },
        { name: "average", column: "v", fn: "mean" },
        { name: "low", column: "v", fn: "min" },
        { name: "high", column: "v", fn: "max" },
      ],
    });
    expect(result.sheet.rows).toEqual([
      ["a", "3", "2", "0.3", "0.15", "0.1", "0.2"],
      [
        "b",
        "1",
        "1",
        "9007199254740993.01",
        "9007199254740993.01",
        "9007199254740993.01",
        "9007199254740993.01",
      ],
    ]);
    expect(nativeRows(result.sheet)[0][3]).toBe("0.3");
  });
  it("handles empty aggregate, rounding, invalid metrics and output collisions", () => {
    const metrics = [
      { name: "n", fn: "count" },
      { name: "s", column: "v", fn: "sum" },
      { name: "m", column: "v", fn: "mean" },
    ] as const;
    expect(
      run(sheet(["v"], []), { op: "aggregate", metrics: [...metrics] }).sheet
        .rows,
    ).toEqual([["0", "0", ""]]);
    expect(
      run(sheet(["v"], [["1"], ["0"], ["0"]]), {
        op: "aggregate",
        metrics: [metrics[2]],
      }).sheet.rows,
    ).toEqual([["0.333333333333333333333333333333"]]);
    expect(() =>
      run(sheet(["v"], [["oops"]]), { op: "aggregate", metrics: [metrics[1]] }),
    ).toThrow(/Нечисловое значение/);
    expect(() =>
      run(sheet(["v"], []), {
        op: "aggregate",
        metrics: [{ name: "x", fn: "sum" }],
      }),
    ).toThrow(/требуется столбец/);
    expect(() =>
      run(sheet(["v"], []), {
        op: "aggregate",
        groupBy: ["v"],
        metrics: [{ name: "v", fn: "count" }],
      }),
    ).toThrow(/Имена выходных столбцов повторяются/);
  });
  it("enforces output dimension limits before allocating lookup columns", () => {
    const s = sheet(
      Array.from({ length: LIMITS.maxColumns }, (_, i) =>
        i === 0 ? "id" : `c${i}`,
      ),
      [Array(LIMITS.maxColumns).fill("x")],
    );
    expect(() =>
      run(s, join, [sheet(["id", "price"], [["x", "1"]], "source")]),
    ).toThrow(/ограничения/);
  });
});
