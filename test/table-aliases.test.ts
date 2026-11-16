import { describe, expect, it } from "vitest";
import { autoMapping } from "../src/core/table/aliases";
import { findHeaderRow } from "../src/core/table/sheet";

// Проход 2, 19.10.2026 (O7): английские заголовки распознаются при импорте. Это подсказка сопоставления: файлы выгрузок и их
// (русские) заголовки не меняются, а русские и украинские названия распознаются, как раньше.
describe("сопоставление столбцов по заголовкам", () => {
  it("русские и украинские заголовки — как раньше", () => {
    expect(autoMapping(["Артикул", "Название", "Штрихкод", "Категория", "Единица", "Закупочная цена", "Розничная цена", "Остаток", "Поставщик"])).toMatchObject({
      sku: "Артикул", name: "Название", barcode: "Штрихкод", category: "Категория", unit: "Единица", cost: "Закупочная цена", price: "Розничная цена", quantity: "Остаток", supplier: "Поставщик",
    });
    expect(autoMapping(["Код", "Назва", "Ціна", "Кількість", "Постачальник"])).toMatchObject({ sku: "Код", name: "Назва", price: "Ціна", quantity: "Кількість", supplier: "Постачальник" });
  });

  it("английские заголовки сопоставляются сами, регистр и знаки препинания не мешают", () => {
    expect(autoMapping(["SKU", "Product Name", "Bar-code", "Category", "UoM", "Cost Price", "Retail price", "Qty.", "Vendor", "Date"])).toEqual({
      sku: "SKU", name: "Product Name", barcode: "Bar-code", category: "Category", unit: "UoM", cost: "Cost Price", price: "Retail price", quantity: "Qty.", supplier: "Vendor", date: "Date",
    });
    expect(autoMapping(["Item Code", "Title", "EAN", "Price", "Stock"])).toMatchObject({ sku: "Item Code", name: "Title", barcode: "EAN", price: "Price", quantity: "Stock" });
  });

  it("неизвестные заголовки остаются без сопоставления, а не угадываются", () => {
    const mapping = autoMapping(["Foo", "Bar", "Baz"]);
    expect(Object.values(mapping).filter(Boolean)).toEqual([]);
    // «Description» и «Group» — не поля сопоставления: их нельзя принять за название или категорию
    expect(autoMapping(["Description", "Group"])).toMatchObject({ name: "", category: "" });
  });

  it("строка заголовка находится после вступительных строк и в английском файле", () => {
    const matrix = [
      ["Price list", "", ""],
      ["Generated 2026-10-19", "Store: Main", ""],
      ["SKU", "Name", "Price"],
      ["A-1", "Tea", "10"],
    ];
    expect(findHeaderRow(matrix, 3)).toBe(3);
    const russian = [["Прайс-лист", "", ""], ["Артикул", "Название", "Цена"], ["A-1", "Чай", "10"]];
    expect(findHeaderRow(russian, 3)).toBe(2);
  });

  it("заголовки выгрузки каталога (русские) по-прежнему сопоставляются при повторном импорте", () => {
    const exported = ["SKU", "Название", "Штрихкод", "Категория", "Единица", "Закупочная цена", "Розничная цена", "Минимум", "Активен"];
    expect(autoMapping(exported)).toMatchObject({ sku: "SKU", name: "Название", barcode: "Штрихкод", category: "Категория", unit: "Единица", cost: "Закупочная цена", price: "Розничная цена" });
  });
});
