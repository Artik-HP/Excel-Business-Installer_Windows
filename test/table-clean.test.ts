import { describe, it, expect } from "vitest";
import { applyClean, type Table } from "../src/core/table/clean";
import { cleanOpSchema, type CleanOpInput } from "../src/shared/clean";
import {
  gtinCheckDigit,
  gtinValid,
  runChecks,
} from "../src/core/table/validate";
import type { CheckSpec } from "../src/shared/clean";

const op = (o: CleanOpInput) => cleanOpSchema.parse(o);
const clean = (table: Table, ...ops: CleanOpInput[]) =>
  applyClean(table, ops.map(op));
const table = (
  headers: string[],
  rows: string[][],
  rowNumbers?: number[],
): Table => ({ headers, rows, rowNumbers });

describe("Text cleaning", () => {
  const t = table(
    ["SKU", "Название"],
    [
      ["  007 ", "  чай   ЗЕЛЁНЫЙ  «Lipton»  "],
      ["008", "кофе​ молотый"],
    ],
  );
  it("trims, collapses spaces and removes invisible characters without touching other data", () => {
    const r = clean(t, { op: "trim" });
    expect(r.table.rows).toEqual([
      ["007", "чай ЗЕЛЁНЫЙ «Lipton»"],
      ["008", "кофе молотый"],
    ]);
    expect(r.reports[0].changed).toBe(3);
    expect(r.reports[0].examples[0]).toMatchObject({
      row: 2,
      column: "SKU",
      before: "  007 ",
      after: "007",
    });
    expect(t.rows[0][0]).toBe("  007 "); // the input table is untouched
  });
  it.each([
    ["upper", "ЧАЙ ЗЕЛЁНЫЙ «LIPTON»"],
    ["lower", "чай зелёный «lipton»"],
    ["title", "Чай Зелёный «Lipton»"],
    ["sentence", "Чай зелёный «lipton»"],
  ] as const)("changes case: %s", (mode, expected) => {
    const r = clean(clean(t, { op: "trim" }).table, {
      op: "case",
      columns: ["Название"],
      mode,
    });
    expect(r.table.rows[0][1]).toBe(expected);
  });
  it("removes special characters in four ways", () => {
    const x = table(["A"], [["Чай №1 (50 шт.) *акция*!"]]);
    expect(clean(x, { op: "stripChars", keep: "alnum" }).table.rows[0][0]).toBe(
      "Чай 1 50 шт акция",
    );
    expect(
      clean(x, { op: "stripChars", keep: "letters" }).table.rows[0][0],
    ).toBe("Чай шт акция");
    expect(
      clean(x, { op: "stripChars", keep: "digits" }).table.rows[0][0],
    ).toBe("150");
    expect(
      clean(x, { op: "stripChars", keep: "custom", custom: "№()." }).table
        .rows[0][0],
    ).toBe("Чай №1 (50 шт.) акция");
    expect(
      clean(x, { op: "stripChars", keep: "alnum", replacement: "_" }).table
        .rows[0][0],
    ).toContain("_");
  });
  it("find and replace: plain (special chars literal), regex and case sensitivity", () => {
    const x = table(["A"], [["a.b (x) A.B"]]);
    expect(
      clean(x, { op: "replace", find: ".", replaceWith: "-" }).table.rows[0][0],
    ).toBe("a-b (x) A-B");
    expect(
      clean(x, { op: "replace", find: "(x)", replaceWith: "$&" }).table
        .rows[0][0],
    ).toBe("a.b $& A.B");
    expect(
      clean(x, {
        op: "replace",
        find: "a.b",
        replaceWith: "Z",
        matchCase: true,
      }).table.rows[0][0],
    ).toBe("Z (x) A.B");
    expect(
      clean(x, { op: "replace", find: "[.-]", replaceWith: "", regex: true })
        .table.rows[0][0],
    ).toBe("ab (x) AB");
    expect(() =>
      clean(x, { op: "replace", find: "(a+)+", replaceWith: "", regex: true }),
    ).toThrow("Шаг 1");
  });
});

describe("Structure cleaning keeps source row numbers", () => {
  const t = table(
    ["SKU", "Название", "Пусто"],
    [
      ["A", "Чай", ""],
      ["", "", ""],
      ["a ", "ЧАЙ", " "],
      ["B", "Кофе", ""],
      ["B", "Кофе", ""],
    ],
    [3, 4, 5, 6, 8],
  );
  it("removes empty rows and columns", () => {
    const rows = clean(t, { op: "removeEmptyRows" });
    expect(rows.table.rows).toHaveLength(4);
    expect(rows.table.rowNumbers).toEqual([3, 5, 6, 8]);
    expect(rows.reports[0].removed).toBe(1);
    const cols = clean(t, { op: "removeEmptyColumns" });
    expect(cols.table.headers).toEqual(["SKU", "Название"]);
    expect(cols.reports[0].removed).toBe(1);
    const unnamed = clean(table(["A", "Колонка 2", "Пусто"], [["1", "", ""]]), {
      op: "removeEmptyColumns",
      unnamedOnly: true,
    });
    expect(unnamed.table.headers).toEqual(["A", "Пусто"]);
  });
  it("removes duplicates (normalised, first or last wins) and explains each removal", () => {
    const first = clean(t, { op: "dedupe", columns: ["SKU", "Название"] });
    expect(first.table.rows.map((r) => r[0])).toEqual(["A", "", "B"]);
    expect(first.table.rowNumbers).toEqual([3, 4, 6]);
    expect(first.reports[0].removed).toBe(2);
    expect(first.reports[0].examples[0].before).toContain("дубликат строки 3");
    const last = clean(t, {
      op: "dedupe",
      columns: ["SKU", "Название"],
      keep: "last",
    });
    expect(last.table.rowNumbers).toEqual([4, 5, 8]);
    const strict = clean(t, {
      op: "dedupe",
      columns: ["SKU", "Название"],
      normalize: false,
    });
    expect(strict.table.rows).toHaveLength(4); // "A"/"a " differ without normalisation, B-B collapse
  });
  it("filters rows with a rule and reports why rows were dropped", () => {
    const r = clean(t, {
      op: "filter",
      rule: { type: "cond", field: "Название", op: "contains", value: "чай" },
    });
    expect(r.table.rowNumbers).toEqual([3, 5]);
    expect(r.reports[0].label).toContain("Оставить");
    expect(
      clean(t, {
        op: "filter",
        mode: "remove",
        rule: { type: "cond", field: "SKU", op: "empty" },
      }).table.rows,
    ).toHaveLength(4);
  });
  it("renames, moves and deletes columns with safety checks", () => {
    expect(
      clean(t, { op: "renameColumn", from: "Пусто", to: "Заметка" }).table
        .headers,
    ).toEqual(["SKU", "Название", "Заметка"]);
    expect(() =>
      clean(t, { op: "renameColumn", from: "Пусто", to: "SKU" }),
    ).toThrow("уже существует");
    const moved = clean(t, { op: "moveColumn", column: "Название", to: 0 });
    expect(moved.table.headers).toEqual(["Название", "SKU", "Пусто"]);
    expect(moved.table.rows[0]).toEqual(["Чай", "A", ""]);
    expect(
      clean(t, { op: "deleteColumns", columns: ["Пусто"] }).table.headers,
    ).toEqual(["SKU", "Название"]);
    expect(() => clean(t, { op: "deleteColumns", columns: ["Нет"] })).toThrow(
      "Нет столбца",
    );
  });
});

describe("Type conversion", () => {
  it("converts localised money text to plain numbers and reports unparseable values", () => {
    const x = table(
      ["Цена"],
      [["1 234,50 ₴"], ["12.5 грн"], ["(15)"], ["abc"], [""], ["1,2,3"]],
      [2, 3, 4, 5, 6, 7],
    );
    const r = clean(x, { op: "toNumber", columns: ["Цена"], decimals: 2 });
    expect(r.table.rows.map((row) => row[0])).toEqual([
      "1234.50",
      "12.50",
      "-15.00",
      "abc",
      "",
      "1,2,3",
    ]);
    expect(r.reports[0].errors).toBe(2);
    const blank = clean(x, {
      op: "toNumber",
      columns: ["Цена"],
      onError: "blank",
    });
    expect(blank.table.rows.map((row) => row[0])).toEqual([
      "1234.5",
      "12.5",
      "-15",
      "",
      "",
      "",
    ]);
  });
  it("converts dates to a target format and understands Excel serial numbers when asked", () => {
    const x = table(
      ["Дата"],
      [["14.10.2026"], ["2026-01-05"], ["31.02.2026"], ["46000"], ["7"]],
    );
    const r = clean(x, {
      op: "toDate",
      columns: ["Дата"],
      format: "DD.MM.YYYY",
      excelSerial: true,
    });
    expect(r.table.rows.map((row) => row[0])).toEqual([
      "14.10.2026",
      "05.01.2026",
      "31.02.2026",
      "09.12.2025",
      "7",
    ]);
    expect(r.reports[0].errors).toBe(2);
  });
  it("restores text identifiers: trailing .0, exponent notation, leading zeros", () => {
    const x = table(
      ["Код", "Штрихкод"],
      [
        ["123.0", "4.60000000001E+12"],
        ["abc", "4600000000012"],
      ],
    );
    const text = clean(x, { op: "toText" });
    expect(text.table.rows[0]).toEqual(["123", "4600000000010"]);
    expect(text.reports[0].warnings.join(" ")).toContain("15 значащих");
    expect(text.table.rows[1]).toEqual(["abc", "4600000000012"]);
    const pad = clean(table(["SKU"], [["7"], ["007"], [""], ["12345"]]), {
      op: "padLeft",
      columns: ["SKU"],
      width: 4,
    });
    expect(pad.table.rows.map((r) => r[0])).toEqual([
      "0007",
      "0007",
      "",
      "12345",
    ]);
  });
});

describe("Split, merge and computed columns", () => {
  it("splits by delimiter (extra parts stay in the last column), regex and fixed width", () => {
    const x = table(["Товар"], [["Чай; Lipton; 25; шт"], ["Кофе"]]);
    const r = clean(x, {
      op: "split",
      column: "Товар",
      mode: "delimiter",
      delimiter: ";",
      names: ["Вид", "Бренд", "Прочее"],
    });
    expect(r.table.headers).toEqual(["Вид", "Бренд", "Прочее"]);
    expect(r.table.rows).toEqual([
      ["Чай", "Lipton", "25; шт"],
      ["Кофе", "", ""],
    ]);
    const keep = clean(x, {
      op: "split",
      column: "Товар",
      mode: "delimiter",
      delimiter: ";",
      names: ["Вид"],
      keepOriginal: true,
    });
    expect(keep.table.headers).toEqual(["Товар", "Вид"]);
    const re = clean(table(["Название"], [["Молоко 0,5л 2.5%"], ["Хлеб"]]), {
      op: "split",
      column: "Название",
      mode: "regex",
      pattern: "^(\\S+)\\s+(\\d+[,.]?\\d*)\\s*л",
      names: ["Продукт", "Объём"],
    });
    expect(re.table.rows).toEqual([
      ["Молоко", "0,5"],
      ["", ""],
    ]);
    const fw = clean(table(["Код"], [["AB1234XY"]]), {
      op: "split",
      column: "Код",
      mode: "width",
      widths: [2, 4],
      names: ["Префикс", "Номер"],
    });
    expect(fw.table.rows).toEqual([["AB", "1234"]]);
    expect(() =>
      clean(x, {
        op: "split",
        column: "Товар",
        mode: "delimiter",
        names: ["a"],
      }),
    ).toThrow("разделитель");
  });
  it("merges columns at the position of the first one, skipping empty parts", () => {
    const x = table(
      ["Имя", "Отчество", "Фамилия", "Прочее"],
      [["Иван", "", "Петров", "x"]],
    );
    const r = clean(x, {
      op: "merge",
      columns: ["Фамилия", "Имя", "Отчество"],
      separator: " ",
      name: "ФИО",
    });
    expect(r.table.headers).toEqual(["ФИО", "Прочее"]);
    // порядок объединения задаёт пользователь: Фамилия, Имя, Отчество
    expect(r.table.rows[0]).toEqual(["Петров Иван", "x"]);
    const keep = clean(x, {
      op: "merge",
      columns: ["Имя", "Фамилия"],
      separator: "-",
      name: "Имя",
      keepOriginal: true,
    });
    expect(keep.table.headers[0]).toBe("Имя (2)"); // unique name
  });
  it("computes columns with exact money arithmetic and counts row errors", () => {
    const x = table(
      ["Закупка", "Кол-во"],
      [
        ["99,99", "3"],
        ["abc", "1"],
        ["10", ""],
      ],
      [2, 3, 4],
    );
    const r = clean(x, {
      op: "compute",
      name: "Сумма",
      expression: "ROUND([Закупка] * [Кол-во] * 1.15, 2)",
    });
    expect(r.table.headers).toEqual(["Закупка", "Кол-во", "Сумма"]);
    expect(r.table.rows.map((row) => row[2])).toEqual(["344.97", "", ""]);
    expect(r.reports[0].errors).toBe(2);
    expect(() =>
      clean(x, {
        op: "compute",
        name: "Сумма",
        expression: "[Закупка] * 2",
        onError: "fail",
      }),
    ).toThrow("Строка 3");
    expect(() =>
      clean(r.table, { op: "compute", name: "Сумма", expression: "1" }),
    ).toThrow("уже существует");
    expect(
      clean(r.table, {
        op: "compute",
        name: "Сумма",
        expression: "1",
        replace: true,
      }).table.rows[0][2],
    ).toBe("1");
    expect(() =>
      clean(x, { op: "compute", name: "X", expression: "[Нет]" }),
    ).toThrow("Нет столбца");
  });
});

describe("Filling gaps and sorting", () => {
  const x = table(
    ["Группа", "Цена"],
    [
      ["A", "10"],
      ["", "20"],
      ["B", ""],
      ["", "40"],
      ["", ""],
    ],
    [2, 3, 4, 5, 6],
  );
  it("fills with a constant, down, mean, median and the most frequent value", () => {
    expect(
      clean(x, {
        op: "fill",
        columns: ["Группа"],
        mode: "down",
      }).table.rows.map((r) => r[0]),
    ).toEqual(["A", "A", "B", "B", "B"]);
    expect(
      clean(x, { op: "fill", columns: ["Группа"], mode: "value", value: "—" })
        .table.rows[1][0],
    ).toBe("—");
    expect(
      clean(x, { op: "fill", columns: ["Цена"], mode: "mean" }).table.rows.map(
        (r) => r[1],
      ),
    ).toEqual(["10", "20", "23.333333", "40", "23.333333"]);
    expect(
      clean(x, { op: "fill", columns: ["Цена"], mode: "median" }).table
        .rows[2][1],
    ).toBe("20");
    expect(
      clean(x, { op: "fill", columns: ["Группа"], mode: "mode" }).table
        .rows[1][0],
    ).toBe("A");
    expect(
      clean(table(["a"], [["x"]]), { op: "fill", columns: ["a"], mode: "mean" })
        .reports[0].warnings[0],
    ).toContain("нет чисел");
  });
  it("sorts numbers numerically, dates by calendar, text naturally; blanks last; stable", () => {
    const n = table(
      ["N"],
      [["10"], ["9"], [""], ["100"], ["9"]],
      [2, 3, 4, 5, 6],
    );
    const asc = clean(n, { op: "sort", column: "N" });
    expect(asc.table.rows.map((r) => r[0])).toEqual([
      "9",
      "9",
      "10",
      "100",
      "",
    ]);
    expect(asc.table.rowNumbers).toEqual([3, 6, 2, 5, 4]);
    expect(
      clean(n, { op: "sort", column: "N", direction: "desc" }).table.rows.map(
        (r) => r[0],
      ),
    ).toEqual(["100", "10", "9", "9", ""]);
    const d = table(["D"], [["14.10.2026"], ["01.02.2025"], ["2026-01-01"]]);
    expect(
      clean(d, { op: "sort", column: "D" }).table.rows.map((r) => r[0]),
    ).toEqual(["01.02.2025", "2026-01-01", "14.10.2026"]);
    const s = table(["T"], [["Товар 10"], ["товар 2"], ["Яблоко"], ["Арбуз"]]);
    expect(
      clean(s, { op: "sort", column: "T" }).table.rows.map((r) => r[0]),
    ).toEqual(["Арбуз", "товар 2", "Товар 10", "Яблоко"]);
  });
});

describe("Operation schema and error context", () => {
  it("validates operations and names the failing step", () => {
    expect(() => cleanOpSchema.parse({ op: "case", mode: "bogus" })).toThrow();
    expect(() =>
      cleanOpSchema.parse({ op: "padLeft", columns: ["A"], width: 0 }),
    ).toThrow();
    expect(() =>
      clean(
        table(["A"], [["x"]]),
        { op: "trim" },
        { op: "deleteColumns", columns: ["Нет"] },
      ),
    ).toThrow("Шаг 2");
  });
  it("chains several operations and leaves the original rows untouched", () => {
    const x = table(
      ["SKU", "Цена"],
      [
        [" 7 ", "1 000,50"],
        [" 7 ", "1 000,50"],
      ],
    );
    const r = clean(
      x,
      { op: "trim" },
      { op: "dedupe" },
      { op: "toNumber", columns: ["Цена"] },
      { op: "padLeft", columns: ["SKU"], width: 3 },
    );
    expect(r.table.rows).toEqual([["007", "1000.5"]]);
    expect(r.reports.map((rep) => rep.op)).toEqual([
      "trim",
      "dedupe",
      "toNumber",
      "padLeft",
    ]);
    expect(x.rows[0][0]).toBe(" 7 ");
  });
});

describe("Data checks", () => {
  it("computes GTIN check digits", () => {
    expect(gtinCheckDigit("400638133393")).toBe(1);
    expect(gtinValid("4006381333931")).toBe(true); // EAN-13
    expect(gtinValid("96385074")).toBe(true); // EAN-8
    expect(gtinValid("036000291452")).toBe(true); // UPC-A
    expect(gtinValid("4006381333932")).toBe(false);
    expect(gtinValid("12345")).toBe(false);
    expect(gtinValid("4006381333A31")).toBe(false);
  });
  const run = (t: Table, ...checks: CheckSpec[]) => runChecks(t, checks);
  it("finds duplicates with the original row numbers, and missing required values", () => {
    const t = table(
      ["SKU", "Название"],
      [
        ["A", "x"],
        ["a ", "y"],
        ["B", ""],
        ["", ""],
      ],
      [2, 3, 5, 6],
    );
    const [dup, req] = run(
      t,
      { check: "unique", columns: ["SKU"] },
      { check: "required", columns: ["Название"] },
    );
    expect(dup.issues).toEqual([
      expect.objectContaining({
        row: 3,
        code: "duplicate",
        message: "Повторяет строку 2",
      }),
    ]);
    expect(req.total).toBe(2);
    expect(req.issues.map((i) => i.row)).toEqual([5, 6]);
  });
  it("validates barcodes: checksum, length, letters, lost zero, exponent notation, spaces", () => {
    const t = table(
      ["Штрихкод"],
      [
        ["4006381333931"],
        ["4006381333932"],
        ["012345678905"],
        ["4O06381333931"],
        ["4.00638133393E+12"],
        [" 4006381333931"],
        ["0036000291452"],
        ["36000291452"],
        [""],
      ],
    );
    const [r] = run(t, {
      check: "identifier",
      column: "Штрихкод",
      kind: "ean13",
    });
    const byRow = Object.fromEntries(r.issues.map((i) => [i.row, i.code]));
    expect(byRow).toEqual({
      3: "bad_checksum",
      4: "lost_zero", // 12 digits: with a leading zero this is a valid EAN-13
      5: "non_digit",
      6: "scientific",
      7: "spaces",
      9: "bad_length", // 11 digits
    });
    expect(r.title).toContain("EAN-13");
    expect(
      run(t, { check: "identifier", column: "Штрихкод", kind: "barcode" })[0]
        .total,
    ).toBeGreaterThan(0);
  });
  it("validates articles: spaces, bad characters, lost leading zeros", () => {
    const t = table(
      ["Артикул"],
      [
        ["000123"],
        ["000124"],
        ["000125"],
        ["126"],
        ["AB-12/3"],
        [" X1"],
        ["bad|char"],
        ["a".repeat(70)],
      ],
    );
    const [r] = run(t, { check: "identifier", column: "Артикул", kind: "sku" });
    const codes = r.issues.map((i) => i.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        "lost_zero",
        "spaces",
        "bad_chars",
        "bad_length",
      ]),
    );
    expect(r.issues.find((i) => i.code === "lost_zero")!.value).toBe("126");
    expect(r.issues.some((i) => i.value === "AB-12/3")).toBe(false);
  });
  it("finds anomalies: outliers, negatives, stragglers, odd dates, case variants, stray spaces", () => {
    const prices = [
      "10",
      "12",
      "11",
      "10,5",
      "13",
      "12",
      "11",
      "9",
      "10",
      "100000",
      "-5",
      "abc",
    ];
    const t = table(
      ["Цена", "Бренд", "Дата"],
      prices.map((p, i) => [
        p,
        [
          "Lipton",
          "LIPTON",
          "Lipton ",
          "Tess",
          "Tess",
          "Tess",
          "Tess",
          "Tess",
          "Tess",
          "Tess",
          "Tess",
          "Tess",
        ][i],
        i === 3 ? "01.01.1850" : i === 5 ? "x" : "14.10.2026",
      ]),
    );
    const [r] = run(t, { check: "anomalies" });
    const codes = new Set(r.issues.map((i) => i.code));
    for (const code of [
      "outlier",
      "negative",
      "not_number",
      "date_range",
      "not_date",
      "case_variant",
      "spaces",
    ])
      expect(codes, code).toContain(code);
    expect(r.issues.find((i) => i.code === "outlier")!.value).toBe("100000");
  });
  it("reports unknown columns and caps the issue list", () => {
    const t = table(
      ["A"],
      Array.from({ length: 500 }, () => [""]),
    );
    const [r] = run(t, { check: "required", columns: ["A"] });
    expect(r.total).toBe(500);
    expect(r.issues).toHaveLength(200);
    expect(() => run(t, { check: "unique", columns: ["Нет"] })).toThrow(
      "Нет столбца",
    );
  });
});
