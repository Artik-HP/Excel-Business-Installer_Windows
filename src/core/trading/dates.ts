/** Calendar arithmetic is independent of the machine's UTC offset and DST. */
export function calendarDay(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new Error("Укажите действительную дату ГГГГ-ММ-ДД");
  const date = new Date(value + "T00:00:00.000Z");
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  )
    throw new Error("Укажите действительную дату ГГГГ-ММ-ДД");
  return date.getTime() / 86400000;
}
