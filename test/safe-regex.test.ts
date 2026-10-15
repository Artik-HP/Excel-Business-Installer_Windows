import { describe, expect, it } from "vitest";
import {
  compileSafeRegex,
  hasNestedQuantifier,
  safeTest,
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
