// Проход 3: расширенная сверка быстрого пути Decimal.parseLoose с прежней реализацией — 3 000 000 случайных строк
// из трёх алфавитов (короткие «грязные», длинные числа с группами, смесь с единицами). Печатает число расхождений.
import { Decimal } from "../../../../src/core/table/decimal.ts";

function reference(text: string): Decimal | null {
  let t = text.trim();
  let negative = false;
  const paren = t.match(/^\(([^()]*)\)$/);
  if (paren) {
    negative = true;
    t = paren[1];
  }
  const found = [...t.matchAll(/[.,]?\d(?:[\d.,\s  ]*\d)?/g)];
  if (found.length !== 1) return null;
  const token = found[0];
  const start = token.index ?? 0;
  const minuses = (s: string) => (s.match(/[-−]/g) ?? []).length;
  const before = t.slice(0, start);
  if (minuses(t.slice(start + token[0].length)) > 0 || minuses(before) > 1) return null;
  if (minuses(before) === 1) {
    if (negative) return null;
    negative = true;
  }
  const value = Decimal.parse(token[0]);
  return value && (negative ? value.neg() : value);
}
let s = 12345;
const next = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
const alphabets = [
  ["0", "1", "9", ".", ",", " ", "-", "+", "−", "(", ")", "\t", " "],
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "0", "0", ".", ",", " "],
  ["1", "5", "0", ",", ".", " ", "грн", "$", "€", "шт", "кг", "-", "−", "(", ")", "+", "x", "/", "%", "№", "~"],
];
let diffs = 0;
const examples: string[] = [];
const show = (d: Decimal | null) => (d === null ? "null" : d.toString());
const started = Date.now();
for (let i = 0; i < 3_000_000; i++) {
  const alphabet = alphabets[i % 3];
  const length = 1 + Math.floor(next() * (i % 3 === 1 ? 16 : 10));
  let text = "";
  for (let k = 0; k < length; k++) text += alphabet[Math.floor(next() * alphabet.length)];
  const a = show(Decimal.parseLoose(text));
  const b = show(reference(text));
  if (a !== b) {
    diffs++;
    if (examples.length < 10) examples.push(`${JSON.stringify(text)}: ${a} ≠ ${b}`);
  }
}
console.log(`строк: 3 000 000, расхождений: ${diffs}, ${Date.now() - started} мс`);
for (const e of examples) console.log("  " + e);
process.exit(diffs ? 1 : 0);
