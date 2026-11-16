import { describe, it, expect } from "vitest";
import { intentSchema, type Intent } from "../src/shared/assistant";
import { parseIntent, type ParseContext } from "../src/core/assistant/parser";
import {
  findDuration,
  findNumber,
  matchName,
  normalize,
  parsePeriod,
  readNumber,
  tokenize,
} from "../src/core/assistant/words";

// 14 октября 2026 — среда.
const now = new Date(2026, 9, 14, 12);
const ctx: ParseContext = {
  now,
  stores: [
    { id: "00000000-0000-4000-8000-000000000001", name: "Центр" },
    { id: "00000000-0000-4000-8000-000000000002", name: "Склад Север" },
  ],
  suppliers: [
    { id: "00000000-0000-4000-8000-0000000000a1", name: "Альфа" },
    { id: "00000000-0000-4000-8000-0000000000a2", name: "Бета Опт" },
  ],
  categories: ["Чай", "Кофе", "Сладости"],
};
const parse = (text: string, over: Partial<ParseContext> = {}) =>
  parseIntent(text, { ...ctx, ...over });
const intent = (text: string) => parse(text).intent;

describe("Numbers and durations in words", () => {
  const num = (text: string) => findNumber(tokenize(text))?.value;
  it("reads digits and number words in three languages", () => {
    expect(num("60")).toBe(60);
    expect(num("пять")).toBe(5);
    expect(num("меньше пяти")).toBe(5);
    expect(num("двадцать пять штук")).toBe(25);
    expect(num("сто двадцать")).toBe(120);
    expect(num("двести")).toBe(200);
    expect(num("п'ять")).toBe(5);
    expect(num("дев'яносто")).toBe(90);
    expect(num("шістдесят")).toBe(60);
    expect(num("five")).toBe(5);
    expect(num("twenty five")).toBe(25);
    expect(num("two hundred")).toBe(200);
    expect(num("пять тысяч")).toBe(5000);
    expect(num("тысяча")).toBe(1000);
    expect(num("ничего")).toBeUndefined();
  });
  it("does not merge unrelated words into one number", () => {
    expect(readNumber(tokenize("пять два"), 0)).toEqual({ value: 5, length: 1 });
    expect(readNumber(tokenize("двадцать пять три"), 0)).toEqual({ value: 25, length: 2 });
  });
  it("turns «N units» into days", () => {
    const days = (text: string) => findDuration(tokenize(text))?.days;
    expect(days("не продавались 60 дней")).toBe(60);
    expect(days("на две недели")).toBe(14);
    expect(days("за 3 месяца")).toBe(90);
    expect(days("за месяц")).toBe(30);
    expect(days("за неделю")).toBe(7);
    expect(days("за год")).toBe(365);
    expect(days("двадцать пять дней")).toBe(25);
    expect(days("for two weeks")).toBe(14);
    expect(days("протягом двох тижнів")).toBe(14);
    expect(days("півроку")).toBe(182);
    expect(days("квартал")).toBe(90);
    expect(days("товаров недостаточно")).toBeUndefined();
    expect(days("без срока")).toBeUndefined();
  });
  it("understands periods of a report", () => {
    const period = (text: string) => {
      const p = parsePeriod(tokenize(text), now);
      return `${p.from}..${p.to}`;
    };
    expect(period("за сегодня")).toBe("2026-10-14..2026-10-14");
    expect(period("за вчера")).toBe("2026-10-13..2026-10-13");
    expect(period("за месяц")).toBe("2026-09-15..2026-10-14");
    expect(period("за последние 7 дней")).toBe("2026-10-08..2026-10-14");
    expect(period("за этот месяц")).toBe("2026-10-01..2026-10-14");
    expect(period("за прошлый месяц")).toBe("2026-09-01..2026-09-30");
    expect(period("last month")).toBe("2026-09-01..2026-09-30");
    expect(period("за цей рік")).toBe("2026-01-01..2026-10-14");
    expect(period("за минулий рік")).toBe("2025-01-01..2025-12-31");
    expect(period("this month")).toBe("2026-10-01..2026-10-14");
    expect(period("last 30 days")).toBe("2026-09-15..2026-10-14");
    expect(period("просто так")).toBe("2026-09-15..2026-10-14");
  });
  it("normalizes spelling variants", () => {
    expect(normalize("  Ёлка   П’ЯТЬ ")).toBe("елка пять");
    expect(tokenize("Excel-файл, 60 дней!")).toEqual(["excel", "файл", "60", "дней"]);
  });
});

describe("Names from the reference lists", () => {
  it("finds a name through case endings and prefers the longest", () => {
    expect(matchName(tokenize("в магазине Центре"), ctx.stores).item?.name).toBe("Центр");
    expect(matchName(tokenize("поставщику Альфе"), ctx.suppliers).item?.name).toBe("Альфа");
    expect(matchName(tokenize("на складе север"), ctx.stores).item?.name).toBe("Склад Север");
    expect(matchName(tokenize("нет таких"), ctx.stores).item).toBeNull();
  });
  it("refuses to guess between equally good matches", () => {
    const twins = [
      { id: "1", name: "Север" },
      { id: "2", name: "Север" },
    ];
    expect(matchName(tokenize("на севере"), twins)).toEqual({ item: null, ambiguous: true });
  });
  it("does not match a short word hidden inside another one", () => {
    expect(
      matchName(tokenize("альфабет"), [{ id: "1", name: "Альфа" }]).item,
    ).toBeNull();
  });
});

describe("The eight requests from the specification, word for word", () => {
  it("«Объедини эти пять Excel-файлов»", () => {
    expect(intent("Объедини эти пять Excel-файлов")).toEqual({ name: "mergeFiles", count: 5 });
  });
  it("«Покажи товары, которых осталось меньше пяти»", () => {
    expect(intent("Покажи товары, которых осталось меньше пяти")).toEqual({
      name: "lowStock",
      threshold: 5,
      inclusive: false,
      store: undefined,
    });
  });
  it("«Сравни два прайс-листа»", () => {
    expect(intent("Сравни два прайс-листа")).toEqual({ name: "comparePricelists" });
  });
  it("«Найди позиции, у которых выросла закупочная цена»", () => {
    expect(intent("Найди позиции, у которых выросла закупочная цена")).toEqual({
      name: "costIncrease",
      days: 30,
      supplier: undefined,
    });
  });
  it("«Рассчитай заказ поставщику на две недели»", () => {
    expect(intent("Рассчитай заказ поставщику на две недели")).toEqual({
      name: "reorder",
      coverDays: 14,
      store: undefined,
      supplier: undefined,
    });
  });
  it("«Построй отчёт по продажам за месяц»", () => {
    expect(intent("Построй отчёт по продажам за месяц")).toEqual({
      name: "salesReport",
      range: { from: "2026-09-15", to: "2026-10-14" },
      store: undefined,
    });
  });
  it("«Перенеси товары с определённой категорией в другую таблицу»", () => {
    expect(intent("Перенеси товары с определённой категорией в другую таблицу")).toEqual({
      name: "transferByCategory",
      category: undefined,
    });
  });
  it("«Создай Excel-файл с товарами, которые не продавались 60 дней»", () => {
    expect(intent("Создай Excel-файл с товарами, которые не продавались 60 дней")).toEqual({
      name: "deadStock",
      days: 60,
      store: undefined,
    });
  });
});

describe("Ukrainian and English phrasing", () => {
  const cases: [string, Partial<Intent> & { name: Intent["name"] }][] = [
    ["Об'єднай ці п'ять Excel-файлів", { name: "mergeFiles", count: 5 }],
    ["Покажи товари, яких залишилося менше п'яти", { name: "lowStock", threshold: 5, inclusive: false }],
    ["Порівняй два прайс-листи", { name: "comparePricelists" }],
    ["Знайди позиції, у яких зросла закупівельна ціна", { name: "costIncrease", days: 30 }],
    ["Розрахуй замовлення постачальнику на два тижні", { name: "reorder", coverDays: 14 }],
    ["Створи Excel-файл з товарами, які не продавалися 60 днів", { name: "deadStock", days: 60 }],
    ["Перенеси товари з певної категорії в іншу таблицю", { name: "transferByCategory" }],
    ["Show products with less than 5 left", { name: "lowStock", threshold: 5, inclusive: false }],
    ["Calculate a supplier order for two weeks", { name: "reorder", coverDays: 14 }],
    ["Build a sales report for the month", { name: "salesReport" }],
    ["Find items whose purchase price has increased", { name: "costIncrease", days: 30 }],
    ["Create an Excel file with products that did not sell for 60 days", { name: "deadStock", days: 60 }],
    ["Merge these five Excel files", { name: "mergeFiles", count: 5 }],
    ["Compare two price lists", { name: "comparePricelists" }],
    ["Move products of a category to another table", { name: "transferByCategory" }],
  ];
  it.each(cases)("%s", (text, expected) => {
    expect(intent(text)).toMatchObject(expected);
  });
});

describe("Other phrasings and parameters", () => {
  it("low stock: thresholds, inclusive limits and «at or below the minimum»", () => {
    expect(intent("Остатки меньше 10")).toMatchObject({ name: "lowStock", threshold: 10, inclusive: false });
    expect(intent("Остатки не больше трёх")).toMatchObject({ name: "lowStock", threshold: 3, inclusive: true });
    expect(intent("Остатки до 5")).toMatchObject({ name: "lowStock", threshold: 5, inclusive: true });
    expect(intent("остатки <= 2")).toMatchObject({ name: "lowStock", threshold: 2, inclusive: true });
    expect(intent("Что заканчивается")).toMatchObject({ name: "lowStock", threshold: null, inclusive: true });
    expect(intent("Какие товары с низким остатком?")).toMatchObject({ name: "lowStock", threshold: null });
    expect(intent("Which products are running low?")).toMatchObject({ name: "lowStock", threshold: null });
    expect(intent("stock below twenty")).toMatchObject({ name: "lowStock", threshold: 20 });
  });
  it("recognises a store by name and tells when it is ambiguous", () => {
    expect(intent("Остатки меньше 5 в магазине Центр")).toMatchObject({
      name: "lowStock",
      store: ctx.stores[0].id,
    });
    const ambiguous = parse("остатки меньше 5 на севере", {
      stores: [
        { id: "00000000-0000-4000-8000-000000000003", name: "Север" },
        { id: "00000000-0000-4000-8000-000000000004", name: "Север" },
      ],
    });
    expect(ambiguous.intent).toMatchObject({ name: "lowStock", store: undefined });
    expect(ambiguous.notes).toEqual([{ kind: "storeAmbiguous" }]);
  });
  it("dead stock: default period, weeks and months", () => {
    expect(intent("Неликвид")).toMatchObject({ name: "deadStock", days: 90 });
    expect(intent("Товары без продаж за 3 месяца")).toMatchObject({ days: 90 });
    expect(intent("Что не продавалось две недели")).toMatchObject({ days: 14 });
  });
  it("clamps an absurd period and says so", () => {
    const r = parse("Товары, которые не продавались 99999 дней");
    expect(r.intent).toMatchObject({ name: "deadStock", days: 3650 });
    expect(r.notes).toEqual([{ kind: "daysClamped", days: 3650 }]);
  });
  it("reorder: a supplier and a store from the lists, default cover", () => {
    expect(intent("Рассчитай заказ поставщику Альфе")).toMatchObject({
      name: "reorder",
      coverDays: 14,
      supplier: ctx.suppliers[0].id,
    });
    expect(intent("Что заказать на месяц в магазин Центр")).toMatchObject({
      name: "reorder",
      coverDays: 30,
      store: ctx.stores[0].id,
    });
    expect(intent("Prepare an order for 10 days")).toMatchObject({ name: "reorder", coverDays: 10 });
  });
  it("cost increase: a period and a supplier", () => {
    expect(intent("У каких товаров выросла себестоимость за неделю")).toMatchObject({
      name: "costIncrease",
      days: 7,
    });
    expect(intent("Подорожала закупка у Бета Опт за 3 месяца")).toMatchObject({
      name: "costIncrease",
      days: 90,
      supplier: ctx.suppliers[1].id,
    });
  });
  it("top products: count, metric and period", () => {
    expect(intent("Топ 5 товаров по прибыли за месяц")).toMatchObject({
      name: "topProducts",
      limit: 5,
      metric: "profit",
    });
    expect(intent("Лучшие товары по количеству")).toMatchObject({
      name: "topProducts",
      limit: 10,
      metric: "qty",
    });
    expect(intent("Top 20 products this month")).toMatchObject({
      name: "topProducts",
      limit: 20,
      metric: "revenue",
      range: { from: "2026-10-01", to: "2026-10-14" },
    });
  });
  it("sales report periods", () => {
    expect(intent("Продажи за прошлый месяц")).toMatchObject({
      name: "salesReport",
      range: { from: "2026-09-01", to: "2026-09-30" },
    });
    expect(intent("Выручка за вчера")).toMatchObject({
      name: "salesReport",
      range: { from: "2026-10-13", to: "2026-10-13" },
    });
    expect(intent("Покажи продажи")).toMatchObject({ name: "salesReport" });
  });
  it("stock value and summary", () => {
    expect(intent("Сколько стоит склад")).toMatchObject({ name: "stockValue" });
    expect(intent("Сколько стоят остатки на складе")).toMatchObject({ name: "stockValue" });
    expect(intent("How much is my stock worth")).toMatchObject({ name: "stockValue" });
    expect(intent("Сводка за неделю")).toMatchObject({
      name: "summary",
      range: { from: "2026-10-08", to: "2026-10-14" },
    });
    expect(intent("Как дела")).toMatchObject({ name: "summary" });
  });
  it("transfer by category takes a quoted or a known category", () => {
    expect(intent("Перенеси товары категории «Чай» в другую таблицу")).toEqual({
      name: "transferByCategory",
      category: "Чай",
    });
    expect(intent("Скопируй товары Кофе в таблицу")).toMatchObject({
      name: "transferByCategory",
      category: "Кофе",
    });
  });
  it("a question about counts of orders is not a request to calculate an order", () => {
    expect(intent("Сколько заказов было")).toBeNull();
  });
  it("does not recognise nonsense, empty text and unrelated requests", () => {
    for (const text of ["", "   ", "???", "привет", "Расскажи анекдот", "asdf qwer", "12345"])
      expect(intent(text), text).toBeNull();
  });
});

describe("Every recognised intent passes the schema", () => {
  const texts = [
    "Объедини эти пять Excel-файлов",
    "Покажи товары, которых осталось меньше пяти",
    "Сравни два прайс-листа",
    "Найди позиции, у которых выросла закупочная цена",
    "Рассчитай заказ поставщику на две недели",
    "Построй отчёт по продажам за месяц",
    "Перенеси товары с определённой категорией в другую таблицу",
    "Создай Excel-файл с товарами, которые не продавались 60 дней",
    "Топ 5 товаров по прибыли",
    "Сколько стоит склад",
    "Сводка за неделю",
    "Что заканчивается",
  ];
  it.each(texts)("%s", (text) => {
    const found = intent(text);
    expect(found).not.toBeNull();
    expect(intentSchema.safeParse(found).success).toBe(true);
  });
  it("is deterministic and ignores control characters and huge numbers", () => {
    expect(intent("Остатки\u0000 меньше\u0007 5")).toMatchObject({ name: "lowStock", threshold: 5 });
    // число вне допустимых границ не пройдёт схему: решает проверка, а не разбор
    const big = intent("Остатки меньше 99999999");
    expect(big && intentSchema.safeParse(big).success).toBe(false);
    expect(JSON.stringify(intent("остатки меньше 7"))).toBe(
      JSON.stringify(intent("остатки меньше 7")),
    );
  });
});
