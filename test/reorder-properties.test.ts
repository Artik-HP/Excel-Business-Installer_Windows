import { describe, expect, it } from "vitest";
import { planReorder, reorderLine, type ReorderItem, type SupplierOffer } from "../src/core/reorder";
import { mulDiv } from "../src/core/numbers";
import { rng } from "./helpers/rule-oracle";

// Расчёт заказа поставщикам: свойства, которые должны выполняться для любых входных данных
// (кратность упаковке, минимальная партия, бюджет, точная сумма в копейках, порядок срочности).
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const lcm = (a: number, b: number) => (a / gcd(a, b)) * b;

function randomItem(r: () => number, n: number): ReorderItem {
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const pcs = r() < 0.7;
  const unit = pcs ? "pcs" : "kg";
  const q = (v: number) => (pcs ? v * 1000 : v * 1000 + int(0, 999));
  const offers: SupplierOffer[] = Array.from({ length: int(0, 3) }, (_, i) => ({
    supplier: "S" + i,
    supplierName: "Поставщик " + i,
    price: r() < 0.1 ? 0 : int(100, 50_000),
    code: "C" + i,
    moq: r() < 0.4 ? q(int(1, 30)) : 0,
    pack: r() < 0.5 ? q(int(1, 12)) : 0,
    leadDays: r() < 0.7 ? int(1, 20) : 0,
    primary: i === 0,
    minOrder: 0,
    currency: "UAH",
  }));
  return {
    product: "P" + n,
    sku: "SKU-" + String(n).padStart(4, "0"),
    name: "Товар " + n,
    unit,
    minimum: r() < 0.5 ? q(int(0, 10)) : 0,
    maximum: r() < 0.3 ? q(int(10, 80)) : 0,
    safety: r() < 0.4 ? q(int(0, 8)) : 0,
    pack: r() < 0.3 ? q(int(1, 6)) : 0,
    cost: r() < 0.9 ? int(100, 40_000) : 0,
    onHand: q(int(0, 60)),
    reserved: r() < 0.3 ? q(int(0, 20)) : 0,
    incoming: r() < 0.2 ? q(int(0, 20)) : 0,
    expected: r() < 0.2 ? q(int(0, 20)) : 0,
    sold: r() < 0.8 ? q(int(0, 120)) : 0,
    offers,
  };
}

describe("заказ поставщикам: свойства расчёта", () => {
  const params = { windowDays: 30, coverDays: 14, defaultLeadDays: 7, supplierChoice: "primary" as const };

  it("количество кратно упаковке и не меньше потребности; сумма точна до копейки", () => {
    const r = rng(2026);
    let lines = 0;
    for (let i = 0; i < 2000; i++) {
      const item = randomItem(r, i);
      const choice = r() < 0.5 ? "primary" : "cheapest";
      const line = reorderLine(item, { ...params, supplierChoice: choice });
      const position = item.onHand - item.reserved + item.incoming + item.expected;
      if (!line) continue;
      lines++;
      expect(line.position).toBe(position);
      expect(position).toBeLessThanOrEqual(line.rop);
      expect(line.target).toBeGreaterThan(position);
      expect(line.need).toBe(line.target - position);
      const pack = line.pack;
      const step = item.unit === "pcs" ? (pack > 0 ? lcm(pack, 1000) : 1000) : pack || 1;
      expect(line.qty % step === 0 || step === 1).toBe(true);
      expect(line.qty).toBeGreaterThanOrEqual(line.need);
      if (line.moq > 0) expect(line.qty).toBeGreaterThanOrEqual(line.moq);
      if (item.unit === "pcs") expect(line.qty % 1000).toBe(0);
      expect(line.amount).toBe(mulDiv(line.price, line.qty, 1000));
      expect(position + line.qty).toBeGreaterThanOrEqual(line.target);
      // лишнего не заказываем: превышение над потребностью меньше одного шага, если минимальная партия не подняла количество
      if (!line.warnings.includes("moqRaised")) expect(line.qty - line.need).toBeLessThan(step === 1 ? 1 : step);
    }
    expect(lines).toBeGreaterThan(300);
  });

  it("при положении выше точки заказа заказа нет", () => {
    const r = rng(77);
    for (let i = 0; i < 1000; i++) {
      const item = randomItem(r, i);
      const line = reorderLine(item, params);
      const position = item.onHand - item.reserved + item.incoming + item.expected;
      if (line === null) {
        // либо положение выше точки заказа, либо цель не выше положения
        const offer = item.offers.find((o) => o.primary) ?? item.offers[0];
        const lead = offer?.leadDays || params.defaultLeadDays;
        const sold = Math.max(item.sold, 0);
        const demand = (days: number) => Math.ceil((sold * days) / params.windowDays);
        const rop = Math.max(demand(lead) + item.safety, item.minimum);
        const target = item.maximum > 0 ? Math.max(item.maximum, rop) : rop + demand(params.coverDays);
        expect(position > rop || target <= position).toBe(true);
      }
    }
  });

  it("бюджет не превышается; строки без поставщика бюджет не расходуют; результат стабилен", () => {
    const r = rng(99);
    for (let round = 0; round < 200; round++) {
      const items = Array.from({ length: 30 }, (_, i) => randomItem(r, i));
      const budget = Math.floor(r() * 400_000);
      const withBudget = planReorder(items, { ...params, budget });
      const again = planReorder(items, { ...params, budget });
      expect(JSON.stringify(again)).toBe(JSON.stringify(withBudget));
      const spent = withBudget.filter((l) => l.supplier !== null).reduce((sum, l) => sum + l.amount, 0);
      expect(spent).toBeLessThanOrEqual(budget);
      for (const line of withBudget) {
        if (line.warnings.includes("budgetSkipped")) expect([line.qty, line.amount]).toEqual([0, 0]);
        if (line.qty > 0 && line.moq > 0) expect(line.qty).toBeGreaterThanOrEqual(line.moq);
        expect(line.amount).toBe(mulDiv(line.price, line.qty, 1000));
      }
      // без бюджета те же строки заказаны полностью
      const full = planReorder(items, params);
      expect(full.map((l) => l.product).sort()).toEqual(withBudget.map((l) => l.product).sort());
    }
  });

  it("порядок срочности: сначала нет в наличии, затем меньшее покрытие в днях", () => {
    const r = rng(5);
    for (let round = 0; round < 100; round++) {
      const items = Array.from({ length: 40 }, (_, i) => randomItem(r, i));
      const lines = planReorder(items, params);
      for (let i = 1; i < lines.length; i++) {
        const a = lines[i - 1];
        const b = lines[i];
        if (a.reason !== "outOfStock") expect(b.reason).not.toBe("outOfStock");
        else if (b.reason !== "outOfStock") continue;
        else continue;
        const ca = a.daysCover ?? Infinity;
        const cb = b.daysCover ?? Infinity;
        expect(ca).toBeLessThanOrEqual(cb);
      }
    }
  });
});
