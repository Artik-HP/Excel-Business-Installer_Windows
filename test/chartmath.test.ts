import { describe, expect, it } from "vitest";
import {
  axisPad,
  niceScale,
  niceStep,
  topWithOther,
} from "../src/renderer/chartmath";

describe("Chart scale", () => {
  it("picks steps from the 1-2-5 series", () => {
    expect(niceStep(1000, 4)).toBe(500);
    expect(niceStep(380160, 4)).toBe(100000);
    expect(niceStep(7, 4)).toBe(2);
    expect(niceStep(1, 4)).toBe(0.5);
  });

  it("builds round ticks that include zero", () => {
    expect(niceScale(0, 580950)).toEqual({
      min: 0,
      max: 600000,
      ticks: [0, 200000, 400000, 600000],
    });
    // отрицательные значения: деления остаются круглыми, нуль на месте
    const withLoss = niceScale(-15240, 364920);
    expect(withLoss.ticks).toEqual([
      -100000, 0, 100000, 200000, 300000, 400000,
    ]);
    expect(withLoss.min).toBe(-100000);
    expect(withLoss.max).toBe(400000);
  });

  it("never uses a step below one unit, so labels do not repeat after rounding", () => {
    expect(niceScale(0, 3).ticks).toEqual([0, 1, 2, 3]);
    expect(niceScale(0, 1).ticks).toEqual([0, 1]);
    expect(niceScale(0, 0)).toEqual({ min: 0, max: 1, ticks: [0, 1] });
  });

  it("covers the whole data range for any values", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let n = 0; n < 500; n++) {
      const a = Math.round((rnd() - 0.3) * 10 ** (1 + rnd() * 9));
      const b = Math.round((rnd() - 0.3) * 10 ** (1 + rnd() * 9));
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const s = niceScale(lo, hi);
      expect(s.min).toBeLessThanOrEqual(Math.min(lo, 0));
      expect(s.max).toBeGreaterThanOrEqual(Math.max(hi, 0));
      expect(s.ticks).toContain(0);
      expect(s.ticks.every(Number.isInteger)).toBe(true);
      expect(s.ticks.length).toBeGreaterThanOrEqual(2);
      expect(s.ticks.length).toBeLessThanOrEqual(12);
      for (let i = 1; i < s.ticks.length; i++)
        expect(s.ticks[i]).toBeGreaterThan(s.ticks[i - 1]);
    }
  });
});

describe("Axis padding", () => {
  it("fits the longest label and stays inside the limits", () => {
    expect(axisPad([])).toBe(44);
    expect(axisPad(["0"])).toBe(44);
    expect(axisPad(["1 000,00 грн."])).toBe(93);
    expect(axisPad(["x".repeat(100)])).toBe(150);
    expect(axisPad(["12", "1 000,00 грн.", "5"])).toBe(93);
  });
});

describe("Pie slices", () => {
  const item = (label: string, value: number) => ({ label, value });

  it("sorts by size and drops zero and negative values", () => {
    expect(
      topWithOther(
        [item("a", 5), item("b", 0), item("c", 9), item("d", -4)],
        8,
        "Прочее",
      ),
    ).toEqual([item("c", 9), item("a", 5)]);
  });

  it("folds the tail into one slice and keeps the total", () => {
    const items = Array.from({ length: 12 }, (_, i) => item("p" + i, 100 - i));
    const total = items.reduce((s, i) => s + i.value, 0);
    const slices = topWithOther(items, 8, "Прочее");
    expect(slices).toHaveLength(8);
    expect(slices.slice(0, 7).map((s) => s.label)).toEqual([
      "p0",
      "p1",
      "p2",
      "p3",
      "p4",
      "p5",
      "p6",
    ]);
    expect(slices[7].label).toBe("Прочее");
    // «Прочее» собирает пять наименьших значений: 93 + 92 + 91 + 90 + 89
    expect(slices[7].value).toBe(93 + 92 + 91 + 90 + 89);
    expect(slices.reduce((s, i) => s + i.value, 0)).toBe(total);
  });

  it("does not add the extra slice when everything fits", () => {
    const items = [item("a", 3), item("b", 2)];
    expect(topWithOther(items, 2, "Прочее")).toEqual(items);
    expect(topWithOther([], 8, "Прочее")).toEqual([]);
  });

  it("does not change the incoming array", () => {
    const items = [item("a", 1), item("b", 2)];
    topWithOther(items, 8, "Прочее");
    expect(items.map((i) => i.label)).toEqual(["a", "b"]);
  });
});
