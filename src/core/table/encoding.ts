// Определение и декодирование кодировок текстовых таблиц: UTF-8, UTF-8 BOM, Windows-1251,
// UTF-16 (по BOM) и DOS-866. Остальное — выбор пользователя.
export type Encoding =
  "utf-8" | "windows-1251" | "utf-16le" | "utf-16be" | "ibm866" | "koi8-u";
export type EncodingChoice = Encoding | "auto";
export const encodingChoices: EncodingChoice[] = [
  "auto",
  "utf-8",
  "windows-1251",
  "utf-16le",
  "utf-16be",
  "ibm866",
  "koi8-u",
];
export type Detected = { encoding: Encoding; bom: boolean };

export function detectEncoding(sample: Uint8Array): Detected {
  if (
    sample.length >= 3 &&
    sample[0] === 0xef &&
    sample[1] === 0xbb &&
    sample[2] === 0xbf
  )
    return { encoding: "utf-8", bom: true };
  if (sample.length >= 2 && sample[0] === 0xff && sample[1] === 0xfe)
    return { encoding: "utf-16le", bom: true };
  if (sample.length >= 2 && sample[0] === 0xfe && sample[1] === 0xff)
    return { encoding: "utf-16be", bom: true };
  // UTF-16 без BOM: много нулевых байт на чётных/нечётных позициях.
  if (sample.length >= 8) {
    let even = 0;
    let odd = 0;
    const n = Math.min(sample.length, 4096);
    for (let i = 0; i < n; i++) {
      if (sample[i] !== 0) continue;
      if (i % 2) odd++;
      else even++;
    }
    if (odd > n / 4 && even === 0) return { encoding: "utf-16le", bom: false };
    if (even > n / 4 && odd === 0) return { encoding: "utf-16be", bom: false };
  }
  try {
    // stream: обрезанный на границе пробы многобайтный символ не считается ошибкой
    new TextDecoder("utf-8", { fatal: true }).decode(sample, { stream: true });
    return { encoding: "utf-8", bom: false };
  } catch {
    return { encoding: "windows-1251", bom: false };
  }
}
export function resolveEncoding(
  choice: EncodingChoice | undefined,
  sample: Uint8Array,
): Detected {
  const detected = detectEncoding(sample);
  if (!choice || choice === "auto") return detected;
  return {
    encoding: choice,
    bom: detected.bom && choice === detected.encoding,
  };
}
export function decodeAll(data: Uint8Array, encoding: Encoding): string {
  return new TextDecoder(encoding).decode(data); // BOM снимается декодером
}
/** Кодирование для записи. Для windows-1251 символы вне кодировки заменяются на «?». */
export function encodeText(
  text: string,
  encoding: Encoding,
  bom: boolean,
): Buffer {
  switch (encoding) {
    case "utf-8":
      return Buffer.concat([
        bom ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0),
        Buffer.from(text, "utf8"),
      ]);
    case "utf-16le":
      return Buffer.concat([
        bom ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0),
        Buffer.from(text, "utf16le"),
      ]);
    case "utf-16be": {
      const le = Buffer.from(text, "utf16le");
      le.swap16();
      return Buffer.concat([
        bom ? Buffer.from([0xfe, 0xff]) : Buffer.alloc(0),
        le,
      ]);
    }
    default:
      return encodeSingleByte(text, encoding);
  }
}
const tables = new Map<Encoding, Map<string, number>>();
function reverseTable(encoding: Encoding): Map<string, number> {
  let table = tables.get(encoding);
  if (!table) {
    table = new Map();
    const decoder = new TextDecoder(encoding);
    for (let b = 0; b < 256; b++) {
      const ch = decoder.decode(Uint8Array.of(b));
      if (!table.has(ch)) table.set(ch, b);
    }
    tables.set(encoding, table);
  }
  return table;
}
function encodeSingleByte(text: string, encoding: Encoding): Buffer {
  const table = reverseTable(encoding);
  const out = Buffer.alloc(text.length);
  let n = 0;
  for (const ch of text) {
    const b = table.get(ch);
    // символ вне кодировки (в том числе суррогатная пара) заменяется одним знаком «?»
    out[n++] = ch.length > 1 || b === undefined ? 0x3f : b;
  }
  return out.subarray(0, n);
}
/** Можно ли без потерь записать текст в кодировке (для предупреждения пользователя). */
export function canEncode(text: string, encoding: Encoding): boolean {
  if (encoding.startsWith("utf")) return true;
  const table = reverseTable(encoding);
  for (const ch of text) if (!table.has(ch)) return false;
  return true;
}
