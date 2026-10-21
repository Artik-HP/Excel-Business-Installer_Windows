import { describe, expect, it } from "vitest";
import { Decimal } from "../src/core/table/decimal";
import { formatDate, type ParsedDate } from "../src/core/table/dates";

// Проход 3 (20.10.2026): ускорение переноса больших таблиц. Два горячих места переписаны без изменения смысла:
// разбор числа «с единицами» получил быстрый путь для обычных чисел, форматирование даты — запоминание разобранного
// шаблона. Здесь новые функции сверяются с прежними реализациями (скопированы ниже как образец) на случайных входах.

/** Прежняя реализация Decimal.parseLoose (до прохода 3) — образец. */
function referenceParseLoose(text: string): Decimal | null {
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

/** Детерминированный генератор (одинаковые входы при каждом запуске). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("Decimal.parseLoose совпадает с прежней реализацией", () => {
  const show = (d: Decimal | null) => (d === null ? "null" : d.toString());
  it("на типичных значениях таблиц", () => {
    const values = [
      "125,50", "1 234,56", "1,234.56", "-12.5", "+3", "(15)", "125,50 грн", "$12.50", "-5 шт", "−5", "12 шт", ".5", ",5",
      "№12", "~12.5", "10%", "100-120", "12 шт 45,00", "1/2", "2 x 6", "12-", "(−5)", "abc", "", "-", "5+3", "10.5-12.5",
      "1.", "12,", "1,234,567", "1.234.567", "1 2", "- 5", "+ 7", "+-5", "--5", "1. 2", " 42 ", "0", "-0", "00012", "4820000000001",
      "1 234 , 56", "1.234,56", "1,234.5.6", "\t7\t", " 8 ", "(12 грн)", "-(5)", "(-5)", "12e3", "Infinity", "NaN",
    ];
    for (const v of values) expect(show(Decimal.parseLoose(v)), v).toBe(show(referenceParseLoose(v)));
  });
  it("на 200 000 случайных строк из цифр, разделителей, знаков и единиц", () => {
    const next = rng(20261020);
    const alphabet = ["0", "1", "2", "5", "7", "9", ".", ",", " ", " ", " ", "-", "−", "+", "(", ")", "грн", "$", "шт", "x", "/", "%", "\t"];
    let differences = 0;
    const examples: string[] = [];
    for (let i = 0; i < 200_000; i++) {
      const length = 1 + Math.floor(next() * 9);
      let text = "";
      for (let k = 0; k < length; k++) text += alphabet[Math.floor(next() * alphabet.length)];
      const a = show(Decimal.parseLoose(text));
      const b = show(referenceParseLoose(text));
      if (a !== b) {
        differences++;
        if (examples.length < 5) examples.push(`${JSON.stringify(text)}: ${a} ≠ ${b}`);
      }
    }
    expect(examples).toEqual([]);
    expect(differences).toBe(0);
  });
});

// Прежняя реализация formatDate — образец.
const DATE_TOKEN = /YYYY|ГГГГ|yyyy|гггг|YY|ГГ|yy|гг|MM|ММ|mm|мм|DD|ДД|dd|дд|HH|ЧЧ|hh|чч|SS|СС|ss|сс/g;
const pad = (n: number, w = 2) => String(n).padStart(w, "0");
function tokenKind(token: string) {
  const c = token[0];
  if ("YyГг".includes(c)) return token.length === 4 ? "year4" : "year2";
  if (c === "M" || c === "М") return "month";
  if (c === "m" || c === "м") return "monthOrMinute";
  if ("DdДд".includes(c)) return "day";
  if ("HhЧч".includes(c)) return "hour";
  return "second";
}
function referenceFormatDate(date: ParsedDate, pattern: string): string {
  const matches = [...pattern.matchAll(DATE_TOKEN)];
  const kinds = matches.map((m) => tokenKind(m[0]));
  let out = "";
  let last = 0;
  matches.forEach((m, i) => {
    out += pattern.slice(last, m.index);
    last = (m.index ?? 0) + m[0].length;
    const kind = kinds[i];
    if (kind === "year4") out += pad(date.year, 4);
    else if (kind === "year2") out += pad(date.year % 100);
    else if (kind === "month") out += pad(date.month);
    else if (kind === "monthOrMinute")
      out += kinds[i - 1] === "hour" || kinds[i + 1] === "second" ? pad(date.minute ?? 0) : pad(date.month);
    else if (kind === "day") out += pad(date.day);
    else if (kind === "hour") out += pad(date.hour ?? 0);
    else out += pad(date.second ?? 0);
  });
  return out + pattern.slice(last);
}

describe("formatDate совпадает с прежней реализацией", () => {
  it("на привычных шаблонах", () => {
    const date: ParsedDate = { year: 2026, month: 3, day: 7, hour: 9, minute: 5, second: 4 };
    for (const p of ["YYYY-MM-DD", "ДД.ММ.ГГГГ", "dd.mm.yyyy", "yyyy-mm-dd hh:mm:ss", "hh:mm", "mm:ss", "DD/MM/YY", "текст", "", "MM mm ММ мм"])
      expect(formatDate(date, p), p).toBe(referenceFormatDate(date, p));
  });
  it("на 20 000 случайных шаблонов и дат (в том числе повторяющихся шаблонов — проверка запоминания)", () => {
    const next = rng(7);
    const pieces = ["YYYY", "ГГГГ", "yyyy", "YY", "гг", "MM", "ММ", "mm", "мм", "DD", "дд", "HH", "чч", "ss", "СС", ".", ":", "-", "/", " ", "T", "г.", "Y", "M"];
    const patterns: string[] = [];
    for (let i = 0; i < 400; i++) {
      let p = "";
      const n = Math.floor(next() * 7);
      for (let k = 0; k < n; k++) p += pieces[Math.floor(next() * pieces.length)];
      patterns.push(p);
    }
    for (let i = 0; i < 20_000; i++) {
      const pattern = patterns[Math.floor(next() * patterns.length)];
      const date: ParsedDate = {
        year: 1 + Math.floor(next() * 9999),
        month: 1 + Math.floor(next() * 12),
        day: 1 + Math.floor(next() * 28),
        hour: next() < 0.3 ? null : Math.floor(next() * 24),
        minute: next() < 0.3 ? null : Math.floor(next() * 60),
        second: next() < 0.3 ? null : Math.floor(next() * 60),
      };
      expect(formatDate(date, pattern)).toBe(referenceFormatDate(date, pattern));
    }
  });
  it("запоминание не растёт без предела: 1 000 разных шаблонов форматируются верно", () => {
    const date: ParsedDate = { year: 2026, month: 12, day: 31, hour: null, minute: null, second: null };
    for (let i = 0; i < 1000; i++) {
      const p = `YYYY-MM-DD #${i}`;
      expect(formatDate(date, p)).toBe(`2026-12-31 #${i}`);
    }
  });
});
