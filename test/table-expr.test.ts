import { describe, it, expect } from "vitest";
import { Decimal } from "../src/core/table/decimal";
import {
  parseDate,
  isRealDate,
  toIso,
  formatDate,
  dayNumber,
  fromDayNumber,
} from "../src/core/table/dates";
import {
  compileSafeRegex,
  hasNestedQuantifier,
  safeTest,
} from "../src/core/table/safe-regex";
import { compile, ExprError, functionNames } from "../src/core/table/expr";

const D = (s: string) => Decimal.parse(s)!;

describe("Exact decimal arithmetic", () => {
  it("never accumulates floating point errors", () => {
    expect(D("0.1").add(D("0.2")).toString()).toBe("0.3");
    expect(D("1.1").mul(D("1.1")).toString()).toBe("1.21");
    expect(D("99.99").mul(D("1.15")).toString()).toBe("114.9885");
    expect(D("99.99").mul(D("1.15")).round(2).toString()).toBe("114.99");
    expect(D("10").sub(D("0.01")).toString()).toBe("9.99");
  });
  it.each([
    ["1 234,56", "1234.56"],
    ["1.234,56", "1234.56"],
    ["1,234.56", "1234.56"],
    ["1,234,567", "1234567"],
    ["12,5", "12.5"],
    ["12.5", "12.5"],
    ["-7", "-7"],
    ["+3,50", "3.5"],
    ["0,001", "0.001"],
    [" 5 ", "5"],
    [".5", "0.5"],
  ])("parses %j as %s", (input, expected) =>
    expect(D(input).toString()).toBe(expected),
  );
  it.each([
    "abc",
    "",
    "1,2,3",
    "1.234.56",
    "12-3",
    "1e5",
    "--1",
    "1,23,456",
    "1 2 3a",
  ])("refuses ambiguous or invalid %j instead of guessing", (input) =>
    expect(Decimal.parse(input)).toBeNull(),
  );
  it("rounds half away from zero like Excel and supports negative places", () => {
    expect(D("2.5").round(0).toString()).toBe("3");
    expect(D("-2.5").round(0).toString()).toBe("-3");
    expect(D("1.005").round(2).toString()).toBe("1.01"); // float gives 1.00
    expect(D("1234").round(-2).toString()).toBe("1200");
    expect(D("1250").round(-2).toString()).toBe("1300");
    expect(D("12.345").toFixed(2)).toBe("12.35");
    expect(D("7").toFixed(2)).toBe("7.00");
  });
  it("divides with a controlled precision and rejects division by zero", () => {
    expect(D("10").div(D("3"), 4)!.toString()).toBe("3.3333");
    expect(D("-10").div(D("4"), 2)!.toString()).toBe("-2.5");
    expect(D("1").div(D("0"))).toBeNull();
    expect(D("7").mod(D("3"))!.toString()).toBe("1");
    expect(D("-7").mod(D("3"))!.toString()).toBe("-1");
  });
  it("floorMod gives the remainder with the sign of the divisor, like Excel and Google Sheets", () => {
    const cases: [string, string, string][] = [
      ["10", "3", "1"],
      ["-7", "3", "2"],
      ["7", "-3", "-2"],
      ["-7", "-3", "-1"],
      ["-7.5", "2", "0.5"],
      ["7.5", "-2", "-0.5"],
      ["6", "3", "0"],
      ["-6", "3", "0"],
      ["0", "5", "0"],
    ];
    for (const [a, b, expected] of cases)
      expect(D(a).floorMod(D(b))!.toString()).toBe(expected);
    expect(D("5").floorMod(D("0"))).toBeNull();
  });
  it("floor/ceil/pow/compare behave", () => {
    expect(D("-1.5").floor().toString()).toBe("-2");
    expect(D("-1.5").ceil().toString()).toBe("-1");
    expect(D("1.5").floor().toString()).toBe("1");
    expect(D("2").pow(10)!.toString()).toBe("1024");
    expect(D("2").pow(-2)!.toString()).toBe("0.25");
    expect(D("1.10").cmp(D("1.1"))).toBe(0);
    expect(D("2").cmp(D("10"))).toBe(-1);
  });
});

describe("Dates", () => {
  it.each([
    ["2026-10-14", "2026-10-14"],
    ["14.10.2026", "2026-10-14"],
    ["14/10/2026", "2026-10-14"],
    ["14-10-2026", "2026-10-14"],
    ["1.2.2026", "2026-02-01"],
    ["14.10.26", "2026-10-14"],
    ["14.10.99", "1999-10-14"],
    ["2026-10-14T08:30:00Z", "2026-10-14"],
    ["14.10.2026 18:05", "2026-10-14"],
  ])("parses %s", (input, iso) => expect(toIso(parseDate(input)!)).toBe(iso));
  it("validates the calendar strictly (no rollover to the next month)", () => {
    for (const bad of [
      "31.02.2026",
      "2026-02-30",
      "00.01.2026",
      "13/13/2026",
      "29.02.2025",
      "2026-10-14T25:00:00",
    ])
      expect(parseDate(bad), bad).toBeNull();
    expect(isRealDate(2028, 2, 29)).toBe(true);
    expect(isRealDate(2100, 2, 29)).toBe(false);
  });
  it("does not guess US order and keeps time when present", () => {
    expect(toIso(parseDate("03/04/2026")!)).toBe("2026-04-03");
    expect(toIso(parseDate("14.10.2026 18:05:09")!, true)).toBe(
      "2026-10-14T18:05:09",
    );
  });
  it("formats and does arithmetic on day numbers", () => {
    const d = parseDate("05.01.2026")!;
    expect(formatDate(d, "DD.MM.YYYY")).toBe("05.01.2026");
    expect(formatDate(d, "YYYY-MM-DD")).toBe("2026-01-05");
    expect(formatDate(d, "ДД/ММ/ГГ")).toBe("05/01/26");
    expect(toIso(fromDayNumber(dayNumber(d) + 30))).toBe("2026-02-04");
    expect(
      dayNumber(parseDate("01.03.2026")!) - dayNumber(parseDate("01.02.2026")!),
    ).toBe(28);
  });
});

describe("Safe regular expressions", () => {
  it.each([
    "(a+)+",
    "(.*)*",
    "(a*)*b",
    "(\\w+\\s?)+$",
    "((a+))+",
    "(x+x+)+y",
    "(a{2,})+",
  ])("rejects catastrophic pattern %s", (pattern) => {
    expect(hasNestedQuantifier(pattern)).toBe(true);
    expect(() => compileSafeRegex(pattern)).toThrow("вложенные повторения");
  });
  it.each([
    "^[A-Z]{2}\\d{4}$",
    "(foo|bar)+",
    "\\d+(\\.\\d+)?",
    "(?:ab)?c+",
    "[a+*]+",
    "^(\\d{3})-(\\d{2})$",
    "a\\+",
  ])("accepts ordinary pattern %s", (pattern) =>
    expect(hasNestedQuantifier(pattern)).toBe(false),
  );
  it("rejects backreferences, huge patterns and invalid syntax", () => {
    expect(() => compileSafeRegex("(a)\\1")).toThrow("Обратные ссылки");
    expect(() => compileSafeRegex("a".repeat(300))).toThrow("длиннее");
    expect(() => compileSafeRegex("(")).toThrow("Некорректное");
    expect(() => compileSafeRegex("")).toThrow("Пустое");
  });
  it("caps the input length so a match cannot run unbounded and is case-insensitive by default", () => {
    const re = compileSafeRegex("^abc");
    expect(safeTest(re, "ABCdef")).toBe(true);
    expect(safeTest(compileSafeRegex("x$"), "x".repeat(10_000))).toBe(true);
    const started = Date.now();
    safeTest(compileSafeRegex("^(a|b)*c"), "ab".repeat(5000));
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe("Expression language", () => {
  const cols = ["Артикул", "Название", "Закупка", "Кол-во", "Дата"];
  const row = ["007", "  чай  зелёный ", "99,99", "5", "14.10.2026"];
  const run = (expr: string, r = row) => compile(expr, cols).evaluateText(r);

  it("does exact money arithmetic with localised numbers", () => {
    expect(run("[Закупка] * 1.15")).toBe("114.9885");
    expect(run("ROUND([Закупка] * 1.15, 2)")).toBe("114.99");
    expect(run("[Закупка] * [Кол-во]")).toBe("499.95");
    expect(run("0.1 + 0.2")).toBe("0.3");
    expect(run("10 / 4")).toBe("2.5");
    expect(run("-[Кол-во] + 2 * 3")).toBe("1");
    expect(run("2 ^ 3 ^ 2")).toBe("512"); // правоассоциативная степень
    expect(run("7 % 3")).toBe("1");
  });
  it("MOD follows Excel: the result takes the sign of the divisor; the % operator stays a truncated remainder", () => {
    expect(run("MOD(10, 3)")).toBe("1");
    expect(run("MOD(0 - 7, 3)")).toBe("2");
    expect(run("MOD(7, 0 - 3)")).toBe("-2");
    expect(run("MOD(0 - 7, 0 - 3)")).toBe("-1");
    expect(run("MOD(0 - 7.5, 2)")).toBe("0.5");
    expect(() => run("MOD(5, 0)")).toThrow("Деление на ноль");
    expect(run("(0 - 7) % 3")).toBe("-1");
  });
  it("handles text functions, concatenation and identifiers with leading zeros", () => {
    expect(run("TRIM([Название])")).toBe("чай зелёный");
    expect(run("UPPER(TRIM([Название]))")).toBe("ЧАЙ ЗЕЛЁНЫЙ");
    expect(run("PROPER(TRIM([Название]))")).toBe("Чай Зелёный");
    expect(run('[Артикул] & "-" & PAD(DIGITS([Кол-во]), 3)')).toBe("007-005");
    expect(run("PAD([Кол-во], 6)")).toBe("000005");
    expect(run("LEFT([Артикул], 2)")).toBe("00");
    expect(run("RIGHT([Артикул], 2)")).toBe("07");
    expect(run("MID([Артикул], 2, 2)")).toBe("07");
    expect(run('SUBSTITUTE("a-b-c", "-", "")')).toBe("abc");
    expect(run('SUBSTITUTE("a-b-c", "-", "+", 2)')).toBe("a-b+c");
    expect(run('SPLIT("a;b;c", ";", 2)')).toBe("b");
    expect(run('REGEXEXTRACT("Чай 0,5л", "(\\d+[,.]?\\d*)\\s*л")')).toBe("0,5");
    expect(run('REGEXREPLACE("a1b22", "\\d+", "#")')).toBe("a#b#");
    expect(run("TEXT(7, 2)")).toBe("7.00");
  });
  it("supports logic with lazy IF/IFERROR/COALESCE", () => {
    expect(run('IF([Кол-во] > 3, "много", "мало")')).toBe("много");
    expect(run('IF([Кол-во] > 30, "много")')).toBe("");
    expect(run('IFERROR([Название] * 2, "нет")')).toBe("нет");
    expect(run("IFERROR(10 / 0, 0)")).toBe("0");
    expect(run("IF(TRUE, 1, 1/0)")).toBe("1"); // ветка 1/0 не вычисляется
    expect(run('COALESCE("", [Название], "x")')).toBe("  чай  зелёный ");
    expect(run("AND([Кол-во] > 1, [Кол-во] < 10)")).toBe("TRUE");
    expect(run('[Кол-во] > 1 and [Кол-во] < 3 or [Артикул] = "007"')).toBe(
      "TRUE",
    );
    expect(run("NOT(ISBLANK([Название]))")).toBe("TRUE");
    expect(run('ISNUMBER("12,5")')).toBe("TRUE");
    expect(run('ISNUMBER("12a")')).toBe("FALSE");
    expect(run('NUM("abc", 0)')).toBe("0");
  });
  it("compares numbers, dates and text sensibly", () => {
    expect(run('[Закупка] = "99.99"')).toBe("TRUE");
    expect(run('[Артикул] = "7"')).toBe("TRUE"); // числовое сравнение; для текста используйте EXACT-подход через &
    expect(run('[Дата] > "2026-10-01"')).toBe("TRUE");
    expect(run('[Дата] < "01.10.2026"')).toBe("FALSE");
    expect(run('"Чай" = "чай"')).toBe("TRUE");
    expect(run('"b" > "a"')).toBe("TRUE");
  });
  it("works with dates", () => {
    expect(run("YEAR([Дата])")).toBe("2026");
    expect(run("ADDDAYS([Дата], 30)")).toBe("2026-11-13");
    expect(run('DATEDIFF("2026-03-01", "2026-02-01")')).toBe("28");
    expect(run('FORMATDATE([Дата], "DD.MM.YYYY")')).toBe("14.10.2026");
    expect(run("DATE(2026, 2, 28)")).toBe("2026-02-28");
    expect(() => run("DATE(2026, 2, 30)")).toThrow(ExprError);
  });
  it("reports clear errors instead of silent wrong results", () => {
    expect(() => run("[Название] * 2")).toThrow("Не число");
    expect(() => run("[Закупка] / 0")).toThrow("Деление на ноль");
    expect(() => run('"abc" + 1')).toThrow(ExprError);
    expect(() => run("[Закупка] +", row)).toThrow();
    expect(() => compile("[Нет такого]", cols)).toThrow("Нет столбца");
    expect(() => compile("FOO(1)", cols)).toThrow("Неизвестная функция");
    expect(() => compile("ROUND()", cols)).toThrow("число аргументов");
    expect(() => compile("слово", cols)).toThrow("квадратных скобках");
    expect(() => compile("1 +* 2", cols)).toThrow();
    expect(() => compile('"unterminated', cols)).toThrow("строка");
    expect(() => compile("", cols)).toThrow("Пустое");
    expect(() => compile("1 # 2", cols)).toThrow("Недопустимый");
  });
  it("matches column names case-insensitively and reports ambiguity", () => {
    expect(compile("[артикул]", cols).evaluateText(row)).toBe("007");
    // точное совпадение выигрывает; неоднозначно только имя, которого нет среди столбцов в таком виде
    expect(() => compile("[ЦЕНА]", ["Цена", "цена"])).toThrow("неоднозначно");
    expect(compile("[a]", ["A", "a"]).evaluateText(["1", "2"])).toBe("2");
  });
  it("is not an eval: JavaScript constructs are not available", () => {
    for (const attack of [
      "process.exit()",
      "constructor.constructor('return 1')()",
      "this",
      "globalThis.x",
      "`x`",
      "a => a",
      "1; 2",
    ])
      expect(() => compile(attack, cols), attack).toThrow();
    expect(() =>
      compile("(".repeat(100) + "1" + ")".repeat(100), cols),
    ).toThrow("глубокое");
    expect(() => compile("1+".repeat(2000) + "1", cols)).toThrow("длиннее");
  });
  it("exposes the function list and reports used columns", () => {
    expect(functionNames).toEqual(
      expect.arrayContaining(["IF", "ROUND", "REGEXMATCH", "PAD", "DATEDIFF"]),
    );
    expect(compile("[Закупка] * [Кол-во]", cols).uses.sort()).toEqual([
      "Закупка",
      "Кол-во",
    ]);
  });
  it("accepts deep nesting like Excel (64 levels) and still rejects recursion bombs cleanly", () => {
    const ladder = (n: number) => {
      let s = '"last"';
      for (let i = n; i >= 1; i--) s = `IF([Кол-во] = ${i}, "v${i}", ${s})`;
      return s;
    };
    // раньше отказывала уже четвёртая вложенная IF («Слишком глубокое выражение»)
    expect(run(ladder(4))).toBe("last");
    expect(run(ladder(20), ["", "", "", "7", ""])).toBe("v7");
    expect(run(ladder(60), ["", "", "", "60", ""])).toBe("v60");
    expect(run("((((((((((1 + 2) * 3) + 4) * 5) + 6) * 7) + 8) * 9) + 10) * 11)")).toBe("50105");
    expect(run("ABS(ABS(ABS(ABS(ABS(ABS(0 - 5))))))")).toBe("5");
    // злонамеренно глубокие выражения отклоняются сообщением, а не переполнением стека
    expect(() => run("(".repeat(900) + "1" + ")".repeat(900))).toThrow("Слишком глубокое выражение");
    expect(() => run("-".repeat(1500) + "1")).toThrow("Слишком глубокое выражение");
    expect(() => run("IF(".repeat(300) + "1" + ")".repeat(300))).toThrow();
  });
  it("guards REGEXMATCH against catastrophic patterns", () => {
    expect(() => run('REGEXMATCH("aaaa", "(a+)+$")')).toThrow(
      "вложенные повторения",
    );
  });
});
