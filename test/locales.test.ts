import { describe, it, expect } from "vitest";
import { ru, uk, en, dictionaries, type Key } from "../src/renderer/i18n";

// Строки, которые одинаковы во всех языках (названия форматов, бренд, символы).
const sameEverywhere = new Set<string>(["excel", "none", "cp1251"]);
// Слова, которые по-русски и по-украински пишутся одинаково (проверено вручную).
const sameInUkrainian = new Set<string>([
  "barcode",
  "sku",
  "brand",
  "store",
  "date",
  "status",
  "pcs",
  "kg",
  "l",
  "post",
  "result",
  "catalog",
  "template",
  "previous",
  "theme",
  "fileFormat",
  "utf8",
  // конструктор переноса и инструменты данных (слова совпадают по-русски и по-украински)
  "dtResult",
  "dtAfter",
  "op_toNumber",
  "op_toDate",
  "f_mode",
  "f_format",
  "f_width",
  "f_char",
  "f_to",
  "f_direction",
  "f_kind",
  "f_rule",
  "o_number",
  "o_date",
  "o_text",
  "tfAddKey",
  "tfFromConstant",
  "tfType",
  "tfSkipped",
  "tfSkippedTab",
  "tfKind_skip",
  "tfFile",
  "tfLog",
  // резервы, карточки товара/точки/поставщика (слова совпадают по-русски и по-украински)
  "stAvailable",
  "stDocument",
  "stKindLabel",
  "stKindStore",
  "stKindWarehouse",
  "stPhone",
]);

describe("Localisation", () => {
  const keys = Object.keys(ru) as Key[];
  it("has the same keys in every language and no empty strings", () => {
    for (const lang of ["ru", "uk", "en"] as const) {
      expect(Object.keys(dictionaries[lang]).sort()).toEqual([...keys].sort());
      for (const key of keys)
        expect(dictionaries[lang][key].trim(), `${lang}.${key}`).not.toBe("");
    }
  });
  it.each([
    ["uk", uk, sameInUkrainian],
    ["en", en, new Set<string>()],
  ] as const)(
    "%s is really translated (no silent fallback to Russian)",
    (_lang, dict, allowed) => {
      const untranslated = keys.filter(
        (key) =>
          dict[key] === ru[key] &&
          !sameEverywhere.has(key) &&
          !allowed.has(key),
      );
      expect(untranslated).toEqual([]);
    },
  );
  it("English strings contain no Cyrillic letters", () => {
    const bad = keys.filter((key) => /[А-Яа-яЁёІіЇїЄє]/.test(en[key]));
    expect(bad).toEqual([]);
  });
});
