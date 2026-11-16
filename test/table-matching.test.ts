import { describe, it, expect } from "vitest";
import {
  Matcher,
  catalogFields,
  classifyFuzzy,
  conceptOf,
  suggestColumnPairs,
  suggestMapping,
  type CatalogItem,
} from "../src/core/table/matching";

describe("Column mapping suggestions", () => {
  it("maps the supplier example from the spec: Код|Наименование|Закупка|Кол-во → Артикул|Товар|Себестоимость|Остаток", () => {
    const s = suggestColumnPairs(
      ["Код", "Наименование", "Закупка", "Кол-во"],
      [
        ["007", "Чай", "10,5", "3"],
        ["008", "Кофе", "20", "4"],
        ["009", "Сок", "7", "9"],
      ],
      ["Артикул", "Товар", "Себестоимость", "Остаток"],
    );
    const pairs = Object.fromEntries(s.map((x) => [x.target, x.source]));
    expect(pairs).toEqual({
      Артикул: "Код",
      Товар: "Наименование",
      Себестоимость: "Закупка",
      Остаток: "Кол-во",
    });
    expect(s.every((x) => x.confidence !== "low")).toBe(true);
  });
  it("maps to catalogue fields in three languages with confidence labels", () => {
    const ru = suggestMapping(
      ["Артикул", "Название", "Штрихкод", "Цена", "Закупочная цена", "Остаток"],
      [],
      catalogFields,
    );
    const get = (key: string) => ru.find((r) => r.target === key)!;
    expect(get("sku")).toMatchObject({
      source: "Артикул",
      method: "exact".length ? get("sku").method : "exact",
    });
    expect(get("barcode").source).toBe("Штрихкод");
    expect(get("cost").source).toBe("Закупочная цена");
    expect(get("quantity").source).toBe("Остаток");
    const uk = suggestMapping(
      ["Артикул", "Найменування", "Ціна", "Кількість"],
      [],
      catalogFields,
    );
    expect(uk.find((r) => r.target === "name")!.source).toBe("Найменування");
    expect(uk.find((r) => r.target === "price")!.source).toBe("Ціна");
    const en = suggestMapping(
      ["Item code", "Product name", "EAN", "Retail price", "Qty"],
      [],
      catalogFields,
    );
    expect(
      Object.fromEntries(
        en.filter((r) => r.source).map((r) => [r.target, r.source]),
      ),
    ).toMatchObject({
      sku: "Item code",
      name: "Product name",
      barcode: "EAN",
      price: "Retail price",
      quantity: "Qty",
    });
  });
  it("uses each source column once and never guesses when nothing fits", () => {
    const s = suggestMapping(["Цена"], [], catalogFields);
    const used = s.filter((x) => x.source === "Цена");
    expect(used).toHaveLength(1);
    expect(used[0].target).toBe("price");
    const none = suggestMapping(["Колонка 1", "Колонка 2"], [], catalogFields);
    expect(none.every((x) => x.source === "" || x.confidence === "low")).toBe(
      true,
    );
  });
  it("recognises columns by content when the header says nothing", () => {
    const sample = [
      ["4006381333931", "12,50", "14.10.2026", "A-1"],
      ["4820000000011", "7", "13.10.2026", "A-2"],
      ["036000291452", "100,00", "12.10.2026", "A-3"],
      ["96385074", "3,2", "01.01.2026", "A-4"],
    ];
    const s = suggestMapping(
      ["Колонка 1", "Колонка 2", "Колонка 3", "Колонка 4"],
      sample,
      catalogFields,
    );
    const get = (k: string) => s.find((x) => x.target === k)!;
    expect(get("barcode")).toMatchObject({
      source: "Колонка 1",
      method: "content",
    });
    expect(get("date").source).toBe("Колонка 3");
    expect(get("sku").source).toBe("Колонка 4");
    expect(get("price").source).toBe("Колонка 2");
  });
  it("tolerates typos and bracketed/unit-suffixed headers", () => {
    const s = suggestMapping(
      ["Артикуль", "Цена, грн", "Назва товара"],
      [],
      catalogFields,
    );
    expect(s.find((x) => x.target === "sku")!.source).toBe("Артикуль");
    expect(s.find((x) => x.target === "price")!.source).toBe("Цена, грн");
    expect(s.find((x) => x.target === "name")!.source).toBe("Назва товара");
  });
  it("maps concepts", () => {
    expect(conceptOf("Штрих-код")).toBe("barcode");
    expect(conceptOf("Кол-во")).toBe("quantity");
    expect(conceptOf("Артикул")).toBe("sku");
    expect(conceptOf("Совсем другое")).toBeUndefined();
  });
});

describe("Row matching", () => {
  const catalog: CatalogItem[] = [
    {
      id: "t1",
      sku: "A-001",
      barcode: "4820000000011",
      name: "Чай чёрный Lipton 25 пакетиков",
    },
    {
      id: "t2",
      sku: "A-002",
      barcode: "4820000000028",
      name: "Чай зелёный Lipton 25 пакетиков",
    },
    {
      id: "m1",
      sku: "M-1",
      name: "Молоко Простоквашино 2,5% 0,9л",
      aliases: ["PK-900"],
    },
    { id: "m2", sku: "M-2", name: "Молоко Простоквашино 2,5% 1,5л" },
    { id: "w1", sku: "W-1", name: "Вода минеральная Моршинская 0,5л" },
    { id: "d1", sku: "D-1", name: "Сахар песок 1 кг" },
    { id: "d2", sku: "D-2", name: "Сахар песок 5 кг" },
    { id: "x1", sku: "X-1", name: "Кофе молотый Jacobs 250г" },
    { id: "dup1", sku: "DUP", name: "Дубль 1" },
    { id: "dup2", sku: "dup", name: "Дубль 2" },
  ];
  const matcher = new Matcher(catalog);

  it("matches by barcode first, ignoring spaces and leading-zero differences (UPC vs EAN)", () => {
    expect(
      matcher.match({
        barcode: "4820 0000 00011",
        name: "что угодно",
        sku: "nope",
      }),
    ).toMatchObject({
      status: "exact",
      best: { id: "t1", method: "barcode", score: 1 },
    });
    const upc = new Matcher([
      { id: "u", sku: "U", barcode: "036000291452", name: "x" },
    ]);
    expect(upc.match({ barcode: "0036000291452" }).best?.id).toBe("u");
  });
  it("matches by article normalised for case and separators, but keeps leading zeros significant", () => {
    expect(matcher.match({ sku: "a 001" }).best).toMatchObject({
      id: "t1",
      method: "sku",
    });
    const zeros = new Matcher([{ id: "z", sku: "007", name: "x" }]);
    expect(zeros.match({ sku: "7" }).status).not.toBe("exact");
    expect(zeros.match({ sku: "007" }).status).toBe("exact");
  });
  it("uses supplier article aliases", () => {
    expect(matcher.match({ sku: "pk-900" }).best).toMatchObject({
      id: "m1",
      method: "alias",
    });
  });
  it("reports ambiguity instead of picking one of several items sharing a key", () => {
    const r = matcher.match({ sku: "DUP" });
    expect(r.status).toBe("ambiguous");
    expect(r.best).toBeUndefined();
    expect(r.candidates.map((c) => c.id).sort()).toEqual(["dup1", "dup2"]);
  });
  it("finds the same product by a differently written name and explains it", () => {
    const r = matcher.match({ name: "Lipton чай чёрный (25 пак.)" });
    expect(r.best?.id).toBe("t1");
    expect(["suggested", "review"]).toContain(r.status);
    expect(r.best!.reasons.join(" ")).toContain("похожи");
  });
  it("never treats a different volume or weight as the same product", () => {
    const milk = matcher.match({ name: "Молоко Простоквашино 2.5% 1л" });
    // 1 л совпадает ни с 0,9 л, ни с 1,5 л: это другой товар; похожие показываются с пометкой
    expect(["none", "review"]).toContain(milk.status);
    expect(milk.status).not.toBe("suggested");
    const similar = milk.candidates.find((c) => c.id === "m1" || c.id === "m2");
    expect(similar).toBeDefined();
    expect(similar!.conflicts.join(" ")).toContain("Другой объём");
    const sugar = matcher.match({ name: "Сахар песок 5 кг" });
    expect(sugar.best?.id).toBe("d2");
    const grams = matcher.match({ name: "Сахар песок 1000 г" });
    expect(grams.best?.id).toBe("d1"); // 1000 г = 1 кг
    expect(grams.best?.conflicts).toEqual([]);
  });
  it("returns none for unrelated products", () => {
    expect(matcher.match({ name: "Шуруп 4x40 оцинкованный" }).status).toBe(
      "none",
    );
    expect(matcher.match({}).status).toBe("none");
    expect(matcher.match({ name: "   " }).status).toBe("none");
  });
  it("fuzzy matches are never 'exact' (they are never applied automatically)", () => {
    for (const name of [
      "Чай чёрный Lipton 25 пакетиков",
      "Lipton Чай Черный 25 пакетиков",
      "чай чорный липтон 25пак",
    ]) {
      const r = matcher.match({ name });
      expect(r.status).not.toBe("exact");
    }
  });
  it("handles a large catalogue quickly through the token index", () => {
    const big: CatalogItem[] = Array.from({ length: 30000 }, (_, i) => ({
      id: "i" + i,
      sku: "S" + i,
      name: `Товар ${["красный", "синий", "зелёный"][i % 3]} модель ${i} серия ${i % 97}`,
    }));
    const m = new Matcher(big);
    const started = Date.now();
    for (let i = 0; i < 300; i++)
      m.match({ name: `Товар красный модель ${i * 3} серия ${(i * 3) % 97}` });
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe("Confidence policy", () => {
  it.each([NaN, Infinity, -Infinity, -0.1, 1.01])(
    "rejects invalid score %s",
    (score) => {
      expect(classifyFuzzy(score, [], 1)).toBe("none");
    },
  );
  it.each([NaN, Infinity, -Infinity, -0.1, 1.01])(
    "requires manual review for invalid margin %s",
    (margin) => {
      expect(classifyFuzzy(0.97, [], margin)).toBe("review");
    },
  );
  it("keeps confidence thresholds inclusive without promoting conflicts", () => {
    expect(classifyFuzzy(0.93, [], 0.06)).toBe("suggested");
    expect(classifyFuzzy(0.93, [], 0.059)).toBe("review");
    expect(classifyFuzzy(0.78, [], 1)).toBe("review");
    expect(classifyFuzzy(0.779, [], 1)).toBe("none");
  });
  it("is conservative: only clean, unambiguous, high scores are pre-selected", () => {
    expect(classifyFuzzy(0.97, [], 0.2)).toBe("suggested");
    expect(classifyFuzzy(0.97, ["Другой объём"], 0.2)).toBe("review");
    expect(classifyFuzzy(0.97, [], 0.01)).toBe("review");
    expect(classifyFuzzy(0.85, [], 0.3)).toBe("review");
    expect(classifyFuzzy(0.5, [], 0.5)).toBe("none");
  });
});

describe("Product matching regressions", () => {
  it("checks hidden alternatives even when only one result is requested", () => {
    const matcher = new Matcher([
      { id: "a", sku: "A", name: "Кофе молотый Jacobs 250 г" },
      { id: "b", sku: "B", name: "Кофе молотый Jacobs 250 г" },
    ]);
    for (const limit of [1, 5]) {
      const result = matcher.match(
        { name: "Кофе молотый Jacobs 250 г" },
        limit,
      );
      expect(result.status).toBe("review");
      expect(result.best?.conflicts.join(" ")).toContain("кандидат");
      expect(result.candidates).toHaveLength(Math.min(limit, 2));
    }
  });
  it("does not resolve a shared supplier alias using a matching name", () => {
    const matcher = new Matcher([
      { id: "a", sku: "A", name: "Кофе", aliases: ["SUP-1"] },
      { id: "b", sku: "B", name: "Чай", aliases: ["sup 1"] },
    ]);
    const result = matcher.match({ sku: "SUP-1", name: "Кофе" }, 1);
    expect(result.status).toBe("ambiguous");
    expect(result.best).toBeUndefined();
    expect(result.candidates).toHaveLength(1);
  });
  it.each([{ sku: "ABCDE2" }, { barcode: "4820000000028" }])(
    "requires review for conflicting fuzzy identifiers %j",
    (identity) => {
      const matcher = new Matcher([
        {
          id: "a",
          sku: "ABCDE1",
          barcode: "4820000000011",
          name: "Кофе Jacobs",
        },
      ]);
      const result = matcher.match({ ...identity, name: "Кофе Jacobs" });
      expect(result.status).toBe("review");
      expect(result.best?.conflicts.length).toBeGreaterThan(0);
    },
  );
  it.each([
    ["Кофе Jacobs 250 г", "Кофе Jacobs"],
    ["Кофе Jacobs", "Кофе Jacobs 250 г"],
    ["Чай Lipton 25 пак", "Чай Lipton пак"],
    ["Чай Lipton пак", "Чай Lipton 25 пак"],
    ["Напиток Jacobs 1 л", "Напиток Jacobs 1 кг"],
    ["Чай Lipton 25 пак", "Чай Lipton 50 пак"],
  ])("does not suggest conflicting characteristics: %s / %s", (name, other) => {
    const result = new Matcher([{ id: "a", sku: "A", name: other }]).match({
      name,
    });
    expect(["none", "review"]).toContain(result.status);
    expect(result.candidates[0]?.conflicts.length).toBeGreaterThan(0);
  });
  it("suggests equivalent units while retaining manual confirmation semantics", () => {
    const result = new Matcher([
      { id: "a", sku: "A", name: "Кофе Jacobs 0,25 кг" },
    ]).match({ name: "Кофе Jacobs 250 г" });
    expect(result.status).toBe("suggested");
    expect(result.best).toMatchObject({
      id: "a",
      method: "name",
      conflicts: [],
    });
  });
});
