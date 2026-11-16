import { describe, expect, it } from "vitest";
import { stripIpcErrorPrefix } from "../src/shared/ipc-error";
import { errorText } from "../src/renderer/ui";

// Проход 2, 19.10.2026 (N-10): Electron добавляет к тексту ошибки обработчика «Error invoking remote method 'storeflow:call': Error: »,
// и баннер показывал пользователю «Ошибка: Error invoking remote method … Артикул (SKU) уже существует». Убирается ровно приставка.
describe("stripIpcErrorPrefix", () => {
  it("убирает приставку Electron и следующий за ней «Error: »", () => {
    expect(stripIpcErrorPrefix("Error invoking remote method 'storeflow:call': Error: Артикул (SKU) уже существует")).toBe("Артикул (SKU) уже существует");
    expect(stripIpcErrorPrefix("Error invoking remote method 'storeflow:call': Error: Проверьте заполнение полей: sku, name, cost")).toBe(
      "Проверьте заполнение полей: sku, name, cost",
    );
  });

  it("убирает приставку и без «Error: » (обработчик выбросил не Error)", () => {
    expect(stripIpcErrorPrefix("Error invoking remote method 'storeflow:call': просто строка")).toBe("просто строка");
  });

  it("не трогает имя другого вида ошибки: оно честно показывает, что это не наш понятный текст", () => {
    expect(stripIpcErrorPrefix("Error invoking remote method 'storeflow:call': TypeError: x is not a function")).toBe("TypeError: x is not a function");
  });

  it("текст без приставки не меняется, в том числе начинающийся с «Error: » и содержащий приставку не в начале", () => {
    for (const text of [
      "Рабочий процесс остановлен. Перезапустите StoreFlow.",
      "Error: что-то",
      "Ошибка: Error invoking remote method 'a': Error: b",
      "",
    ])
      expect(stripIpcErrorPrefix(text)).toBe(text);
  });

  it("многострочный текст сохраняется целиком, пустой остаток даёт пустую строку", () => {
    expect(stripIpcErrorPrefix("Error invoking remote method 'storeflow:call': Error: строка 1\nстрока 2\n\nстрока 4")).toBe("строка 1\nстрока 2\n\nстрока 4");
    expect(stripIpcErrorPrefix("Error invoking remote method 'storeflow:call': Error: ")).toBe("");
  });

  it("снимает один уровень приставки", () => {
    expect(stripIpcErrorPrefix("Error invoking remote method 'a': Error: Error invoking remote method 'b': Error: x")).toBe(
      "Error invoking remote method 'b': Error: x",
    );
  });
});

// errorText — то, чем окно превращает любую пойманную ошибку в подпись: без приставки Electron и без «Error: » от String(e).
describe("errorText", () => {
  it("текст Error без названия вида ошибки и без приставки Electron", () => {
    expect(errorText(new Error("Артикул (SKU) уже существует"))).toBe("Артикул (SKU) уже существует");
    expect(errorText(new Error("Error invoking remote method 'storeflow:call': Error: Недопустимая операция"))).toBe("Недопустимая операция");
  });
  it("не Error: строка и произвольное значение", () => {
    expect(errorText("уже строка")).toBe("уже строка");
    expect(errorText(42)).toBe("42");
    expect(errorText(null)).toBe("null");
  });
});
