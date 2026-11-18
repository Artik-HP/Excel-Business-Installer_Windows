import fs from "node:fs";
import path from "node:path";

// Чистые функции автоматизации: расписание, маски файлов, имена выходных файлов.

/** Момент «ЧЧ:ММ» на календарный день `day` (местное время). */
export function slotOf(day: Date, time: string): Date {
  const [h, m] = time.split(":").map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0);
}

/**
 * Пора ли запускать «ежедневно в ЧЧ:ММ». Сегодняшнее время наступило, день недели подходит и с
 * последнего запуска оно ещё не отрабатывало. Если программу открыли позже, запуск наверстывается
 * один раз за день.
 */
export function dailyDue(
  now: Date,
  last: Date | null,
  time: string,
  weekdays: number[],
): boolean {
  const slot = slotOf(now, time);
  return (
    weekdays.includes(slot.getDay()) &&
    now.getTime() >= slot.getTime() &&
    (!last || last.getTime() < slot.getTime())
  );
}

/** Пора ли запускать «каждые N минут». */
export function intervalDue(
  now: Date,
  last: Date | null,
  minutes: number,
): boolean {
  return !last || now.getTime() - last.getTime() >= minutes * 60_000;
}

/** Ближайший ещё не отработавший календарный слот в местном времени. */
export function nextDailySlot(now: Date, last: Date | null, time: string, weekdays: number[]): Date | null {
  if (dailyDue(now, last, time, weekdays)) return now;
  const day = new Date(last && last > now ? last : now);
  for (let i = 0; i <= 7; i++, day.setDate(day.getDate() + 1)) {
    const slot = slotOf(day, time);
    if (weekdays.includes(day.getDay()) && slot >= now && (!last || slot > last)) return slot;
  }
  return null;
}

/**
 * Совпадение имени с маской: «*» — любая последовательность, «?» — один символ, регистр не важен.
 * Алгоритм с возвратом только к последней «*» работает за O(n·m), без регулярных выражений.
 */
export function wildcardMatch(name: string, pattern: string): boolean {
  const n = name.toLowerCase();
  const p = pattern.toLowerCase();
  let i = 0;
  let j = 0;
  let star = -1;
  let mark = 0;
  while (i < n.length) {
    if (j < p.length && (p[j] === "?" || p[j] === n[i])) {
      i++;
      j++;
    } else if (j < p.length && p[j] === "*") {
      star = j++;
      mark = i;
    } else if (star >= 0) {
      j = star + 1;
      i = ++mark;
    } else return false;
  }
  while (j < p.length && p[j] === "*") j++;
  return j === p.length;
}

/** Подставляет {имя} значениями из `vars`; неизвестные подстановки остаются как есть. */
export function fillTemplate(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    Object.hasOwn(vars, key) ? String(vars[key]) : whole,
  );
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
/** Безопасное имя файла: без разделителей пути и запрещённых символов, не зарезервированное в Windows. */
export function safeFileName(name: string): string {
  let s = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .replace(/[. ]+$/, "")
    .slice(0, 100)
    .trim();
  if (!s) s = "file";
  return RESERVED.test(s) ? "_" + s : s;
}

/** Свободное имя в папке: «имя.ext», затем «имя (2).ext» и так далее; существующие файлы не затрагиваются. */
export function uniqueFile(dir: string, base: string, ext: string): string {
  const stem = safeFileName(base);
  for (let n = 1; n < 10_000; n++) {
    const candidate = path.join(
      dir,
      n === 1 ? `${stem}.${ext}` : `${stem} (${n}).${ext}`,
    );
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error("Не удалось подобрать свободное имя файла");
}
