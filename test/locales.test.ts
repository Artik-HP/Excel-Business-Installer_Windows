import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ru, uk, en, dictionaries, type Key } from "../src/renderer/i18n";

// Строки, которые одинаковы во всех языках (названия форматов, бренд, символы).
const sameEverywhere = new Set<string>([
  "excel",
  "none",
  "cp1251",
  "anTabAbc",
  "docPdfShort",
  // названия сервисов
  "wfChannel_telegram",
  "igSys_cloud",
  "auPin",
]);
// Слова, которые по-русски и по-украински пишутся одинаково (проверено вручную).
const sameInUkrainian = new Set<string>([
  // Торговые таблицы: одинаковое написание проверено в обоих словарях.
  "tradeReason", "tradeTypeText", "tradeTypeNumber", "tf_sku", "tf_store",
  "tf_reserve", "c_numberZero", "c_textZero",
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
  // закупки
  "poColStock",
  "poNumber",
  "poRecResult",
  // прайс-листы (слова и числа совпадают по-русски и по-украински)
  "plRate",
  "plCode",
  "plNew",
  "plStatus_duplicate",
  "plRateCurrency",
  "plRateDay",
  "plRateValue",
  "plScope",
  "plScope_product",
  "plRound_5",
  "plRound_10",
  "plFile",
  // аналитика и конструктор отчётов (слова и сокращения совпадают по-русски и по-украински)
  "anBasis",
  "anMargin",
  "anTo",
  "anWd1",
  "anWd2",
  "anWd3",
  "anWd4",
  "anWd5",
  "anWd6",
  "rbDim_brand",
  "rbDim_day",
  "rbDim_product",
  "rbDim_sku",
  "rbDim_status",
  "rbDim_store",
  "rbFltStore",
  "rbFltTo",
  "rbM_margin",
  "rbOrder",
  // документы (слова и обозначения совпадают по-русски и по-украински)
  "docTabJournal",
  "docKind",
  "docK_priceList",
  "docPickDocument",
  "docStore",
  "docLayout_roll_58x40",
  "docLayout_roll_40x30",
  "docCode_qr",
  "docTo",
  "docJournalFilter",
  "docNumber",
  "docTitle",
  "docDate",
  "docStatus",
  "docPhone",
  "docSite",
  "docBank",
  "docLogo",
  // автоматизация (слова совпадают по-русски и по-украински)
  "wfTabRuns",
  "wfFolder",
  "wfWhat_priceList",
  "wfFormat",
  "wfStore",
  "wfRunFile",
  "wfLogStatus",
  "wfLog_retry",
  "wfSeconds",
  // интеграции (слова совпадают по-русски и по-украински)
  "wfChannel_webhook",
  "igWebhook",
  "igTokenTelegram",
  "igSystem",
  // умные перемещения (слова совпадают по-русски и по-украински; проверено вручную)
  "smBack",
  "smStrategyKind",
  "smSplitRule",
  "smDir",
  "smStoreBefore",
  "smSkipReason",
  "smColDate",
  "smColOrigin",
  "smColStatus",
  "smOrigin_manual",
  "smOrigin_text",
  "smRole_store",
  "smRole_sku",
  "smRole_reserve",
  "smRole_maximum",
  "smRole_pack",
  "scReserved",
  "scSold",
  // помощник
  "asPlan",
  "asStepFile",
  "asWorkspaceResult", // «Результат» — одинаковое слово в обоих языках.
  // вход и роли
  "auBack",
  "auRole",
  "auRole_manager",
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
  it("registers every locale module file in the dictionaries", async () => {
    // Каждый файл src/renderer/locales/<модуль>.ts с объектом { ru, uk, en } обязан попасть в словари:
    // забытая строка в index.ts иначе проходила бы незамеченной до открытия экрана.
    const dir = path.resolve("src/renderer/locales");
    const files = fs
      .readdirSync(dir)
      .filter(
        (f) => f.endsWith(".ts") && !["index.ts", "base-en.ts"].includes(f),
      );
    expect(files.length).toBeGreaterThan(3);
    for (const file of files) {
      const mod = (await import(path.join(dir, file))) as Record<
        string,
        {
          ru?: Record<string, string>;
          uk?: Record<string, string>;
          en?: Record<string, string>;
        }
      >;
      const parts = Object.values(mod).filter((v) => v && v.ru && v.uk && v.en);
      expect(parts.length, file).toBeGreaterThan(0);
      for (const part of parts)
        for (const lang of ["ru", "uk", "en"] as const)
          for (const key of Object.keys(part[lang]!))
            expect(
              dictionaries[lang],
              `${file}: ${lang}.${key}`,
            ).toHaveProperty(key);
    }
  });
  it("English strings contain no Cyrillic letters", () => {
    const bad = keys.filter((key) => /[А-Яа-яЁёІіЇїЄє]/.test(en[key]));
    expect(bad).toEqual([]);
  });
});
