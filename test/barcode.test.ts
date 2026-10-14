import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import {
  barsSvg,
  checkDigit,
  code128,
  encodeLinear,
  encodeRetail,
  isValidRetailCode,
  qrMatrix,
  qrSvg,
  withCheckDigit,
} from "../src/core/documents/barcode";

// Независимые эталоны: JsBarcode (полосы EAN/Code 128) и jsQR (чтение QR с картинки).
const require = createRequire(import.meta.url);
const JsBarcode = require("jsbarcode") as (
  target: object,
  text: string,
  options: object,
) => void;
// В таблице эталона шаблоны записаны числами из нулей и единиц (все начинаются с «1»).
const BARS = (
  require("jsbarcode/bin/barcodes/CODE128/constants") as { BARS: number[] }
).BARS.map(String);
const jsQR = require("jsqr") as (
  data: Uint8ClampedArray,
  width: number,
  height: number,
) => { data: string } | null;

function oracle(text: string, format: string): string {
  const out: { encodings?: { data: string }[] } = {};
  JsBarcode(out, text, { format });
  return out.encodings!.map((e) => e.data).join("");
}
/** У EAN в JsBarcode по краям стоят пустые поля под цифры: берём ровно сам символ. */
const symbol = (bits: string, length: number) =>
  bits.replace(/^0+/, "").slice(0, length);

describe("EAN / UPC", () => {
  it("computes check digits", () => {
    expect(checkDigit("400638133393")).toBe(1);
    expect(checkDigit("7351353")).toBe(7);
    expect(withCheckDigit("590123412345")).toBe("5901234123457");
    expect(() => checkDigit("123")).toThrow();
  });

  it("accepts only complete codes with a correct check digit", () => {
    expect(isValidRetailCode("4006381333931")).toBe(true);
    expect(isValidRetailCode("4006381333932")).toBe(false);
    expect(isValidRetailCode("73513537")).toBe(true);
    expect(isValidRetailCode("036000291452")).toBe(true); // UPC-A
    expect(isValidRetailCode("12345")).toBe(false);
    expect(isValidRetailCode("40063813339X1")).toBe(false);
    expect(encodeRetail("4006381333932")).toBeNull();
  });

  it("draws EAN-13 exactly like the reference encoder", () => {
    const codes = [
      "4006381333931",
      "5901234123457",
      "9780201379624",
      "2000000000008",
    ];
    for (const code of codes) {
      const mine = encodeRetail(code)!;
      expect(mine.format).toBe("ean13");
      expect(mine.bits).toHaveLength(95);
      expect(mine.bits).toBe(symbol(oracle(code, "EAN13"), 95));
    }
  });

  it("draws EAN-8 and UPC-A like the reference encoder", () => {
    expect(encodeRetail("73513537")!.bits).toBe(
      symbol(oracle("73513537", "EAN8"), 67),
    );
    const upc = encodeRetail("036000291452")!;
    expect(upc.format).toBe("ean13");
    expect(upc.text).toBe("036000291452");
    // UPC-A — тот же символ, что и EAN-13 с нулём впереди
    expect(upc.bits).toBe(symbol(oracle("0036000291452", "EAN13"), 95));
  });

  it("checks many random codes against the reference encoder", () => {
    let seed = 11;
    const rnd = () => (seed = (seed * 48271) % 2147483647);
    for (let n = 0; n < 200; n++) {
      let body = "";
      for (let i = 0; i < 12; i++) body += rnd() % 10;
      const code = withCheckDigit(body);
      expect(encodeRetail(code)!.bits).toBe(symbol(oracle(code, "EAN13"), 95));
    }
  });
});

describe("Code 128", () => {
  /** Разбор символа в значения по таблице эталона: стартовый, данные, контрольная сумма, стоп. */
  function decode(bits: string) {
    const stop = BARS[106];
    expect(bits.endsWith(stop)).toBe(true);
    const body = bits.slice(0, -stop.length);
    expect(body.length % 11).toBe(0);
    const values: number[] = [];
    for (let i = 0; i < body.length; i += 11) {
      const index = BARS.indexOf(body.slice(i, i + 11));
      expect(index).toBeGreaterThanOrEqual(0);
      values.push(index);
    }
    const [start, ...rest] = values;
    const check = rest.pop()!;
    let sum = start;
    rest.forEach((v, i) => (sum += (i + 1) * v));
    expect(check).toBe(sum % 103);
    let set: "B" | "C" = start === 105 ? "C" : "B";
    let text = "";
    for (const v of rest) {
      if (set === "C") {
        if (v === 100) set = "B";
        else text += String(v).padStart(2, "0");
      } else if (v === 99) set = "C";
      else text += String.fromCharCode(v + 32);
    }
    return text;
  }

  it("matches the reference encoder in sets B and C", () => {
    for (const text of [
      "Hello-123",
      "SKU 0001",
      "A",
      "~}|{zyx",
      "DEMO-012",
      " ",
    ])
      expect(code128(text)!.bits).toBe(oracle(text, "CODE128B"));
    for (const text of ["123456", "0000", "98765432101234"])
      expect(code128(text)!.bits).toBe(oracle(text, "CODE128C"));
  });

  it("round-trips random text through the reference table", () => {
    let seed = 5;
    const rnd = () => (seed = (seed * 48271) % 2147483647);
    for (let n = 0; n < 300; n++) {
      const length = 1 + (rnd() % 20);
      let text = "";
      for (let i = 0; i < length; i++)
        text += String.fromCharCode(32 + (rnd() % 95));
      expect(decode(code128(text)!.bits)).toBe(text);
    }
    // числа любой длины, в том числе нечётной: первая цифра в наборе B, дальше пары в наборе C
    for (const digits of [
      "1",
      "12",
      "123",
      "1234",
      "12345",
      "0123456789012",
      "99999999",
    ])
      expect(decode(code128(digits)!.bits)).toBe(digits);
  });

  it("refuses text that Code 128 cannot hold", () => {
    expect(code128("")).toBeNull();
    expect(code128("Чай")).toBeNull();
    expect(code128("tab\there")).toBeNull();
    expect(code128("x".repeat(81))).toBeNull();
    expect(code128("12ab", "C")).toBeNull();
  });

  it("prefers a retail symbology and falls back to Code 128", () => {
    expect(encodeLinear("4006381333931")!.format).toBe("ean13");
    expect(encodeLinear("73513537")!.format).toBe("ean8");
    // 13 цифр с неверной контрольной цифрой — это уже обычный Code 128
    expect(encodeLinear("4006381333932")!.format).toBe("code128");
    expect(encodeLinear("DEMO-001")!.format).toBe("code128");
    expect(encodeLinear("Товар")).toBeNull();
  });
});

describe("SVG", () => {
  it("draws the bars as one path, without text that would be stretched, and escapes the name", () => {
    const code = code128("A<B&\"C'")!;
    const svg = barsSvg(code);
    expect(svg.startsWith("<svg")).toBe(true);
    // ширина = модули символа + по 10 модулей тихой зоны с каждой стороны
    expect(svg).toContain(`viewBox="0 0 ${code.bits.length + 20} 60"`);
    expect(svg).not.toContain("A<B");
    expect(svg).toContain("A&#60;B&#38;&#34;C&#39;");
    expect((svg.match(/<path/g) ?? []).length).toBe(1);
    // подпись цифрами печатается обычным текстом рядом: в растягиваемой картинке она искажалась бы
    expect(svg).not.toContain("<text");
  });
});

describe("QR", () => {
  /** Рисуем матрицу в пиксели с полем в 4 модуля и просим эталонный декодер прочитать её. */
  function readBack(text: string): string | null {
    const m = qrMatrix(text)!;
    const scale = 4;
    const quiet = 4;
    const size = (m.length + quiet * 2) * scale;
    const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
    m.forEach((row, r) =>
      row.forEach((dark, c) => {
        if (!dark) return;
        for (let y = 0; y < scale; y++)
          for (let x = 0; x < scale; x++) {
            const i =
              (((r + quiet) * scale + y) * size + (c + quiet) * scale + x) * 4;
            pixels[i] = pixels[i + 1] = pixels[i + 2] = 0;
          }
      }),
    );
    return jsQR(pixels, size, size)?.data ?? null;
  }

  it("builds codes that a reference decoder reads back", () => {
    for (const text of [
      "https://example.com/p?sku=DEMO-001",
      "4006381333931",
      "Чай чёрный крупнолистовой 100 г",
      "a".repeat(400),
    ])
      expect(readBack(text)).toBe(text);
  });

  it("returns nothing for empty or oversized text", () => {
    expect(qrMatrix("")).toBeNull();
    expect(qrSvg("x".repeat(5000))).toBeNull();
  });

  it("renders a scalable image with a quiet zone", () => {
    const svg = qrSvg("SKU-1")!;
    const n = qrMatrix("SKU-1")!.length;
    expect(svg).toContain(`viewBox="0 0 ${n + 8} ${n + 8}"`);
    expect(svg).toContain("<path");
  });
});
