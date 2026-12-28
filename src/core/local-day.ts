/** Местный календарный день «ГГГГ-ММ-ДД». Срез ISO-строки дал бы день по UTC: ночью это ещё вчера. */
export const localDay = (d: Date = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
