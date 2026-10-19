import { describe, expect, it } from "vitest";
import { readXmlMatrix } from "../src/core/table/xml";

const table = (xml: string) => {
  const [headers, ...rows] = readXmlMatrix(xml);
  return { headers, rows, cell: (row: number, header: string) => rows[row][headers.indexOf(header)] };
};

describe("XML records with repeated child elements", () => {
  const feed = `<?xml version="1.0"?><offers>
    <offer id="1"><name>Чашка</name><param name="Цвет">Красный</param></offer>
    <offer id="2"><name>Тарелка</name><param name="Цвет">Белый</param><param name="Размер">20</param></offer>
    <offer id="3"><name>Ложка</name></offer>
  </offers>`;

  it("the same field keeps the same column whether an offer has one parameter or several", () => {
    const t = table(feed);
    // единственный параметр первой записи — тоже «первый из списка», а не отдельный столбец «param»
    expect(t.headers).toContain("param[1].name");
    expect(t.headers).toContain("param[2].name");
    expect(t.headers).not.toContain("param.name");
    expect(t.headers).not.toContain("param");
    expect(t.cell(0, "param[1].name")).toBe("Цвет");
    expect(t.cell(0, "param[1]")).toBe("Красный");
    expect(t.cell(1, "param[1].name")).toBe("Цвет");
    expect(t.cell(1, "param[1]")).toBe("Белый");
    expect(t.cell(1, "param[2]")).toBe("20");
    // запись без параметров получает пустые ячейки
    expect(t.cell(2, "param[1]")).toBe("");
  });

  it("an element that never repeats keeps its plain name", () => {
    const t = table(`<r><i><sku>1</sku><color a="x">red</color></i><i><sku>2</sku><color a="y">blue</color></i></r>`);
    expect(t.headers).toContain("color.a");
    expect(t.headers).not.toContain("color[1].a");
    expect(t.cell(1, "color")).toBe("blue");
  });

  it("repeated plain values are still joined into one cell", () => {
    const t = table(`<r><i><sku>1</sku><tag>a</tag><tag>b</tag></i><i><sku>2</sku><tag>c</tag></i></r>`);
    expect(t.cell(0, "tag")).toBe("a, b");
    expect(t.cell(1, "tag")).toBe("c");
  });

  it("a single record with a repeated element is numbered as before", () => {
    const t = table(`<root><item><id>1</id><part><n>10</n></part><part><n>20</n></part></item></root>`);
    expect(t.headers).toEqual(expect.arrayContaining(["id", "part[1].n", "part[2].n"]));
    expect(t.cell(0, "part[2].n")).toBe("20");
  });

  it("leading zeros and the ampersand survive the second pass", () => {
    const t = table(`<r><i><sku>007</sku><p k="A &amp; B">0042</p></i><i><sku>008</sku><p k="C">1</p><p k="D">2</p></i></r>`);
    expect(t.cell(0, "sku")).toBe("007");
    expect(t.cell(0, "p[1]")).toBe("0042");
    expect(t.cell(0, "p[1].k")).toBe("A & B");
    expect(t.cell(1, "p[2].k")).toBe("D");
  });
});
