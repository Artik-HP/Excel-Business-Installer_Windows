import qrcode from "qrcode-generator";

// Штрихкоды без внешних библиотек (кроме генератора матрицы QR): EAN-13/UPC-A, EAN-8 и Code 128.
// Кодировщики возвращают строку модулей ("1" — полоса, "0" — пробел); рисует их barsSvg/qrSvg.
export type Barcode = {
  format: "ean13" | "ean8" | "code128";
  /** Что напечатать под полосами. */
  text: string;
  bits: string;
};

// ---------- EAN / UPC ----------
const L = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];
const R = L.map((p) => [...p].map((b) => (b === "1" ? "0" : "1")).join(""));
const G = R.map((p) => [...p].reverse().join(""));
const PARITY = [
  "LLLLLL",
  "LLGLGG",
  "LLGGLG",
  "LLGGGL",
  "LGLLGG",
  "LGGLLG",
  "LGGGLL",
  "LGLGLG",
  "LGLGGL",
  "LGGLGL",
];

/** Контрольная цифра для тела кода из 7 (EAN-8) или 12 (EAN-13) цифр. */
export function checkDigit(body: string): number {
  if (!/^\d+$/.test(body) || (body.length !== 7 && body.length !== 12))
    throw new Error("Для расчёта контрольной цифры нужно 7 или 12 цифр");
  // Веса считаются от правого края тела: 3, 1, 3, 1 …
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const fromRight = body.length - 1 - i;
    sum += Number(body[i]) * (fromRight % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}
export const withCheckDigit = (body: string) => body + checkDigit(body);
/** Полный код EAN-8 (8), UPC-A (12) или EAN-13 (13 цифр) с верной контрольной цифрой. */
export function isValidRetailCode(code: string): boolean {
  if (!/^\d+$/.test(code)) return false;
  if (code.length === 8 || code.length === 13)
    return checkDigit(code.slice(0, -1)) === Number(code.at(-1));
  if (code.length === 12) return isValidRetailCode("0" + code);
  return false;
}

/** EAN-13 / UPC-A / EAN-8 по готовому коду; null, если это не корректный розничный код. */
export function encodeRetail(code: string): Barcode | null {
  if (!isValidRetailCode(code)) return null;
  if (code.length === 8) {
    const bits =
      "101" +
      [...code.slice(0, 4)].map((d) => L[Number(d)]).join("") +
      "01010" +
      [...code.slice(4)].map((d) => R[Number(d)]).join("") +
      "101";
    return { format: "ean8", text: code, bits };
  }
  const full = code.length === 12 ? "0" + code : code;
  const parity = PARITY[Number(full[0])];
  const left = [...full.slice(1, 7)]
    .map((d, i) => (parity[i] === "L" ? L : G)[Number(d)])
    .join("");
  const right = [...full.slice(7)].map((d) => R[Number(d)]).join("");
  return {
    format: "ean13",
    text: code,
    bits: "101" + left + "01010" + right + "101",
  };
}

// ---------- Code 128 ----------
// Ширины элементов (полоса, пробел, …) для значений 0–105 и стоп-символа.
const C128 = [
  "212222",
  "222122",
  "222221",
  "121223",
  "121322",
  "131222",
  "122213",
  "122312",
  "132212",
  "221213",
  "221312",
  "231212",
  "112232",
  "122132",
  "122231",
  "113222",
  "123122",
  "123221",
  "223211",
  "221132",
  "221231",
  "213212",
  "223112",
  "312131",
  "311222",
  "321122",
  "321221",
  "312212",
  "322112",
  "322211",
  "212123",
  "212321",
  "232121",
  "111323",
  "131123",
  "131321",
  "112313",
  "132113",
  "132311",
  "211313",
  "231113",
  "231311",
  "112133",
  "112331",
  "132131",
  "113123",
  "113321",
  "133121",
  "313121",
  "211331",
  "231131",
  "213113",
  "213311",
  "213131",
  "311123",
  "311321",
  "331121",
  "312113",
  "312311",
  "332111",
  "314111",
  "221411",
  "431111",
  "111224",
  "111422",
  "121124",
  "121421",
  "141122",
  "141221",
  "112214",
  "112412",
  "122114",
  "122411",
  "142112",
  "142211",
  "241211",
  "221114",
  "413111",
  "241112",
  "134111",
  "111242",
  "121142",
  "121241",
  "114212",
  "124112",
  "124211",
  "411212",
  "421112",
  "421211",
  "212141",
  "214121",
  "412121",
  "111143",
  "111341",
  "131141",
  "114113",
  "114311",
  "411113",
  "411311",
  "113141",
  "114131",
  "311141",
  "411131",
  "211412",
  "211214",
  "211232",
];
const STOP = "2331112";
const START_B = 104;
const START_C = 105;
const CODE_C = 99;
const widthsToBits = (widths: string) => {
  let bar = true;
  let bits = "";
  for (const w of widths) {
    bits += (bar ? "1" : "0").repeat(Number(w));
    bar = !bar;
  }
  return bits;
};

/** Значения символов Code 128 (без стартового, контрольного и стоп) для текста или null. */
function code128Values(text: string, set: "auto" | "B" | "C"): number[] | null {
  if (!text || text.length > 80) return null;
  const digits = /^\d+$/.test(text);
  if (set === "C" || (set === "auto" && digits && text.length >= 4)) {
    if (!digits) return null;
    // Нечётное число цифр: первая — в наборе B, остальные парами в наборе C.
    const odd = text.length % 2 === 1;
    const head = odd ? [START_B, text.charCodeAt(0) - 32, CODE_C] : [START_C];
    const body = odd ? text.slice(1) : text;
    const pairs: number[] = [];
    for (let i = 0; i < body.length; i += 2)
      pairs.push(Number(body.slice(i, i + 2)));
    return [...head, ...pairs];
  }
  const values: number[] = [START_B];
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c < 32 || c > 126) return null;
    values.push(c - 32);
  }
  return values;
}

/** Code 128: набор C для длинных чисел, иначе B (печатные символы ASCII); null — текст не кодируется. */
export function code128(
  text: string,
  set: "auto" | "B" | "C" = "auto",
): Barcode | null {
  const values = code128Values(text, set);
  if (!values) return null;
  let sum = values[0];
  for (let i = 1; i < values.length; i++) sum += i * values[i];
  const symbols = [...values, sum % 103];
  const bits =
    symbols.map((v) => widthsToBits(C128[v])).join("") + widthsToBits(STOP);
  return { format: "code128", text, bits };
}

/** Лучший линейный код для значения: розничный код, иначе Code 128; null — не кодируется. */
export function encodeLinear(value: string): Barcode | null {
  return encodeRetail(value) ?? code128(value);
}

// ---------- SVG ----------
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Полосы одной строкой пути: подряд идущие модули объединены в один прямоугольник. */
function runsPath(bits: string, x0: number, height: number): string {
  let path = "";
  for (let i = 0; i < bits.length;) {
    if (bits[i] !== "1") {
      i++;
      continue;
    }
    let j = i;
    while (j < bits.length && bits[j] === "1") j++;
    path += `M${x0 + i} 0h${j - i}v${height}h${i - j}z`;
    i = j;
  }
  return path;
}

/**
 * Линейный штрихкод как масштабируемая картинка (только полосы: она растягивается под размер
 * этикетки, поэтому подпись цифрами печатается рядом обычным текстом). Поле по краям — 10 модулей,
 * как рекомендуют для Code 128 и EAN.
 */
export function barsSvg(code: Barcode): string {
  const quiet = 10;
  const height = 60;
  const width = code.bits.length + quiet * 2;
  return `<svg class="sfd-code" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${esc(code.text)}"><path d="${runsPath(code.bits, quiet, height)}" fill="#000" shape-rendering="crispEdges"/></svg>`;
}

// ---------- QR ----------
// По умолчанию библиотека режет каждый символ до одного байта (кириллица искажается): кодируем в UTF-8.
const encoder = new TextEncoder();
qrcode.stringToBytes = (s: string) => Array.from(encoder.encode(s));

/** Матрица QR (true — тёмный модуль) для текста в UTF-8; null — текст не помещается. */
export function qrMatrix(text: string): boolean[][] | null {
  if (!text) return null;
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  try {
    qr.make();
  } catch {
    return null;
  }
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) =>
    Array.from({ length: n }, (_, c) => qr.isDark(r, c)),
  );
}

export function qrSvg(text: string): string | null {
  const m = qrMatrix(text);
  if (!m) return null;
  const quiet = 4;
  const size = m.length + quiet * 2;
  let path = "";
  m.forEach((row, r) => {
    for (let c = 0; c < row.length;) {
      if (!row[c]) {
        c++;
        continue;
      }
      let end = c;
      while (end < row.length && row[end]) end++;
      path += `M${c + quiet} ${r + quiet}h${end - c}v1h${c - end}z`;
      c = end;
    }
  });
  return `<svg class="sfd-code sfd-qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(text)}"><path d="${path}" fill="#000" shape-rendering="crispEdges"/></svg>`;
}
