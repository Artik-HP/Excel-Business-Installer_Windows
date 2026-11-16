import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CsvParser,
  CsvWriter,
  csvLine,
  detectDelimiter,
  neutralizeFormula,
  parseCsv,
  readCsvRows,
  sniffCsv,
} from "../src/core/table/csv";
import {
  canEncode,
  decodeAll,
  detectEncoding,
  encodeText,
} from "../src/core/table/encoding";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});
function temp(name: string, data?: Buffer | string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-csv-"));
  dirs.push(dir);
  const file = path.join(dir, name);
  if (data !== undefined) fs.writeFileSync(file, data);
  return file;
}
async function collect(file: string, options = {}) {
  const rows: string[][] = [];
  for await (const row of readCsvRows(file, options)) rows.push(row);
  return rows;
}

describe("CSV parser (RFC 4180 + tolerance)", () => {
  it("handles quotes, embedded delimiters, doubled quotes and newlines", () => {
    const text = 'a;b;c\n"x;y";"he said ""hi""";"line1\nline2"\n';
    expect(parseCsv(text, ";")).toEqual([
      ["a", "b", "c"],
      ["x;y", 'he said "hi"', "line1\nline2"],
    ]);
  });
  it.each([
    ["CRLF", "a,b\r\n1,2\r\n"],
    ["LF", "a,b\n1,2\n"],
    ["CR", "a,b\r1,2\r"],
    ["no final newline", "a,b\n1,2"],
  ])("accepts %s line endings", (_name, text) => {
    expect(parseCsv(text, ",")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
  it("keeps leading zeros and never converts values", () => {
    expect(parseCsv("sku;barcode\n007;04600000000012\n", ";")[1]).toEqual([
      "007",
      "04600000000012",
    ]);
  });
  it("skips empty lines but keeps empty fields and ragged rows", () => {
    expect(parseCsv("a;b;c\n\n1;;3\n4\n", ";")).toEqual([
      ["a", "b", "c"],
      ["1", "", "3"],
      ["4"],
    ]);
    expect(parseCsv("a\n\nb\n", ";", false)).toEqual([["a"], [""], ["b"]]);
  });
  it("is tolerant to stray quotes and an unterminated quote at EOF", () => {
    expect(parseCsv('5" pipe;ok\n', ";")[0]).toEqual(['5" pipe', "ok"]);
    expect(parseCsv('a;"abc"def\n', ";")[0]).toEqual(["a", "abcdef"]);
    expect(parseCsv('a;"open', ";")[0]).toEqual(["a", "open"]);
  });
  it("gives identical results when fed one character at a time", () => {
    const text =
      'sku;name;note\r\n007;"Tea ""Green""";"a;b"\r\n"x\r\ny";;\n\n1;2;3';
    const rows: string[][] = [];
    const parser = new CsvParser(";", (r) => rows.push(r));
    for (const ch of text) parser.push(ch);
    parser.end();
    expect(rows).toEqual(parseCsv(text, ";"));
    expect(rows[2]).toEqual(["x\r\ny", "", ""]);
  });
});

describe("Delimiter detection", () => {
  it("prefers the consistent delimiter over decimal commas", () => {
    expect(
      detectDelimiter("name;price;qty\nTea;12,5;3\nCoffee;7,25;10\n"),
    ).toBe(";");
  });
  it.each([
    ["comma", "a,b,c\n1,2,3\n4,5,6\n", ","],
    ["tab", "a\tb\tc\n1\t2\t3\n", "\t"],
    ["pipe", "a|b|c\n1|2|3\n", "|"],
    ["semicolon", "a;b;c\n1;2;3\n", ";"],
  ])("detects %s", (_name, text, expected) =>
    expect(detectDelimiter(text)).toBe(expected),
  );
  it("ignores delimiters inside quotes", () => {
    expect(detectDelimiter('a;b\n"1,2,3,4,5";x\n"6,7,8,9";y\n')).toBe(";");
  });
  it("falls back to a comma for a single column", () => {
    expect(detectDelimiter("name\nTea\nCoffee\n")).toBe(",");
  });
});

describe("Encodings", () => {
  const cyr = "Артикул;Название\n007;Чай «Зелёный» ї є ґ\n";
  it("detects UTF-8, UTF-8 BOM, UTF-16 and Windows-1251", () => {
    expect(detectEncoding(Buffer.from(cyr, "utf8"))).toEqual({
      encoding: "utf-8",
      bom: false,
    });
    expect(detectEncoding(encodeText(cyr, "utf-8", true))).toEqual({
      encoding: "utf-8",
      bom: true,
    });
    expect(detectEncoding(encodeText(cyr, "utf-16le", true))).toEqual({
      encoding: "utf-16le",
      bom: true,
    });
    expect(detectEncoding(encodeText(cyr, "utf-16be", true))).toEqual({
      encoding: "utf-16be",
      bom: true,
    });
    expect(
      detectEncoding(encodeText("Артикул;Название\n", "windows-1251", false))
        .encoding,
    ).toBe("windows-1251");
  });
  it("round-trips Cyrillic through windows-1251 and reports unencodable text", () => {
    const text = "Привіт, світе: ґєї";
    const bytes = encodeText(text, "windows-1251", false);
    expect(decodeAll(bytes, "windows-1251")).toBe(text);
    expect(canEncode("Чай", "windows-1251")).toBe(true);
    expect(canEncode("Чай 😀", "windows-1251")).toBe(false);
    expect(
      decodeAll(encodeText("Чай 😀", "windows-1251", false), "windows-1251"),
    ).toBe("Чай ?");
  });
  it("reads files in every supported encoding with auto detection", async () => {
    const expected = [
      ["Артикул", "Название"],
      ["007", "Чай «Зелёный» ї є ґ"],
    ];
    for (const [encoding, bom] of [
      ["utf-8", false],
      ["utf-8", true],
      ["windows-1251", false],
      ["utf-16le", true],
    ] as const) {
      const file = temp("data.csv", encodeText(cyr, encoding, bom));
      expect(await collect(file), `${encoding} bom=${bom}`).toEqual(expected);
    }
  });
  it("honours an explicit encoding and delimiter", async () => {
    const file = temp("data.csv", encodeText("Чай|1\n", "windows-1251", false));
    expect(
      await collect(file, { encoding: "windows-1251", delimiter: "|" }),
    ).toEqual([["Чай", "1"]]);
    const info = await sniffCsv(file, { delimiter: "|" });
    expect(info.delimiter).toBe("|");
  });
});

describe("Formula injection protection", () => {
  it.each([
    ["=SUM(A1:A9)", "'=SUM(A1:A9)"],
    ["+cmd|' /C calc'!A0", "'+cmd|' /C calc'!A0"],
    ["-2+3", "'-2+3"],
    ["@SUM(1)", "'@SUM(1)"],
    ["\tTAB", "'\tTAB"],
    ["-5,5", "-5,5"],
    ["+7", "+7"],
    ["-12.50", "-12.50"],
    ["Чай", "Чай"],
    ["", ""],
  ])("neutralizes %j", (input, expected) =>
    expect(neutralizeFormula(input)).toBe(expected),
  );
  it("does not alter real numbers and quotes only when needed", () => {
    expect(csvLine(["=1+1", -5, 'a"b', "x;y", " pad", "ok"], ";", true)).toBe(
      `'=1+1;-5;"a""b";"x;y";" pad";ok`,
    );
    expect(csvLine(["=1+1"], ";", false)).toBe("=1+1");
  });
});

describe("CsvWriter / readCsvRows round trip", () => {
  it("writes with BOM, quotes and neutralization, and reads back identically", async () => {
    const file = temp("out.csv");
    const rows = [
      ["sku", "name", "note"],
      ["007", 'Tea "Green"', "a;b\nc"],
      ["010", "=HYPERLINK(1)", ""],
    ];
    const writer = new CsvWriter(file, { delimiter: ";" });
    for (const row of rows) await writer.write(row);
    await writer.close();
    const raw = fs.readFileSync(file);
    expect([raw[0], raw[1], raw[2]]).toEqual([0xef, 0xbb, 0xbf]);
    expect(await collect(file)).toEqual([
      rows[0],
      rows[1],
      ["010", "'=HYPERLINK(1)", ""],
    ]);
  });
  it("writes windows-1251 without BOM when asked", async () => {
    const file = temp("cp.csv");
    const writer = new CsvWriter(file, {
      encoding: "windows-1251",
      bom: false,
      delimiter: ";",
    });
    await writer.write(["Артикул", "Цена"]);
    await writer.close();
    expect(decodeAll(fs.readFileSync(file), "windows-1251")).toBe(
      "Артикул;Цена\r\n",
    );
    expect(fs.readFileSync(file)[0]).not.toBe(0xef);
  });
  it("streams 200k rows through a small buffer", async () => {
    const file = temp("big.csv");
    const writer = new CsvWriter(file, { delimiter: ";" });
    for (let i = 0; i < 200_000; i++)
      await writer.write([
        String(i).padStart(8, "0"),
        `Товар ${i}`,
        i % 1000,
        "x",
      ]);
    await writer.close();
    let count = 0;
    let last: string[] = [];
    for await (const row of readCsvRows(file)) {
      count++;
      last = row;
    }
    expect(count).toBe(200_000);
    expect(last[0]).toBe("00199999");
  });
});
