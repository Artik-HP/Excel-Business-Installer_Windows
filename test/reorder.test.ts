import { describe, it, expect } from "vitest";
import {
  chooseOffer,
  planReorder,
  reorderLine,
  type ReorderItem,
  type ReorderParams,
  type SupplierOffer,
} from "../src/core/reorder";

const offer = (o: Partial<SupplierOffer> = {}): SupplierOffer => ({
  supplier: "s1",
  supplierName: "Альфа",
  price: 800,
  code: "",
  moq: 0,
  pack: 0,
  leadDays: 0,
  primary: true,
  minOrder: 0,
  currency: "",
  ...o,
});
const item = (o: Partial<ReorderItem> = {}): ReorderItem => ({
  product: "p1",
  sku: "T-1",
  name: "Чай",
  unit: "pcs",
  minimum: 0,
  maximum: 0,
  safety: 0,
  pack: 0,
  cost: 1000,
  onHand: 0,
  reserved: 0,
  incoming: 0,
  expected: 0,
  sold: 0,
  offers: [offer()],
  ...o,
});
const params = (o: Partial<ReorderParams> = {}): ReorderParams => ({
  windowDays: 30,
  coverDays: 14,
  defaultLeadDays: 7,
  supplierChoice: "primary",
  ...o,
});
// 30 шт за 30 дней = 1 шт в день; срок поставки 7 дней → точка заказа 7 шт, цель 7 + 14 = 21 шт.
const SOLD = 30000;

describe("Reorder point policy (s, S)", () => {
  it("orders up to the target when the stock position reaches the reorder point", () => {
    const line = reorderLine(item({ onHand: 5000, sold: SOLD }), params())!;
    expect(line).toMatchObject({
      position: 5000,
      rop: 7000,
      target: 21000,
      need: 16000,
      qty: 16000,
      price: 800,
      amount: 12800,
      reason: "belowRop",
      leadDays: 7,
      supplier: "s1",
    });
    expect(line.avgDaily).toBe(1000);
    expect(line.daysCover).toBe(5);
  });
  it("does nothing while the position is above the reorder point", () => {
    expect(
      reorderLine(item({ onHand: 8000, sold: SOLD }), params()),
    ).toBeNull();
    // ровно на точке заказа — заказываем (политика «≤»)
    expect(
      reorderLine(item({ onHand: 7000, sold: SOLD }), params()),
    ).not.toBeNull();
  });
  it("marks an empty shelf as out of stock", () => {
    const line = reorderLine(item({ sold: SOLD }), params())!;
    expect(line).toMatchObject({ reason: "outOfStock", qty: 21000 });
  });
  it("subtracts reservations and adds goods in transit and on order", () => {
    // 10 − 4 в резерве = 6 ≤ 7 → заказ нужен
    expect(
      reorderLine(
        item({ onHand: 10000, reserved: 4000, sold: SOLD }),
        params(),
      ),
    ).not.toBeNull();
    // 3 на складе + 2 в пути + 4 ожидается = 9 > 7 → заказ не нужен
    expect(
      reorderLine(
        item({ onHand: 3000, incoming: 2000, expected: 4000, sold: SOLD }),
        params(),
      ),
    ).toBeNull();
  });
  it("adds the safety stock to the reorder point", () => {
    expect(
      reorderLine(item({ onHand: 9000, sold: SOLD }), params()),
    ).toBeNull();
    const line = reorderLine(
      item({ onHand: 9000, sold: SOLD, safety: 3000 }),
      params(),
    )!;
    expect(line.rop).toBe(10000);
    expect(line.target).toBe(24000);
  });
  it("uses the minimum stock as a floor and orders up to it when there are no sales", () => {
    const line = reorderLine(item({ onHand: 2000, minimum: 5000 }), params())!;
    expect(line).toMatchObject({
      rop: 5000,
      target: 5000,
      need: 3000,
      qty: 3000,
    });
    expect(line.warnings).toContain("noHistory");
    expect(line.daysCover).toBeNull();
  });
  it("uses the maximum stock as the target when it is set", () => {
    const line = reorderLine(
      item({ onHand: 5000, sold: SOLD, maximum: 40000 }),
      params(),
    )!;
    expect(line).toMatchObject({ target: 40000, qty: 35000 });
  });
  it("treats returns beyond sales as zero demand and never orders nothing-to-do items", () => {
    expect(reorderLine(item({ sold: -5000 }), params())).toBeNull();
    expect(reorderLine(item(), params())).toBeNull();
  });
  it("covers an over-reserved position (negative available) and warns about it", () => {
    const line = reorderLine(item({ onHand: 1000, reserved: 3000 }), params())!;
    expect(line.position).toBe(-2000);
    expect(line.reason).toBe("outOfStock");
    expect(line.warnings).toContain("negativeAvailable");
    expect(line.qty).toBe(2000);
  });
  it("takes the lead time from the offer, falling back to the default", () => {
    const line = reorderLine(
      item({ onHand: 2000, sold: SOLD, offers: [offer({ leadDays: 3 })] }),
      params(),
    )!;
    expect(line.leadDays).toBe(3);
    expect(line.rop).toBe(3000);
    expect(
      reorderLine(
        item({ onHand: 2000, sold: SOLD }),
        params({ defaultLeadDays: 10 }),
      )!.leadDays,
    ).toBe(10);
  });
});

describe("Rounding, minimum batch and units", () => {
  it("rounds up to a multiple of the pack and warns", () => {
    const line = reorderLine(
      item({ onHand: 5000, sold: SOLD, offers: [offer({ pack: 12000 })] }),
      params(),
    )!;
    expect(line.qty).toBe(24000);
    expect(line.warnings).toContain("packRounded");
    // упаковка из карточки товара, если у поставщика не задана
    expect(
      reorderLine(item({ onHand: 5000, sold: SOLD, pack: 10000 }), params())!
        .qty,
    ).toBe(20000);
  });
  it("raises the quantity to the supplier's minimum batch", () => {
    const line = reorderLine(
      item({ onHand: 5000, sold: SOLD, offers: [offer({ moq: 30000 })] }),
      params(),
    )!;
    expect(line.qty).toBe(30000);
    expect(line.warnings).toContain("moqRaised");
    expect(line.amount).toBe(24000);
  });
  it("orders whole pieces for pcs but exact quantities for weight goods", () => {
    // скорость 350 в день → цель 2450 + 4900 = 7350
    const sold = 10500;
    const pcs = reorderLine(item({ sold }), params())!;
    expect(pcs.need).toBe(7350);
    expect(pcs.qty).toBe(8000);
    const kg = reorderLine(item({ sold, unit: "kg" }), params())!;
    expect(kg.qty).toBe(7350);
  });
  it("makes a piece pack that is not a whole number of pieces still ship whole pieces", () => {
    const line = reorderLine(
      item({ onHand: 5000, sold: SOLD, offers: [offer({ pack: 1500 })] }),
      params(),
    )!;
    // НОК(1500, 1000) = 3000: 16000 → 18000
    expect(line.qty).toBe(18000);
    expect(line.qty % 1000).toBe(0);
    expect(line.qty % 1500).toBe(0);
  });
  it("falls back to the catalogue cost when the supplier has no price, and flags a missing price", () => {
    const priced = reorderLine(
      item({ onHand: 5000, sold: SOLD, offers: [offer({ price: 0 })] }),
      params(),
    )!;
    expect(priced.price).toBe(1000);
    const free = reorderLine(
      item({
        onHand: 5000,
        sold: SOLD,
        cost: 0,
        offers: [offer({ price: 0 })],
      }),
      params(),
    )!;
    expect(free.warnings).toContain("noPrice");
  });
  it("keeps lines without a supplier visible and unassigned", () => {
    const line = reorderLine(
      item({ onHand: 5000, sold: SOLD, offers: [] }),
      params(),
    )!;
    expect(line.supplier).toBeNull();
    expect(line.warnings).toContain("noSupplier");
    expect(line.qty).toBe(16000);
  });
});

describe("Supplier choice", () => {
  const offers = [
    offer({ supplier: "a", supplierName: "Альфа", price: 900, primary: true }),
    offer({ supplier: "b", supplierName: "Бета", price: 700, primary: false }),
    offer({ supplier: "c", supplierName: "Гамма", price: 0, primary: false }),
  ];
  it("uses the primary supplier or the cheapest one on request", () => {
    expect(chooseOffer(offers, "primary")?.supplier).toBe("a");
    expect(chooseOffer(offers, "cheapest")?.supplier).toBe("b");
  });
  it("falls back sensibly when there is no primary or no price", () => {
    expect(
      chooseOffer(
        offers.map((o) => ({ ...o, primary: false })),
        "primary",
      )?.supplier,
    ).toBe("b");
    expect(
      chooseOffer([offer({ price: 0, supplier: "z" })], "cheapest")?.supplier,
    ).toBe("z");
    expect(chooseOffer([], "primary")).toBeUndefined();
  });
  it("breaks price ties in favour of the primary supplier, then by name", () => {
    const tie = [
      offer({
        supplier: "b",
        supplierName: "Бета",
        price: 700,
        primary: false,
      }),
      offer({
        supplier: "a",
        supplierName: "Альфа",
        price: 700,
        primary: false,
      }),
    ];
    expect(chooseOffer(tie, "cheapest")?.supplier).toBe("a");
    tie[0].primary = true;
    expect(chooseOffer(tie, "cheapest")?.supplier).toBe("b");
  });
});

describe("Planning many items", () => {
  it("sorts by urgency: out of stock first, then by days of cover", () => {
    const items = [
      item({ product: "a", sku: "A", onHand: 6000, sold: SOLD }), // хватит на 6 дней
      item({ product: "b", sku: "B", onHand: 2000, sold: SOLD }), // 2 дня
      item({ product: "c", sku: "C", onHand: 0, sold: SOLD }), // нет в наличии
    ];
    expect(planReorder(items, params()).map((l) => l.sku)).toEqual([
      "C",
      "B",
      "A",
    ]);
  });
  it("respects the budget greedily by urgency and trims or skips what does not fit", () => {
    const items = [
      item({ product: "a", sku: "A", onHand: 0, sold: SOLD }), // 21 шт × 8,00 = 168,00
      item({ product: "b", sku: "B", onHand: 2000, sold: SOLD }), // 19 шт = 152,00
      item({ product: "c", sku: "C", onHand: 6000, sold: SOLD }), // 15 шт = 120,00
    ];
    const lines = planReorder(items, params({ budget: 20000 }));
    const by = Object.fromEntries(lines.map((l) => [l.sku, l]));
    expect(by.A).toMatchObject({ qty: 21000, amount: 16800 });
    // осталось 32,00 → 4 шт по 8,00
    expect(by.B).toMatchObject({ qty: 4000, amount: 3200 });
    expect(by.B.warnings).toContain("budgetCut");
    expect(by.C).toMatchObject({ qty: 0, amount: 0 });
    expect(by.C.warnings).toContain("budgetSkipped");
    expect(lines.reduce((s, l) => s + l.amount, 0)).toBeLessThanOrEqual(20000);
  });
  it("skips a line whose minimum batch does not fit the remaining budget", () => {
    const lines = planReorder(
      [
        item({
          sold: SOLD,
          offers: [offer({ moq: 10000 })],
        }),
      ],
      params({ budget: 4000 }), // хватает на 5 шт, а минимальная партия — 10
    );
    expect(lines[0]).toMatchObject({ qty: 0 });
    expect(lines[0].warnings).toContain("budgetSkipped");
  });
  it("does not spend the budget on lines without a supplier", () => {
    const lines = planReorder(
      [
        item({ product: "a", sku: "A", sold: SOLD, offers: [] }),
        item({ product: "b", sku: "B", sold: SOLD }),
      ],
      params({ budget: 17000 }),
    );
    const by = Object.fromEntries(lines.map((l) => [l.sku, l]));
    expect(by.A.qty).toBe(21000);
    expect(by.B.qty).toBe(21000);
  });
  it("does not change the quantities when no budget is given", () => {
    const lines = planReorder([item({ sold: SOLD })], params());
    expect(lines[0].qty).toBe(21000);
    expect(lines[0].warnings).not.toContain("budgetCut");
  });
});
