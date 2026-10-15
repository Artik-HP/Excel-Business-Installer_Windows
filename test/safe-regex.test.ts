import { describe, expect, it } from "vitest";
import {
  compileSafeRegex,
  hasNestedQuantifier,
  MATCH_TIMEOUT_MS,
  MAX_INPUT_LENGTH,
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

  it("replacement leaves a cell longer than the match limit untouched", () => {
    const long = "a".repeat(MAX_INPUT_LENGTH + 1);
    expect(safeReplace(compileSafeRegex("a", "giu"), long, "b")).toBe(long);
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
