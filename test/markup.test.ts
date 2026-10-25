import { describe, it, expect } from "vitest";
import {
  applyMarkup,
  resolveMarkup,
  roundPrice,
  type MarkupRule,
} from "../src/core/markup";
import { parsePrice6 } from "../src/core/pricelist";

describe("Price rounding", () => {
  it.each([
    [1234, "none", 1234],
    [1234, "0.10", 1230],
    [1235, "0.10", 1240],
    [1249, "1", 1200],
    [1250, "1", 1300],
    [1249, "5", 1000],
    [1250, "5", 1500],
    [4499, "10", 4000],
    [4500, "10", 5000],
  ] as const)("%i with step «%s» becomes %i", (k, rounding, expected) =>
    expect(roundPrice(k, rounding)).toBe(expected),
  );
  it.each([
    // ближайшая цена с окончанием .99; ровно посередине — вверх
    [1000, "end99", 999],
    [1050, "end99", 1099],
    [1099, "end99", 1099],
    [1100, "end99", 1099],
    [1150, "end99", 1199],
    [50, "end99", 99],
    [1000, "end90", 990],
    [1045, "end90", 1090],
  ] as const)("%i with ending «%s» becomes %i", (k, rounding, expected) =>
    expect(roundPrice(k, rounding)).toBe(expected),
  );
  it("keeps zero and never returns a negative price", () => {
    expect(roundPrice(0, "end99")).toBe(0);
    expect(roundPrice(-5, "1")).toBe(0);
  });
  it("never rounds a positive price down to zero", () => {
    // Как и окончание .99, шаговое округление не превращает цену в «нет цены».
    expect(roundPrice(3, "0.10")).toBe(10);
    expect(roundPrice(40, "1")).toBe(100);
    expect(roundPrice(249, "5")).toBe(500);
    expect(roundPrice(499, "10")).toBe(1000);
    expect(applyMarkup(30, 2500, "1")).toBe(100);
    // Цены от половины шага округляются по-прежнему.
    expect(roundPrice(50, "1")).toBe(100);
    expect(roundPrice(250, "5")).toBe(500);
  });
});

describe("Markup", () => {
  it("applies exact percentages in hundredths of a percent", () => {
    expect(applyMarkup(10000, 2500, "none")).toBe(12500);
    // 100,01 × 1,25 = 125,0125 → 125,01 (половина вверх без дробных чисел)
    expect(applyMarkup(10001, 2500, "none")).toBe(12501);
    expect(applyMarkup(1000, 3333, "end99")).toBe(1299);
    expect(applyMarkup(10000, -1000, "none")).toBe(9000);
    expect(applyMarkup(10000, 0, "none")).toBe(10000);
  });
  it("is zero for a zero cost", () => {
    expect(applyMarkup(0, 5000, "none")).toBe(0);
  });
  it("does not lose a kopeck on huge values", () => {
    expect(applyMarkup(900_000_000, 1000, "none")).toBe(990_000_000);
  });
  it("picks the most specific rule: product, category, supplier, then the general one", () => {
    const rules: MarkupRule[] = [
      { scope: "all", target: "", percent: 2000, rounding: "none" },
      { scope: "supplier", target: "s1", percent: 3000, rounding: "none" },
      { scope: "category", target: "Чай", percent: 4000, rounding: "none" },
      { scope: "product", target: "p1", percent: 5000, rounding: "none" },
    ];
    const pick = (
      id: string,
      category: string | null,
      supplier: string | null,
    ) => resolveMarkup(rules, { id, category }, supplier)?.percent;
    expect(pick("p1", "Чай", "s1")).toBe(5000);
    expect(pick("p2", "Чай", "s1")).toBe(4000);
    expect(pick("p2", "Кофе", "s1")).toBe(3000);
    expect(pick("p2", null, null)).toBe(2000);
    expect(
      resolveMarkup([], { id: "p", category: null }, null),
    ).toBeUndefined();
  });
});

describe("Price parsing", () => {
  it.each([
    ["12,50", 12_500_000],
    ["12.5", 12_500_000],
    ["1 234,56", 1_234_560_000],
    ["1,234.56", 1_234_560_000],
    ["12,50 грн", 12_500_000],
    ["$ 3.2", 3_200_000],
    ["12.3456", 12_345_600],
    ["€1 000", 1_000_000_000],
  ])("reads «%s»", (text, expected) =>
    expect(parsePrice6(text)).toBe(expected),
  );
  it.each([
    ["", /Нет цены/],
    ["abc", /Нет цены/],
    ["0", /Нулевая/],
    ["0,00", /Нулевая/],
    ["-5", /Отрицательная/],
    ["1,2,3,4", /разделители|Некорректн/],
  ])("rejects «%s»", (text, message) =>
    expect(() => parsePrice6(text)).toThrow(message),
  );
});
