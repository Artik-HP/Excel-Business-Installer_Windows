import { describe, expect, it } from "vitest";
import { suggestTradeMapping } from "../src/shared/trade-mapping";

describe("trade column mapping suggestions", () => {
  it("recognises store and sales columns under their common names", () => {
    expect(suggestTradeMapping(["Точка", "Артикул", "Остаток", "Продано"])).toMatchObject({ store: "Точка", sku: "Артикул", stock: "Остаток", sales: "Продано" });
    expect(suggestTradeMapping(["Торговая точка", "SKU", "Остаток", "Реализация"])).toMatchObject({ store: "Торговая точка", sales: "Реализация" });
    expect(suggestTradeMapping(["Склад", "Код товара", "Залишок", "Реалізація"])).toMatchObject({ store: "Склад", sku: "Код товара", stock: "Залишок", sales: "Реалізація" });
  });
  it("still refuses to guess when two columns fit the same role", () => {
    const result = suggestTradeMapping(["Магазин", "Склад", "Артикул", "Остаток", "Продажи", "Продано"]);
    expect(result.store).toBeUndefined();
    expect(result.sales).toBeUndefined();
    expect(result.sku).toBe("Артикул");
  });
});
