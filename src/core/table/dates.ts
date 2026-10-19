// Разбор дат из таблиц. Календарная дата проверяется строго (31.02 — ошибка, а не март).
export type ParsedDate = {
  year: number;
  month: number;
  day: number;
  /** Время, если оно было в источнике (иначе null). */
  hour: number | null;
  minute: number | null;
  second: number | null;
};
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

export function isRealDate(year: number, month: number, day: number): boolean {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1)
    return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCFullYear(year); // годы 0–99 не должны превращаться в 19xx
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}
function make(
  year: number,
  month: number,
  day: number,
  time?: (string | undefined)[],
): ParsedDate | null {
  if (!isRealDate(year, month, day)) return null;
  let hour: number | null = null;
  let minute: number | null = null;
  let second: number | null = null;
  if (time && time[0] !== undefined) {
    hour = Number(time[0]);
    minute = Number(time[1]);
    second = time[2] ? Number(time[2]) : 0;
    if (hour > 23 || minute > 59 || second > 59) return null;
  }
  return { year, month, day, hour, minute, second };
}
/**
 * Поддерживаются: ГГГГ-ММ-ДД, ДД.ММ.ГГГГ, ДД/ММ/ГГГГ, ДД-ММ-ГГГГ, ДД.ММ.ГГ (00–69 → 20xx),
 * ISO 8601 с временем и часовым поясом, все — с необязательным временем «ЧЧ:ММ[:СС]».
 * Месяц/день в американском порядке (ММ/ДД/ГГГГ) НЕ угадывается: «03/04/2026» — 3 апреля.
 */
export function parseDate(text: string): ParsedDate | null {
  const t = text.trim();
  if (!t) return null;
  let m = t.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/,
  );
  if (m) return make(Number(m[1]), Number(m[2]), Number(m[3]), m.slice(4, 7));
  m = t.match(
    /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (m) {
    let year = Number(m[3]);
    if (m[3].length === 2) year += year < 70 ? 2000 : 1900;
    return make(year, Number(m[2]), Number(m[1]), m.slice(4, 7));
  }
  return null;
}
export function toIso(date: ParsedDate, withTime = false): string {
  const day = `${pad(date.year, 4)}-${pad(date.month)}-${pad(date.day)}`;
  return withTime && date.hour !== null
    ? `${day}T${pad(date.hour)}:${pad(date.minute ?? 0)}:${pad(date.second ?? 0)}`
    : day;
}
const DATE_TOKEN =
  /YYYY|ГГГГ|yyyy|гггг|YY|ГГ|yy|гг|MM|ММ|mm|мм|DD|ДД|dd|дд|HH|ЧЧ|hh|чч|SS|СС|ss|сс/g;
type DateToken = "year4" | "year2" | "month" | "monthOrMinute" | "day" | "hour" | "second";
function tokenKind(token: string): DateToken {
  const c = token[0];
  if ("YyГг".includes(c)) return token.length === 4 ? "year4" : "year2";
  // Заглавные ММ/MM — месяц (как в «ДД.ММ.ГГГГ»); строчные mm/мм — как в Excel: минуты рядом с часами и секундами, иначе месяц.
  if (c === "M" || c === "М") return "month";
  if (c === "m" || c === "м") return "monthOrMinute";
  if ("DdДд".includes(c)) return "day";
  if ("HhЧч".includes(c)) return "hour";
  return "second";
}
/**
 * Формат вида «ДД.ММ.ГГГГ», «ГГГГ-ММ-ДД», «DD/MM/YYYY». Понимает и привычную запись Excel:
 * «dd.mm.yyyy», «yyyy-mm-dd», «hh:mm:ss». Строчное «mm» — минуты, если рядом час или секунды
 * («hh:mm», «mm:ss»), иначе месяц. Прочий текст в шаблоне выводится как есть.
 */
export function formatDate(date: ParsedDate, pattern: string): string {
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
      out +=
        kinds[i - 1] === "hour" || kinds[i + 1] === "second"
          ? pad(date.minute ?? 0)
          : pad(date.month);
    else if (kind === "day") out += pad(date.day);
    else if (kind === "hour") out += pad(date.hour ?? 0);
    else out += pad(date.second ?? 0);
  });
  return out + pattern.slice(last);
}
/** Число дней с 1970-01-01 (UTC, без времени): для сравнения и арифметики. */
export function dayNumber(date: ParsedDate): number {
  const d = new Date(Date.UTC(2000, date.month - 1, date.day));
  d.setUTCFullYear(date.year);
  return Math.floor(d.getTime() / 86_400_000);
}
export function fromDayNumber(days: number): ParsedDate {
  const d = new Date(days * 86_400_000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: null,
    minute: null,
    second: null,
  };
}
/** Сегодняшняя дата по местному времени. */
export function today(): ParsedDate {
  const d = new Date();
  return {
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    day: d.getDate(),
    hour: null,
    minute: null,
    second: null,
  };
}
