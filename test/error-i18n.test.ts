import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { ERROR_CATALOG } from "../src/shared/error-catalog";
import { localizeError } from "../src/shared/error-i18n";
import { humanizeFileError, humanizeDbError } from "../src/core/errors";

// Проход 3 (20.10.2026), замечание O7: сообщения ядра показывались по-русски при любом языке интерфейса.
// Теперь окно переводит их по каталогу. Здесь — полнота каталога (новое сообщение без перевода — красный тест)
// и правила перевода.
const require = createRequire(import.meta.url);
const { collectErrorMessages } = require("../scripts/error-messages.cjs") as {
  collectErrorMessages(): { message: string; file: string; line: number }[];
};

describe("каталог переводов сообщений ядра", () => {
  const keys = new Map(ERROR_CATALOG.map(([ru, uk, en]) => [ru, { uk, en }]));
  it("в каталоге есть каждое русское сообщение из new Error(...) в src/core, src/shared и main.ts", () => {
    const missing = [...new Set(collectErrorMessages().filter((m) => !keys.has(m.message)).map((m) => `${m.file}:${m.line} ${m.message}`))];
    // если тест красный: добавьте строки ["русский", "український", "English"] в src/shared/error-catalog.ts
    // (список печатает `node scripts/error-messages.cjs`)
    expect(missing).toEqual([]);
    expect(collectErrorMessages().length).toBeGreaterThan(500);
  });
  it("в перечне есть и тексты результатов интеграций ({ ok, message }), запроса к модели и собственных проверок схем", () => {
    const messages = new Set(collectErrorMessages().map((m) => m.message));
    for (const text of [
      "Сообщение отправлено в Telegram",
      "Telegram ответил ошибкой {0}",
      "Не указано имя модели",
      "Нужен адрес https:// (http:// допустим только для localhost)",
      "Для входящих команд нужен числовой ID разрешённого чата",
    ])
      expect(messages.has(text), text).toBe(true);
  });
  it("ключи не повторяются, переводы непустые, места подстановки те же", () => {
    expect(keys.size).toBe(ERROR_CATALOG.length);
    const holes = (s: string) => [...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(",");
    for (const [ru, uk, en] of ERROR_CATALOG) {
      expect(uk.trim(), ru).not.toBe("");
      expect(en.trim(), ru).not.toBe("");
      expect(holes(uk), ru).toBe(holes(ru));
      expect(holes(en), ru).toBe(holes(ru));
      // в английском переводе кириллица допустима только внутри «…» (подставляемые имена)
      expect(/[А-Яа-яЁё]/.test(en.replace(/«[^»]*»/g, "")), en).toBe(false);
    }
  });
});

describe("localizeError", () => {
  it("русский интерфейс получает исходный текст", () => {
    expect(localizeError("Товар не найден", "ru")).toBe("Товар не найден");
  });
  it("точное сообщение", () => {
    expect(localizeError("Товар не найден", "uk")).toBe("Товар не знайдено");
    expect(localizeError("Товар не найден", "en")).toBe("Product not found");
  });
  it("шаблон с подстановками, порядок мест в переводе может меняться", () => {
    expect(localizeError("Товар в резерве: Чай. Свободно 2, нужно 5", "en")).toBe("The product is reserved: Чай. Free 2, needed 5");
    expect(localizeError("Недостаточно товара: Кофе", "uk")).toBe("Недостатньо товару: Кофе");
  });
  it("вложенные сообщения переводятся целиком", () => {
    expect(localizeError("Шаг 2 («Текст → число»): Строка 5: Деление на ноль", "en")).toBe(
      "Step 2 («Текст → число»): Row 5: Division by zero",
    );
    expect(localizeError("Строка 12 («прайс.csv»): Не число: «abc»", "uk")).toBe("Рядок 12 («прайс.csv»): Не число: «abc»");
    expect(localizeError("Строка 12 («прайс.csv»): Не число: «abc»", "en")).toBe("Row 12 («прайс.csv»): Not a number: «abc»");
  });
  it("более точный шаблон важнее общего «Строка {0}: {1}»", () => {
    expect(localizeError("Строка 7: цена не разобрана, сопоставить нельзя", "en")).toBe("Row 7: the price was not recognized, it cannot be matched");
  });
  it("общий шаблон почти без текста («Не {0}: «{1}»») не узнаёт чужие сообщения", () => {
    expect(localizeError("Не удалось найти: «x»", "en")).toBe("Не удалось найти: «x»");
  });
  it("результат проверки интеграции и вложенный текст проверки схемы переводятся", () => {
    expect(localizeError("Сообщение отправлено в Telegram", "en")).toBe("The message was sent to Telegram");
    expect(localizeError("Telegram ответил ошибкой 502", "uk")).toBe("Telegram відповів помилкою 502");
    expect(
      localizeError("Проверьте заполнение полей: Нужен адрес https:// (http:// допустим только для localhost)", "en"),
    ).toBe("Check the fields: An https:// address is required (http:// is allowed only for localhost)");
    expect(localizeError("«Веб-хук» выключен: включите его в разделе «Интеграции»", "en")).toBe(
      "«Webhook» is turned off: turn it on in the Integrations section",
    );
  });
  it("отказ экспорта из-за функции новее выбранной версии (в том числе Microsoft 365) переводится", () => {
    expect(localizeError("Data!B2: TEXTBEFORE требует Microsoft 365, выбран Excel 2021", "en")).toBe(
      "Data!B2: TEXTBEFORE requires Microsoft 365, Excel 2021 is selected",
    );
    expect(localizeError("Data!C2: XLOOKUP требует Excel 2021+, выбран Excel 2019", "uk")).toBe(
      "Data!C2: XLOOKUP потребує Excel 2021+, вибрано Excel 2019",
    );
  });
  it("неизвестное сообщение показывается как есть", () => {
    expect(localizeError("Совершенно новое сообщение", "en")).toBe("Совершенно новое сообщение");
    expect(localizeError("", "en")).toBe("");
  });
  it("понятные ошибки файлов и базы (errors.ts) тоже переводятся", () => {
    const busy = humanizeFileError("EBUSY: resource busy or locked, open 'C:\\Users\\a\\Остатки.xlsx'");
    expect(busy).toContain("Остатки.xlsx");
    expect(localizeError(busy!, "en")).toBe(
      "The file «Остатки.xlsx» is in use by another program (for example, open in Excel). Close it there and try again — the data was not changed",
    );
    expect(localizeError(humanizeDbError("UNIQUE constraint failed: products.sku")!, "uk")).toBe("Артикул (SKU) уже існує");
  });
  it("двуязычные сообщения проверки формул: английскому интерфейсу — только английская часть", () => {
    expect(localizeError("Неполная формула / Incomplete formula", "en")).toBe("Incomplete formula");
    expect(localizeError("Неполная формула / Incomplete formula", "uk")).toBe("Неповна формула / Incomplete formula");
  });
});
