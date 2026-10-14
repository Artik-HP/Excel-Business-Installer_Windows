import type { DocLang, DocNumber } from "../../shared/documents.js";
import { label, locales, type DocKey } from "./strings.js";

// Форматирование чисел и дат в языке документа. Деньги — копейки, количества — тысячные доли.
export type Fmt = {
  currency: string;
  money(kopecks: number): string;
  qty(thousandths: number): string;
  int(n: number): string;
  /** Процент из сотых долей процента (2500 → 25 %). */
  percent(bp: number): string;
  /** Число с фиксированным числом знаков после запятой, без знака валюты. */
  decimal(n: number, digits: number): string;
  date(iso: string | Date): string;
  dateTime(iso: string | Date): string;
  weekday(index: number): string;
  unit(unit: string): string;
  moneyCell(kopecks: number): DocNumber;
  qtyCell(thousandths: number): DocNumber;
  intCell(n: number): DocNumber;
  percentCell(bp: number): DocNumber;
};

export function makeFmt(lang: DocLang, currency: string): Fmt {
  const locale = locales[lang];
  const moneyF = new Intl.NumberFormat(locale, { style: "currency", currency });
  const qtyF = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const intF = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const pctF = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const dateF = new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  const dateTimeF = new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const weekdayF = new Intl.DateTimeFormat(locale, { weekday: "short" });
  const money = (kop: number) => moneyF.format(kop / 100);
  const qty = (th: number) => qtyF.format(th / 1000);
  const int = (n: number) => intF.format(n);
  const percent = (bp: number) => `${pctF.format(bp / 100)}%`;
  const units: Record<string, DocKey> = {
    pcs: "unit_pcs",
    kg: "unit_kg",
    l: "unit_l",
  };
  return {
    currency,
    money,
    qty,
    int,
    percent,
    decimal: (n, digits) =>
      new Intl.NumberFormat(locale, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(n),
    date: (iso) => dateF.format(new Date(iso)),
    dateTime: (iso) => dateTimeF.format(new Date(iso)),
    // 2023-01-01 — воскресенье, поэтому индекс 0 совпадает с strftime/JS (0 — воскресенье).
    weekday: (index) => weekdayF.format(new Date(2023, 0, 1 + index)),
    unit: (unit) => (units[unit] ? label(lang, units[unit]) : unit),
    moneyCell: (kop) => ({ n: kop / 100, text: money(kop), fmt: "money" }),
    qtyCell: (th) => ({ n: th / 1000, text: qty(th), fmt: "qty" }),
    intCell: (n) => ({ n, text: int(n), fmt: "int" }),
    percentCell: (bp) => ({ n: bp / 10000, text: percent(bp), fmt: "percent" }),
  };
}
