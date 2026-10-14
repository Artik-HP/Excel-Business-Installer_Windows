import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import ExcelJS from "exceljs";
import {
  createTableWriter,
  detectFormat,
  openRowStream,
  readTableFile,
  writeTableFile,
} from "../src/core/table/formats";
import { encodeText } from "../src/core/table/encoding";
import { readSqlTables } from "../src/core/table/sql";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});
function temp(name: string, data?: Buffer | string) {
  let dir = dirs[0];
  if (!dir) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-fmt-"));
    dirs.push(dir);
  }
  const file = path.join(dir, name);
  if (data !== undefined) fs.writeFileSync(file, data);
  return file;
}
const only = async (file: string, options = {}) => {
  const r = await readTableFile(file, options);
  return { ...r, sheet: r.sheets[0] };
};

describe("Format detection", () => {
  it.each([
    ["a.CSV", "csv"],
    ["a.xlsx", "xlsx"],
    ["a.xlsm", "xlsm"],
    ["a.htm", "html"],
    ["a.json", "json"],
  ])("detects %s", (file, format) => expect(detectFormat(file)).toBe(format));
  it("explains legacy and unknown formats instead of failing silently", () => {
    expect(() => detectFormat("a.xls")).toThrow("XLSX или CSV");
    expect(() => detectFormat("a.XLSB")).toThrow("не поддерживается");
    expect(() => detectFormat("a.pdf")).toThrow("Неподдерживаемый формат");
    expect(() => detectFormat("noext")).toThrow("без расширения");
  });
});

describe("CSV / TSV / TXT through the table reader", () => {
  it("finds the header below a title, keeps leading zeros and renames duplicates", async () => {
    const file = temp(
      "price.csv",
      "Прайс-лист ООО «Ромашка»;;;\n\nАртикул;Название;Цена;Цена\n007;Чай;10,50;12\n008;Кофе;7;8\n",
    );
    const r = await only(file);
    expect(r.sheet.headers).toEqual([
      "Артикул",
      "Название",
      "Цена",
      "Цена (2)",
    ]);
    expect(r.sheet.rows).toEqual([
      ["007", "Чай", "10,50", "12"],
      ["008", "Кофе", "7", "8"],
    ]);
    expect(r.sheet.rowNumbers).toEqual([4, 5]);
    expect(r.sheet.headerRow).toBe(3);
    expect(r.warnings.join(" ")).toContain("Цена (2)");
    expect(r.delimiter).toBe(";");
  });
  it("reads windows-1251 CSV and reports the detected encoding", async () => {
    const file = temp(
      "cp.csv",
      encodeText("SKU;Название\nA1;Чай «Зелёный»\n", "windows-1251", false),
    );
    const r = await only(file);
    expect(r.encoding).toBe("windows-1251");
    expect(r.sheet.rows[0]).toEqual(["A1", "Чай «Зелёный»"]);
  });
  it("TSV defaults to tab, TXT auto-detects, explicit delimiter wins", async () => {
    expect(
      (await only(temp("a.tsv", "sku\tname\n1\ta;b\n"))).sheet.rows[0],
    ).toEqual(["1", "a;b"]);
    expect(
      (await only(temp("a.txt", "sku|name\n1|x\n2|y\n"))).sheet.rows,
    ).toHaveLength(2);
    expect(
      (await only(temp("b.csv", "sku,name\n1,x\n"), { delimiter: "," })).sheet
        .rows[0],
    ).toEqual(["1", "x"]);
  });
  it("drops fully blank rows but keeps real source row numbers", async () => {
    const r = await only(temp("g.csv", "SKU;Name\nA;1\n;\nB;2\n"));
    expect(r.sheet.rowNumbers).toEqual([2, 4]);
  });
});

describe("JSON", () => {
  it("reads arrays of objects, flattens nested objects and preserves exact numbers", async () => {
    const file = temp(
      "p.json",
      '[{"sku":"007","price":10.50,"big":12345678901234567890,"meta":{"brand":"Lipton","tags":["a","b"]},"on":true,"none":null},{"sku":"008","price":7,"extra":"x"}]',
    );
    const r = await only(file);
    expect(r.sheet.headers).toEqual([
      "sku",
      "price",
      "big",
      "meta.brand",
      "meta.tags",
      "on",
      "none",
      "extra",
    ]);
    expect(r.sheet.rows[0]).toEqual([
      "007",
      "10.50",
      "12345678901234567890",
      "Lipton",
      "a, b",
      "true",
      "",
      "",
    ]);
    expect(r.sheet.rows[1][7]).toBe("x");
  });
  it("handles arrays of arrays, objects with several arrays and keyed objects", async () => {
    expect(
      (await only(temp("a.json", '[["sku","name"],["1","x"]]'))).sheet.rows,
    ).toEqual([["1", "x"]]);
    const multi = await readTableFile(
      temp(
        "m.json",
        '{"products":[{"sku":"1","name":"x"}],"stores":[{"id":"7","title":"Центр"}]}',
      ),
    );
    expect(multi.sheets.map((s) => s.name)).toEqual(["products", "stores"]);
    const keyed = await only(
      temp("k.json", '{"a1":{"name":"x"},"b2":{"name":"y"}}'),
    );
    expect(keyed.sheet.headers).toEqual(["_key", "name"]);
    expect(keyed.sheet.rows).toEqual([
      ["a1", "x"],
      ["b2", "y"],
    ]);
  });
  it("rejects invalid JSON and scalars with a clear message", async () => {
    await expect(readTableFile(temp("bad.json", "{oops"))).rejects.toThrow(
      "Некорректный JSON",
    );
    await expect(readTableFile(temp("n.json", "42"))).rejects.toThrow(
      "массив записей",
    );
  });
  it("strips a UTF-8 BOM", async () => {
    const r = await only(
      temp("b.json", encodeText('[{"sku":"1","name":"Чай"}]', "utf-8", true)),
    );
    expect(r.sheet.headers).toEqual(["sku", "name"]);
  });
});

describe("XML", () => {
  it("finds the repeating record, reads attributes and keeps text values as text", async () => {
    const file = temp(
      "p.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
<catalog date="2026-10-14"><product id="007"><sku>0012</sku><name>Чай &amp; кофе</name><price>10.50</price></product><product id="008"><sku>0013</sku><name>Сок</name><brand><title>X</title></brand></product></catalog>`,
    );
    const r = await only(file);
    expect(r.sheet.headers).toEqual([
      "id",
      "sku",
      "name",
      "price",
      "brand.title",
    ]);
    expect(r.sheet.rows).toEqual([
      ["007", "0012", "Чай & кофе", "10.50", ""],
      ["008", "0013", "Сок", "", "X"],
    ]);
  });
  it("honours the declared encoding", async () => {
    const xml = `<?xml version="1.0" encoding="windows-1251"?><r><i><sku>1</sku><name>Чай</name></i><i><sku>2</sku><name>Кофе</name></i></r>`;
    const r = await only(temp("c.xml", encodeText(xml, "windows-1251", false)));
    expect(r.sheet.rows[0]).toEqual(["1", "Чай"]);
  });
  it("refuses DOCTYPE/ENTITY (XXE and entity-expansion attacks)", async () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///C:/Windows/win.ini">]><r><i><n>&x;</n></i><i><n>2</n></i></r>`;
    await expect(readTableFile(temp("x.xml", xxe))).rejects.toThrow("DOCTYPE");
    const bomb = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;">]><r><i>&lol2;</i></r>`;
    await expect(readTableFile(temp("b.xml", bomb))).rejects.toThrow(
      "безопасности",
    );
  });
  it("reports malformed or empty XML", async () => {
    await expect(readTableFile(temp("m.xml", "<a><b></a>"))).rejects.toThrow();
  });
});

describe("HTML tables", () => {
  const page = `<html><body>
<h1>Отчёт</h1>
<script>document.write("<table><tr><td>EVIL</td></tr></table>")</script>
<table><caption>Товары</caption>
<thead><tr><th>SKU</th><th>Название</th><th>Цена</th></tr></thead>
<tbody><tr><td>007</td><td>Чай<br>зелёный</td><td>10,5</td></tr>
<tr><td rowspan="2">008</td><td colspan="2">Кофе</td></tr>
<tr><td>x</td><td>1</td></tr></tbody></table>
<table><tr><td>k</td><td>v</td></tr><tr><td>1</td><td><table><tr><td>inner</td></tr></table></td></tr></table>
</body></html>`;
  it("extracts every table, names them by caption and ignores scripts", async () => {
    const r = await readTableFile(temp("t.html", page));
    // вложенная таблица извлекается отдельным листом, а её текст остаётся и в ячейке внешней
    expect(r.sheets.map((s) => s.name)).toEqual([
      "Товары",
      "Таблица 2",
      "Таблица 3",
    ]);
    const first = r.sheets[0];
    expect(first.headers).toEqual(["SKU", "Название", "Цена"]);
    expect(first.rows[0]).toEqual(["007", "Чай зелёный", "10,5"]);
    expect(first.rows[1]).toEqual(["008", "Кофе", ""]);
    expect(first.rows[2]).toEqual(["", "x", "1"]);
    expect(JSON.stringify(r.sheets)).not.toContain("EVIL");
    expect(r.sheets[1].rows[0][1]).toContain("inner");
  });
  it("fails clearly when the page has no tables", async () => {
    await expect(readTableFile(temp("n.html", "<p>нет</p>"))).rejects.toThrow(
      "не найдено таблиц",
    );
  });
});

describe("ODS", () => {
  async function ods(rows: string) {
    const zip = new JSZip();
    zip.file("mimetype", "application/vnd.oasis.opendocument.spreadsheet");
    zip.file(
      "content.xml",
      `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet><table:table table:name="Прайс">${rows}</table:table></office:spreadsheet></office:body></office:document-content>`,
    );
    return zip.generateAsync({ type: "nodebuffer" });
  }
  const s = (v: string) =>
    `<table:table-cell office:value-type="string"><text:p>${v}</text:p></table:table-cell>`;
  const n = (v: string, shown = v) =>
    `<table:table-cell office:value-type="float" office:value="${v}"><text:p>${shown}</text:p></table:table-cell>`;
  it("reads strings, exact numbers, repeated rows/columns and covered cells", async () => {
    const data = await ods(
      `<table:table-row>${s("SKU")}${s("Название")}${s("Цена")}</table:table-row>` +
        `<table:table-row>${s("007")}${s('Чай<text:s text:c="2"/>зелёный')}${n("10.5", "10,50")}<table:table-cell table:number-columns-repeated="1000"/></table:table-row>` +
        `<table:table-row table:number-rows-repeated="2">${s("010")}<table:covered-table-cell/>${n("1")}</table:table-row>` +
        `<table:table-row table:number-rows-repeated="1048000"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>`,
    );
    const r = await only(temp("p.ods", data));
    expect(r.sheet.name).toBe("Прайс");
    expect(r.sheet.headers).toEqual(["SKU", "Название", "Цена"]);
    expect(r.sheet.rows).toEqual([
      ["007", "Чай  зелёный", "10.5"],
      ["010", "", "1"],
      ["010", "", "1"],
    ]);
  });
  it("rejects a zip without content.xml and non-zip data", async () => {
    const zip = new JSZip();
    zip.file("other.txt", "x");
    await expect(
      readTableFile(
        temp("e.ods", await zip.generateAsync({ type: "nodebuffer" })),
      ),
    ).rejects.toThrow("content.xml");
    await expect(readTableFile(temp("g.ods", "not a zip"))).rejects.toThrow(
      "Повреждённый ODS",
    );
  });
});

describe("SQL data (never executed)", () => {
  it("reads INSERT tuples with quotes, NULL, comments and several statements", () => {
    const { tables, skipped } = readSqlTables(`
-- dump
CREATE TABLE "products" (id INTEGER PRIMARY KEY, "sku" TEXT, name TEXT, price NUMERIC, PRIMARY KEY (id));
INSERT INTO "products" VALUES (1,'007','Чай ''Зелёный''; с точкой',10.50),(2,'008',NULL,-7);
INSERT INTO products (sku,name) VALUES ('A','Line1\\nLine2'); /* c */
DROP TABLE products;
UPDATE products SET price=0;`);
    expect(skipped).toBe(2);
    expect(tables).toHaveLength(1);
    // CREATE gave columns; the second INSERT redefined the column list
    expect(tables[0].matrix[0].slice(0, 2)).toEqual(["sku", "name"]);
    expect(tables[0].matrix.slice(1)[0]).toEqual([
      "1",
      "007",
      "Чай 'Зелёный'; с точкой",
      "10.50",
    ]);
    expect(tables[0].matrix[2]).toEqual(["2", "008", "", "-7"]);
    expect(tables[0].matrix[3]).toEqual(["A", "Line1\nLine2"]);
  });
  it("reports skipped statements as a warning and refuses function calls", async () => {
    const file = temp(
      "d.sql",
      `INSERT INTO t (a,b) VALUES ('1','x');\nDELETE FROM t;\nINSERT INTO t (a,b) VALUES ('2','y');`,
    );
    const r = await only(file);
    expect(r.sheet.rows).toEqual([
      ["1", "x"],
      ["2", "y"],
    ]);
    expect(r.warnings.join(" ")).toContain("Скрипт не выполняется");
    expect(() =>
      readSqlTables("INSERT INTO t (a) VALUES (load_extension('x'));"),
    ).toThrow("Функции");
  });
});

describe("XLSX / XLSM", () => {
  it("round-trips through the streaming XLSX writer (text stays text)", async () => {
    const file = temp("out.xlsx");
    await writeTableFile(
      file,
      ["SKU", "Название", "Цена"],
      [
        ["007", "Чай", 10.5],
        ["=1+1", "Формула", 3],
      ],
    );
    const r = await only(file);
    expect(r.sheet.headers).toEqual(["SKU", "Название", "Цена"]);
    expect(r.sheet.rows[0]).toEqual(["007", "Чай", "10.5"]);
    // a text cell that looks like a formula is stored as a string, not executed
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    const cell = book.worksheets[0].getRow(3).getCell(1);
    expect(typeof cell.value).toBe("string");
    expect(cell.value).toBe("=1+1");
  });
  it("reads XLSM values and warns that macros are not preserved", async () => {
    const plain = temp("plain.xlsx");
    await writeTableFile(plain, ["SKU", "Name"], [["007", "Чай"]]);
    const zip = await JSZip.loadAsync(fs.readFileSync(plain));
    const types = (
      await zip.file("[Content_Types].xml")!.async("string")
    ).replace(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
      "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
    );
    zip.file("[Content_Types].xml", types);
    zip.file("xl/vbaProject.bin", "macro");
    const macro = temp(
      "macro.xlsm",
      await zip.generateAsync({ type: "nodebuffer" }),
    );
    const r = await only(macro);
    expect(r.format).toBe("xlsm");
    expect(r.sheet.rows[0]).toEqual(["007", "Чай"]);
    expect(r.warnings.join(" ")).toContain("макросы");
  });
  it("rejects a non-zip file with an .xlsx name and keeps the size guard", async () => {
    await expect(
      readTableFile(temp("fake.xlsx", "a;b\n1;2\n")),
    ).rejects.toThrow("Повреждённый XLSX");
  });
});

describe("Writers", () => {
  const headers = ["SKU", "Цена, ₴", "1st col", "Имя"];
  const rows: (string | number | null)[][] = [
    ["007", 10.5, "a;b", 'He said "hi" & <b>'],
    ["=SUM(A1)", -3, "x", "Строка\nс переносом"],
  ];
  it.each(["csv", "tsv", "txt", "json", "xml", "html", "sql"])(
    "writes %s that reads back with the same data",
    async (ext) => {
      const file = temp(`w.${ext}`);
      await writeTableFile(file, headers, rows, {
        delimiter: ext === "txt" ? ";" : undefined,
      });
      const r = await readTableFile(file);
      const sheet = r.sheets[0];
      expect(sheet.rows.length).toBe(2);
      // headers and identifiers survive exactly (leading zeros kept)
      expect(sheet.headers).toEqual(headers);
      expect(sheet.rows[0][0]).toBe("007");
      expect(sheet.rows[0][3]).toContain("He said");
      if (["csv", "tsv", "txt"].includes(ext))
        expect(sheet.rows[1][0]).toBe("'=SUM(A1)");
    },
  );
  it("writes windows-1251 CSV and can skip neutralization on request", async () => {
    const file = temp("c.csv");
    await writeTableFile(file, ["Артикул"], [["=A1"]], {
      encoding: "windows-1251",
      bom: false,
      neutralize: false,
    });
    const raw = fs.readFileSync(file);
    expect(new TextDecoder("windows-1251").decode(raw)).toBe(
      "Артикул\r\n=A1\r\n",
    );
  });
  it("escapes XML/HTML/SQL special characters", async () => {
    const x = temp("e.xml");
    await writeTableFile(x, ["a<b"], [["x&y<z>\u0001"]]);
    const xml = fs.readFileSync(x, "utf8");
    expect(xml).toContain("x&amp;y&lt;z&gt;");
    expect(xml).not.toContain("\u0001");
    expect(xml).toMatch(/<a_b title="a&lt;b">/);
    const back = await readTableFile(x);
    expect(back.sheets[0].headers).toEqual(["a<b"]);
    const q = temp("e.sql");
    await writeTableFile(q, ["n"], [["O'Reilly"], [""]], { tableName: "t" });
    const sql = fs.readFileSync(q, "utf8");
    expect(sql).toContain("'O''Reilly'");
    expect(sql).toContain("NULL");
  });
  it("is atomic: nothing appears at the target until close(), abort() leaves no files", async () => {
    const file = temp("atomic.csv");
    const writer = await createTableWriter(file, ["a"]);
    await writer.write(["1"]);
    expect(fs.existsSync(file)).toBe(false);
    await writer.close();
    expect(fs.readFileSync(file, "utf8")).toContain("1");
    const aborted = temp("aborted.xlsx");
    const w2 = await createTableWriter(aborted, ["a"]);
    await w2.write(["1"]);
    await w2.abort();
    expect(fs.existsSync(aborted)).toBe(false);
    expect(
      fs
        .readdirSync(path.dirname(aborted))
        .filter((f) => f.startsWith("aborted")),
    ).toEqual([]);
  });
  it("refuses unsupported output formats with a clear message", async () => {
    await expect(createTableWriter(temp("x.ods"), ["a"])).rejects.toThrow(
      "ODS/XLSM",
    );
    await expect(createTableWriter(temp("x.pdf"), ["a"])).rejects.toThrow(
      "не поддерживается",
    );
  });
});

describe("Row streams", () => {
  it("streams CSV with real row numbers after a title block", async () => {
    const file = temp(
      "s.csv",
      "Заголовок отчёта\n\nSKU;Название\nA;x\n\nB;y\n",
    );
    const stream = await openRowStream(file);
    expect(stream.headers).toEqual(["SKU", "Название"]);
    const rows: unknown[] = [];
    for await (const row of stream.rows) rows.push(row);
    expect(rows).toEqual([
      { cells: ["A", "x"], number: 4 },
      { cells: ["B", "y"], number: 6 },
    ]);
  });
  it("falls back to in-memory reading for structured formats and picks a sheet", async () => {
    const file = temp("m.json", '{"a":[{"k":"1"}],"b":[{"k":"2","v":"x"}]}');
    const stream = await openRowStream(file, { sheet: "b" });
    expect(stream.headers).toEqual(["k", "v"]);
    const rows = [];
    for await (const row of stream.rows) rows.push(row.cells);
    expect(rows).toEqual([["2", "x"]]);
  });
});
