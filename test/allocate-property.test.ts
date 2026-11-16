import { describe, expect, it } from "vitest";
import { allocate } from "../src/core/trading/planner";
import { sequentialUnits, weightedUnits } from "../src/core/smart-move/allocate";
import { prng } from "./helpers/smart-move";

// Свойства деления количества, на которых стоят все пропорциональные стратегии: ни один получатель не
// превышает свой предел, сумма равна максимально возможной, нулевые веса ничего не получают,
// результат не зависит от повторного вызова.
describe("allocation properties", () => {
  it("never exceeds a cap, never gives to zero weights and places everything that can be placed", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const rnd = prng(seed);
      const n = 1 + Math.floor(rnd() * 8);
      const caps = Array.from({ length: n }, () => (rnd() < 0.15 ? 0 : Math.floor(rnd() * 40)));
      const weights = Array.from({ length: n }, () => (rnd() < 0.25 ? 0 : 1 + Math.floor(rnd() * 100)));
      const total = Math.floor(rnd() * 120);
      const result = allocate(total, caps, weights);
      expect(result).toHaveLength(n);
      const reachable = caps.reduce((sum, cap, i) => sum + (weights[i] > 0 ? cap : 0), 0);
      result.forEach((v, i) => {
        expect(Number.isInteger(v) && v >= 0, `seed ${seed}`).toBe(true);
        expect(v, `seed ${seed} cap`).toBeLessThanOrEqual(caps[i]);
        if (weights[i] === 0) expect(v, `seed ${seed} zero weight`).toBe(0);
      });
      expect(result.reduce((a, b) => a + b, 0), `seed ${seed} total`).toBe(Math.min(total, reachable));
      expect(allocate(total, caps, weights)).toEqual(result);
    }
  });

  it("splits proportionally to weights when nothing is capped", () => {
    expect(allocate(10, [99, 99, 99], [1, 1, 1])).toEqual([4, 3, 3]);
    expect(allocate(12, [99, 99, 99], [50, 30, 20])).toEqual([6, 4, 2]);
    expect(allocate(7, [99, 99], [1, 0])).toEqual([7, 0]);
  });

  it("weightedUnits drops shares below the minimum batch and gives them to the others", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const rnd = prng(seed * 7);
      const n = 1 + Math.floor(rnd() * 6);
      const caps = Array.from({ length: n }, () => Math.floor(rnd() * 20));
      const weights = Array.from({ length: n }, () => 1 + Math.floor(rnd() * 50));
      const total = Math.floor(rnd() * 60);
      const min = Math.floor(rnd() * 4);
      const result = weightedUnits(total, caps, weights, min);
      result.forEach((v, i) => {
        expect(v).toBeLessThanOrEqual(caps[i]);
        if (v > 0) expect(v, `seed ${seed}`).toBeGreaterThanOrEqual(min);
      });
      expect(result.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(total);
    }
  });

  it("sequential fill is greedy in the given order and honours caps and the minimum batch", () => {
    expect(sequentialUnits(10, [4, 5, 9], 0)).toEqual([4, 5, 1]);
    expect(sequentialUnits(10, [3, 3, 9], 4)).toEqual([0, 0, 9]);
    expect(sequentialUnits(0, [3, 3], 0)).toEqual([0, 0]);
    for (let seed = 1; seed <= 200; seed++) {
      const rnd = prng(seed * 13);
      const caps = Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => Math.floor(rnd() * 20));
      const total = Math.floor(rnd() * 60);
      const out = sequentialUnits(total, caps, 0);
      expect(out.reduce((a, b) => a + b, 0)).toBe(Math.min(total, caps.reduce((a, b) => a + b, 0)));
    }
  });
});
