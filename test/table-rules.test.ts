import { describe, it, expect } from "vitest";
import {
  compileRule,
  countRuleNodes,
  describeRule,
  ruleSchema,
  type RuleNode,
} from "../src/core/table/rules";
import {
  fold,
  jaroWinkler,
  levenshtein,
  nameKey,
  normalizeBarcode,
  normalizeKey,
  tokenSimilarity,
} from "../src/core/table/similarity";

const headers = [
  "Артикул",
  "Название",
  "Цена",
  "Остаток",
  "Минимум",
  "Дата",
  "Штрихкод",
];
const rows = [
  ["A-1", "Чай чёрный", "10,50", "3", "5", "14.10.2026", "4820000000011"],
  ["A-2", "Чай зелёный", "20", "50", "5", "01.01.2026", "4820000000028"],
  ["B-1", "Кофе молотый", "300", "0", "2", "2025-12-31", ""],
  ["B-2", "Сок яблочный", "", "7", "7", "не дата", "4820000000035"],
];
const run = (rule: RuleNode, options = {}) => {
  const test = compileRule(rule, headers, options);
  return rows.filter(test).map((r) => r[0]);
};
const cond = (
  field: string,
  op: string,
  extra: Record<string, unknown> = {},
): RuleNode => ({ type: "cond", field, op, ...extra }) as RuleNode;

describe("Rule conditions", () => {
  it("compares numbers exactly with localised decimals", () => {
    expect(run(cond("Цена", "eq", { value: "10.5" }))).toEqual(["A-1"]);
    expect(run(cond("Цена", "gt", { value: "15" }))).toEqual(["A-2", "B-1"]);
    expect(run(cond("Цена", "lte", { value: "10,50" }))).toEqual(["A-1"]);
    expect(run(cond("Остаток", "lt", { value: "5" }))).toEqual(["A-1", "B-1"]);
  });
  it("compares a column with another column (stock below minimum)", () => {
    expect(run(cond("Остаток", "lt", { valueField: "Минимум" }))).toEqual([
      "A-1",
      "B-1",
    ]);
    expect(run(cond("Остаток", "lte", { valueField: "Минимум" }))).toEqual([
      "A-1",
      "B-1",
      "B-2",
    ]);
  });
  it("does not match ordering conditions when a value is not a number/date", () => {
    // B-2 has an empty price: it must not count as 'price < 100'
    expect(run(cond("Цена", "lt", { value: "100" }))).toEqual(["A-1", "A-2"]);
    expect(run(cond("Дата", "gt", { value: "01.01.2026" }))).toEqual(["A-1"]);
  });
  it("supports between, empty/notEmpty and list membership", () => {
    expect(run(cond("Цена", "between", { value: "10", value2: "50" }))).toEqual(
      ["A-1", "A-2"],
    );
    expect(run(cond("Цена", "empty"))).toEqual(["B-2"]);
    expect(run(cond("Штрихкод", "notEmpty"))).toEqual(["A-1", "A-2", "B-2"]);
    expect(run(cond("Артикул", "in", { value: "A-1|B-2" }))).toEqual([
      "A-1",
      "B-2",
    ]);
    expect(run(cond("Артикул", "in", { value: "b-1; a-2" }))).toEqual([
      "A-2",
      "B-1",
    ]);
  });
  it("matches text: contains any of several words, prefix/suffix, case rules, ё=е", () => {
    expect(
      run(cond("Название", "contains", { value: "зеленый|кофе" })),
    ).toEqual(["A-2", "B-1"]);
    expect(run(cond("Название", "notContains", { value: "чай|сок" }))).toEqual([
      "B-1",
    ]);
    expect(run(cond("Название", "startsWith", { value: "чай" }))).toEqual([
      "A-1",
      "A-2",
    ]);
    expect(run(cond("Название", "endsWith", { value: "ый" }))).toEqual(
      ["A-1", "A-2", "B-1", "B-2"].filter((a) => a !== "B-2" || true),
    );
    expect(
      run(cond("Название", "contains", { value: "ЧАЙ", matchCase: true })),
    ).toEqual([]);
    expect(
      run(cond("Название", "contains", { value: "Чай", matchCase: true })),
    ).toEqual(["A-1", "A-2"]);
  });
  it("supports regular expressions (safely)", () => {
    expect(run(cond("Артикул", "regex", { value: "^A-\\d$" }))).toEqual([
      "A-1",
      "A-2",
    ]);
    expect(() => run(cond("Артикул", "regex", { value: "(a+)+$" }))).toThrow(
      "вложенные повторения",
    );
  });
  it("filters by date period in any supported date notation", () => {
    expect(
      run(
        cond("Дата", "dateBetween", {
          value: "2026-01-01",
          value2: "31.12.2026",
        }),
      ),
    ).toEqual(["A-1", "A-2"]);
    expect(run(cond("Дата", "dateBefore", { value: "2026-01-01" }))).toEqual([
      "A-2",
      "B-1",
    ]);
    expect(run(cond("Дата", "dateAfter", { value: "01.06.2026" }))).toEqual([
      "A-1",
    ]);
    expect(() =>
      run(cond("Дата", "dateAfter", { value: "31.02.2026" })),
    ).toThrow("Некорректная дата");
  });
  it("per-condition NOT inverts a condition", () => {
    expect(
      run(cond("Название", "contains", { value: "чай", not: true })),
    ).toEqual(["B-1", "B-2"]);
  });
});

describe("Groups, nesting and NOT", () => {
  const cheapTea: RuleNode = {
    type: "group",
    op: "and",
    rules: [
      cond("Название", "contains", { value: "чай" }),
      cond("Цена", "lt", { value: "15" }),
    ],
  };
  it("AND / OR / NOT combine conditions", () => {
    expect(run(cheapTea)).toEqual(["A-1"]);
    expect(
      run({
        type: "group",
        op: "or",
        rules: [cheapTea, cond("Остаток", "eq", { value: "0" })],
      }),
    ).toEqual(["A-1", "B-1"]);
    expect(
      run({ type: "group", op: "and", not: true, rules: [cheapTea] }),
    ).toEqual(["A-2", "B-1", "B-2"]);
  });
  it("supports nested groups: (A or B) and not (C and D)", () => {
    const rule: RuleNode = {
      type: "group",
      op: "and",
      rules: [
        {
          type: "group",
          op: "or",
          rules: [
            cond("Артикул", "startsWith", { value: "A" }),
            cond("Остаток", "gt", { value: "5" }),
          ],
        },
        {
          type: "group",
          op: "and",
          not: true,
          rules: [
            cond("Цена", "gt", { value: "15" }),
            cond("Остаток", "gt", { value: "10" }),
          ],
        },
      ],
    };
    expect(run(rule)).toEqual(["A-1", "B-2"]);
  });
  it("an empty group matches everything", () => {
    expect(run({ type: "group", op: "and", rules: [] })).toHaveLength(4);
  });
  it("describes rules in words for the log", () => {
    expect(describeRule(cheapTea)).toBe(
      "([Название] содержит «чай» И [Цена] < «15»)",
    );
    expect(
      describeRule({
        type: "group",
        op: "or",
        not: true,
        rules: [cond("Цена", "empty")],
      }),
    ).toBe("НЕ ([Цена] пусто)");
  });
});

describe("Second table (supplier price list vs. store catalogue)", () => {
  const other = {
    headers: ["Код", "Закупка", "Штрих"],
    rows: [
      ["a1", "10.5", "4820000000011"],
      ["A2", "25", "4820000000028"],
      ["Z9", "1", ""],
    ],
  };
  const options = { others: { supplier: other } };
  it("finds rows present / missing in the other table by normalised article", () => {
    expect(
      run(
        cond("Артикул", "inOther", { other: "supplier", otherField: "Код" }),
        options,
      ),
    ).toEqual(["A-1", "A-2"]);
    const normalized = compileRule(
      cond("Артикул", "notInOther", { other: "supplier", otherField: "Код" }),
      headers,
      {
        others: {
          supplier: { headers: ["Код"], rows: [["a-1"], ["A 2"], ["Z9"]] },
        },
      },
    );
    expect(rows.filter(normalized).map((r) => r[0])).toEqual(["B-1", "B-2"]);
  });
  it("matches barcodes and treats empty keys as not found", () => {
    expect(
      run(
        cond("Штрихкод", "inOther", { other: "supplier", otherField: "Штрих" }),
        options,
      ),
    ).toEqual(["A-1", "A-2"]);
    expect(
      run(
        cond("Штрихкод", "notInOther", {
          other: "supplier",
          otherField: "Штрих",
        }),
        options,
      ),
    ).toEqual(["B-1", "B-2"]);
  });
  it("detects changed prices only for rows that have a counterpart", () => {
    const sup = {
      headers: ["Артикул", "Закупка"],
      rows: [
        ["A-1", "10,50"],
        ["A-2", "22"],
        ["B-1", "300"],
      ],
    };
    const rule = cond("Цена", "changed", {
      other: "s",
      otherField: "Закупка",
      keyField: "Артикул",
      otherKey: "Артикул",
    });
    expect(run(rule, { others: { s: sup } })).toEqual(["A-2"]); // A-1 same number in other notation, B-2 has no pair
  });
  it("explains configuration mistakes before running", () => {
    expect(() =>
      run(
        cond("Артикул", "inOther", { other: "nope", otherField: "Код" }),
        options,
      ),
    ).toThrow("вторая таблица");
    expect(() =>
      run(
        cond("Артикул", "inOther", { other: "supplier", otherField: "Нет" }),
        options,
      ),
    ).toThrow("нет столбца");
    expect(() => run(cond("Нет", "eq", { value: "1" }))).toThrow(
      "Нет столбца «Нет»",
    );
    expect(() => run(cond("Цена", "eq"))).toThrow("не задано значение");
    expect(() => run(cond("Цена", "between", { value: "1" }))).toThrow(
      "два значения",
    );
    expect(() => run(cond("Название", "contains"))).toThrow("не заданы слова");
  });
});

describe("Rule schema limits", () => {
  it("validates shape and bounds nesting depth", () => {
    expect(
      ruleSchema.safeParse(cond("Цена", "gt", { value: "1" })).success,
    ).toBe(true);
    expect(
      ruleSchema.safeParse({ type: "cond", field: "x", op: "bogus" }).success,
    ).toBe(false);
    let deep: RuleNode = cond("Цена", "empty");
    for (let i = 0; i < 8; i++)
      deep = { type: "group", op: "and", rules: [deep] };
    expect(() => countRuleNodes(deep)).toThrow("глубоко");
  });
});

describe("Similarity helpers", () => {
  it("normalises text, keys and barcodes", () => {
    expect(fold("  ЧАЙ   «Зелёный» ")).toBe("чай «зеленый»");
    expect(normalizeKey("A-1 / 02")).toBe("a102");
    expect(normalizeKey("007")).toBe("007"); // leading zeros are significant
    expect(normalizeBarcode("0 4600-0000 00012")).toBe("04600000000012");
    expect(normalizeBarcode("4820000000011")).toBe("04820000000011");
    expect(normalizeBarcode("12AB")).toBeNull();
    expect(normalizeBarcode("012345678905")).toBe(
      normalizeBarcode("0012345678905"),
    );
  });
  it("parses names into words, units and numbers", () => {
    const a = nameKey("Молоко «Простоквашино» 2,5% 0,5л");
    expect(a.tokens).toEqual(["молоко", "простоквашино"]);
    expect(a.quantities).toEqual(["0.5л"]);
    expect(a.numbers).toEqual(["2.5"]);
    expect(nameKey("Вода 500 мл").quantities).toEqual(["0.5л"]);
    expect(nameKey("Сахар 1кг").quantities).toEqual(["1кг"]);
    expect(nameKey("Сахар 1000г").quantities).toEqual(["1кг"]);
    expect(nameKey("Чай для чайника 25 шт").tokens).toEqual(["чай", "чайника"]);
  });
  it("measures similarity", () => {
    expect(levenshtein("kitten", "sitting")).toBe(3);
    expect(jaroWinkler("martha", "marhta")).toBeGreaterThan(0.96);
    expect(jaroWinkler("abc", "xyz")).toBe(0);
    expect(tokenSimilarity(["чай", "зеленый"], ["зеленый", "чай"])).toBe(1);
    expect(
      tokenSimilarity(["чай", "зеленый"], ["чай", "зелёныи"]),
    ).toBeGreaterThan(0.9);
    expect(tokenSimilarity(["чай"], ["кофе"])).toBe(0);
  });
});

describe("Regex conditions look at the whole cell (pass 2, 19.10.2026)", () => {
  // Раньше значение обрезалось до 2 000 символов: совпадение дальше не находилось, и условие «НЕ совпадает» молча
  // включало строки, которые на самом деле совпадают (ячейка вмещает до 10 000 символов).
  const longName = (tail: string) => "слово ".repeat(500) + tail; // 3 000 символов до хвоста
  const data = [
    ["L-1", longName("гарантия 3 года")],
    ["L-2", longName("без гарантии")],
    ["L-3", "короткое название"],
    ["L-4", "гарантия в начале " + "слово ".repeat(500)],
  ];
  const names = ["Артикул", "Название"];
  const pick = (rule: RuleNode) => data.filter(compileRule(rule, names)).map((r) => r[0]);
  const regex = (value: string, extra: Record<string, unknown> = {}) =>
    ({ type: "cond", field: "Название", op: "regex", value, ...extra }) as RuleNode;
  it("finds a match located after the first 2000 characters", () => {
    expect(pick(regex("гарантия 3"))).toEqual(["L-1"]);
    expect(pick(regex("гарантия"))).toEqual(["L-1", "L-4"]); // «гарантии» в L-2 — другая форма слова
    expect(pick(regex("гарантии$"))).toEqual(["L-2"]);
  });
  it("NOT does not include rows whose long text really matches", () => {
    expect(pick({ type: "group", op: "and", rules: [regex("гарантия 3", { not: true })] } as RuleNode)).toEqual(["L-2", "L-3", "L-4"]);
    expect(pick(regex("гарантия 3", { not: true }))).toEqual(["L-2", "L-3", "L-4"]);
  });
});
