import { describe, expect, it } from "vitest";
import {
  compileSafeRegex,
  hasNestedQuantifier,
  MATCH_TIMEOUT_MS,
  GUARDED_INPUT_LENGTH,
  safeExec,
  safeReplace,
  safeTest,
  unboundedCount,
} from "../src/core/table/safe-regex";

describe("Safe regular expressions", () => {
  it.each([
    "(a+)+$",
    "(.*)*x",
    "(a{2,})+",
    // альтернатива с пересекающимися ветками под неограниченным повтором
    "(a|aa)+$",
    "(a|a)*b",
    "(?:a|aa)+",
    "((a|aa))+",
    "((a|aa)b?)*",
    "(\\d|\\d\\d){2,}",
  ])("rejects %s", (pattern) => {
    expect(hasNestedQuantifier(pattern)).toBe(true);
    expect(() => compileSafeRegex(pattern)).toThrow();
  });

  it.each([
    "^(abc|def)$",
    "(a|b)?c",
    "^(\\d{3}|\\d{4})-x$",
    "(a|b){1,3}",
    "[a|b]+",
    "a|aa",
    "^[A-Z]{2}\\d+$",
    "(\\w+)@(\\w+)",
  ])("accepts %s", (pattern) => {
    expect(hasNestedQuantifier(pattern)).toBe(false);
    expect(() => compileSafeRegex(pattern)).not.toThrow();
  });

  it("still matches ordinary patterns", () => {
    expect(safeTest(compileSafeRegex("^(abc|def)$"), "DEF")).toBe(true);
    expect(safeTest(compileSafeRegex("^[A-Z]{2}\\d+$", "u"), "AB123")).toBe(
      true,
    );
  });
});

describe("Time-bounded execution of risky patterns", () => {
  it("counts unbounded repeats outside classes", () => {
    expect(unboundedCount("^abc$")).toBe(0);
    expect(unboundedCount("a+")).toBe(1);
    expect(unboundedCount("[a+*]x\\+\\*")).toBe(0);
    expect(unboundedCount("a*a*b")).toBe(2);
    expect(unboundedCount("\\d{2,}\\s+")).toBe(2);
    expect(unboundedCount("\\d{2,5}")).toBe(0);
  });

  it("interrupts a chain of overlapping repeats instead of hanging the worker", () => {
    const re = compileSafeRegex("a*a*a*b");
    const started = Date.now();
    expect(() => safeTest(re, "a".repeat(2000))).toThrow("слишком долго");
    expect(() => safeExec(re, "a".repeat(2000))).toThrow("слишком долго");
    expect(() => safeReplace(compileSafeRegex("a*a*a*b", "giu"), "a".repeat(2000), "x")).toThrow(
      "слишком долго",
    );
    expect(Date.now() - started).toBeLessThan(MATCH_TIMEOUT_MS * 3 + 1500);
    // после прерывания движок продолжает работать
    expect(safeTest(compileSafeRegex("a*a*b"), "aab")).toBe(true);
  });

  it("guarded patterns still give the right answers", () => {
    const email = compileSafeRegex("(\\w+)@(\\w+)");
    expect(safeTest(email, "иванов x@y")).toBe(true);
    expect(safeExec(email, "x@y")?.[2]).toBe("y");
    expect(safeReplace(compileSafeRegex("\\d+\\s+\\d+", "giu"), "a 1 2 b 33  44", "#")).toBe(
      "a # b #",
    );
  });

  it("ordinary patterns stay on the fast path", () => {
    const re = compileSafeRegex("^ab");
    const started = Date.now();
    for (let i = 0; i < 20000; i++) safeTest(re, "abc" + i);
    expect(Date.now() - started).toBeLessThan(500);
  });

  // Проход 2, 19.10.2026: раньше значение обрезалось до 2 000 символов, и совпадение дальше не находилось (а замена
  // пропускала ячейку), при том что ячейка вмещает до 10 000. Теперь проверяется всё значение, а дорогой разбор
  // длинной ячейки останавливается таймером (ошибка «слишком долго»), а не теряет текст.
  it("replacement works on a cell of any length, not only on its first 2000 characters", () => {
    const long = "a".repeat(GUARDED_INPUT_LENGTH + 1);
    expect(safeReplace(compileSafeRegex("a", "giu"), long, "b")).toBe("b".repeat(GUARDED_INPUT_LENGTH + 1));
    const tail = "слово ".repeat(1500) + "гарантия";
    expect(safeReplace(compileSafeRegex("гарантия$", "giu"), tail, "ГАРАНТИЯ").endsWith("ГАРАНТИЯ")).toBe(true);
  });

  it.each([1500, 2000, 2001, 3000, 10000])("finds a match at the very end of a %i-character cell", (length) => {
    const tail = " гарантия";
    const cell = "слово ".repeat(Math.ceil(length / 6)).slice(0, length - tail.length) + tail;
    expect(cell.length).toBe(length);
    // (граница слова \b в JavaScript знает только латиницу, поэтому для кириллицы — просмотр назад/вперёд по \p{L})
    for (const pattern of ["гарантия$", "гарантия", "(?<!\\p{L})гарантия(?!\\p{L})"]) {
      const re = compileSafeRegex(pattern);
      expect(safeTest(re, cell), pattern).toBe(true);
      expect(safeExec(re, cell)?.[0], pattern).toBe("гарантия");
    }
    // отсутствие совпадения тоже определяется по всему значению
    expect(safeTest(compileSafeRegex("отсутствует$"), cell)).toBe(false);
  });

  it("an expensive pattern on a long cell stops with the 'too long' error instead of hanging or cutting the text", () => {
    const cell = "a".repeat(10000);
    const started = Date.now();
    expect(() => safeTest(compileSafeRegex("a*a*a*b"), cell)).toThrow("слишком долго");
    // даже «простой» шаблон без групп на длинной строке идёт под таймером: .*x — квадратичный перебор
    let outcome = "";
    try {
      safeTest(compileSafeRegex(".*x"), cell);
      outcome = "finished";
    } catch (e) {
      outcome = (e as Error).message;
    }
    expect(["finished", "Регулярное выражение выполняется слишком долго: упростите шаблон"]).toContain(outcome);
    expect(Date.now() - started).toBeLessThan(MATCH_TIMEOUT_MS * 4 + 1500);
  });
});

describe("Regex errors inside expressions", () => {
  it("a rejected pattern is an expression error, so 'blank on error' can handle it", async () => {
    const { compile, ExprError } = await import("../src/core/table/expr");
    const bad = compile('REGEXMATCH([a], "(a+)+$")', ["a"]);
    expect(() => bad.evaluateText(["aaa"])).toThrow(ExprError);
    const empty = compile('REGEXEXTRACT("x", [a])', ["a"]);
    expect(() => empty.evaluateText([""])).toThrow(ExprError);
    const slow = compile('REGEXMATCH([a], "a*a*a*b")', ["a"]);
    expect(() => slow.evaluateText(["a".repeat(2000)])).toThrow(ExprError);
    const fine = compile('REGEXMATCH([a], "^ab")', ["a"]);
    expect(fine.evaluateText(["abc"])).toBe("TRUE");
  });
});
