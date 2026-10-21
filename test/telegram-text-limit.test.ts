import { describe, expect, it } from "vitest";
import { TELEGRAM_TEXT_LIMIT, fitTelegramText, formatText } from "../src/core/integrations/providers";

// Проход 2, 19.10.2026 (N-11): исходящее сообщение Telegram и ответ на команду бота обрезались до 4 000 знаков молча, и получатель
// принимал неполный отчёт за полный. Теперь длинный текст заканчивается пометкой, а граница (ровно предел) проходит без изменений.
const NOTE = "…(сообщение сокращено)";

describe("длина сообщения Telegram", () => {
  it("текст до предела включительно не меняется", () => {
    expect(fitTelegramText("")).toBe("");
    expect(fitTelegramText("а".repeat(TELEGRAM_TEXT_LIMIT))).toBe("а".repeat(TELEGRAM_TEXT_LIMIT));
  });

  it("на один знак длиннее предела — укорочено с пометкой, итог не длиннее предела", () => {
    const text = "а".repeat(TELEGRAM_TEXT_LIMIT + 1);
    const cut = fitTelegramText(text);
    expect(cut.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(cut.endsWith(NOTE)).toBe(true);
    expect(cut.startsWith("а".repeat(100))).toBe(true);
    // начало сохранено без искажений: до пометки идут только исходные знаки
    expect(cut.slice(0, cut.length - NOTE.length - 1)).toBe("а".repeat(cut.length - NOTE.length - 1));
  });

  it("очень длинный отчёт тоже укорачивается с пометкой", () => {
    const cut = fitTelegramText("строка отчёта\n".repeat(5000));
    expect(cut.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(cut.endsWith(NOTE)).toBe(true);
  });

  it("пара суррогатов (эмодзи) на границе не разрывается", () => {
    // подбираем длину так, чтобы граница среза пришлась ровно между половинами эмодзи
    const boundary = TELEGRAM_TEXT_LIMIT - (NOTE.length + 1);
    for (const shift of [0, 1]) {
      const text = "а".repeat(boundary - 1 + shift) + "😀" + "б".repeat(50);
      const cut = fitTelegramText(text);
      for (let i = 0; i < cut.length; i++) {
        const code = cut.charCodeAt(i);
        const high = code >= 0xd800 && code <= 0xdbff;
        const low = code >= 0xdc00 && code <= 0xdfff;
        if (high) expect(cut.charCodeAt(i + 1) >= 0xdc00 && cut.charCodeAt(i + 1) <= 0xdfff, `одинокий верхний суррогат на ${i}`).toBe(true);
        if (low) expect(cut.charCodeAt(i - 1) >= 0xd800 && cut.charCodeAt(i - 1) <= 0xdbff, `одинокий нижний суррогат на ${i}`).toBe(true);
      }
      expect(cut.endsWith(NOTE)).toBe(true);
    }
  });

  it("formatText использует то же правило: заголовок сохраняется, длинное тело укорачивается с пометкой", () => {
    const message = { level: "warn" as const, title: "Низкие остатки", body: "позиция\n".repeat(2000) };
    const text = formatText(message);
    expect(text.startsWith("⚠️ Низкие остатки\nпозиция")).toBe(true);
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(text.endsWith(NOTE)).toBe(true);
    // короткое сообщение — без пометки
    expect(formatText({ level: "info", title: "Готово", body: "" })).toBe("ℹ️ Готово");
  });
});
