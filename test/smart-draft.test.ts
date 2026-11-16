import { describe, expect, it } from "vitest";
import { emptyDraft, fromSpec, needsOf, toSpec } from "../src/renderer/smart-draft";
import { smartMoveSpecSchema, type SmartMoveSpecInput } from "../src/shared/smart-move";

describe("Smart move constructor draft", () => {
  it("an untouched draft is a valid spec equal to the schema defaults", () => {
    const { spec, errors } = toSpec(emptyDraft());
    expect(errors).toEqual({});
    const parsed = smartMoveSpecSchema.parse(spec);
    expect(parsed.sources).toEqual({ mode: "all" });
    expect(parsed.strategy).toEqual({ preset: "lowestSales" });
    expect(parsed.quantity).toEqual({ mode: "all" });
    expect(parsed.constraints.respectProductMaximum).toBe(true);
    expect(parsed.execution.receive).toBe(false);
  });

  it("round-trips every kind of spec between the constructor and the engine", () => {
    const specs: SmartMoveSpecInput[] = [
      {
        name: "Приход пуст",
        sources: { mode: "only", stores: ["a", "b"] },
        targets: { mode: "except", stores: ["c"] },
        filter: { type: "group", op: "and", rules: [{ type: "cond", field: "Приход", op: "empty" }] },
        targetFilter: { type: "group", op: "or", rules: [{ type: "cond", field: "Продажи", op: "lt", value: "5" }] },
        period: { days: 60 },
        quantity: { mode: "fixed", qty: 2500 },
        constraints: { keepMin: 2000, targetStock: 10000, maxAtTarget: 20000, minBatch: 1000, pack: 6000, coverDays: 14, shortage: "skip", respectProductMinimum: true, respectProductMaximum: false, respectProductPack: true },
        strategy: { kind: "split", parts: [{ share: 70, strategy: { preset: "lowestStock" } }, { share: 30, strategy: { preset: "proportionalSales" } }] },
        missingData: "exclude",
        execution: { receive: true, lotPolicy: "fifo", note: "заметка" },
      },
      { strategy: { kind: "ranked", keys: [{ metric: "sales", dir: "asc" }, { metric: { field: "Вес" }, dir: "desc" }], fill: "spread" }, quantity: { mode: "percent", percent: 40 }, constraints: { maxRecipients: 3 } },
      { strategy: { kind: "blend", parts: [{ metric: "sales", dir: "desc", weight: 60 }, { metric: "stock", dir: "asc", weight: 40 }], fill: "sequential" } },
      { strategy: { preset: "priority" }, storeParams: { priority: { a: 3, b: 1 } } },
      { strategy: { preset: "percent" }, storeParams: { percent: { a: 60, b: 40 } } },
      { strategy: { preset: "largestDeficit" }, constraints: { targetStock: 8000 } },
    ];
    for (const input of specs) {
      const parsed = smartMoveSpecSchema.parse(input);
      const back = toSpec(fromSpec(parsed));
      expect(back.errors, JSON.stringify(input)).toEqual({});
      expect(smartMoveSpecSchema.parse(back.spec)).toEqual(parsed);
    }
  });

  it("reports bad input per field and never throws", () => {
    const d = { ...emptyDraft(), keepMin: "abc", periodDays: "0", maxRecipients: "1.5" };
    expect(Object.keys(toSpec(d).errors).sort()).toEqual(["keepMin", "maxRecipients", "periodDays"]);
    expect(toSpec({ ...emptyDraft(), sourceMode: "only", sources: [] }).errors.sources).toBe(true);
    expect(toSpec({ ...emptyDraft(), quantityMode: "fixed", fixedQty: "" }).errors.fixedQty).toBe(true);
    expect(toSpec({ ...emptyDraft(), strategyKind: "split", split: [{ share: "60", preset: "equal" }, { share: "30", preset: "equal" }] }).errors.strategy).toBe(true);
    // стратегия, которой нужны параметры, не пропускается к расчёту
    expect(toSpec({ ...emptyDraft(), preset: "largestDeficit" }).errors.targetStock).toBe(true);
    expect(toSpec({ ...emptyDraft(), preset: "priority" }).errors.priority).toBe(true);
    expect(toSpec({ ...emptyDraft(), targetStock: "10", maxAtTarget: "5" }).errors.maxAtTarget).toBe(true);
  });

  it("accepts a decimal comma and thousandths", () => {
    const { spec } = toSpec({ ...emptyDraft(), keepMin: "2,5", targetStock: "10.125" });
    const parsed = smartMoveSpecSchema.parse(spec);
    expect(parsed.constraints.keepMin).toBe(2500);
    expect(parsed.constraints.targetStock).toBe(10125);
  });

  it("tells the screen which parameters the chosen strategy needs", () => {
    expect(needsOf({ ...emptyDraft(), preset: "priority" })).toEqual({ priority: true, percent: false, target: false });
    expect(needsOf({ ...emptyDraft(), preset: "percent" }).percent).toBe(true);
    expect(needsOf({ ...emptyDraft(), preset: "targetStock" }).target).toBe(true);
    expect(needsOf({ ...emptyDraft(), strategyKind: "ranked", ranked: [{ metric: "deficit", dir: "desc" }] }).target).toBe(true);
    expect(needsOf({ ...emptyDraft(), strategyKind: "split", split: [{ share: "50", preset: "priority" }, { share: "50", preset: "percent" }] })).toEqual({ priority: true, percent: true, target: false });
  });
});
