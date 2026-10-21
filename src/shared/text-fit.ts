// Без зависимостей: попадает и в ядро, и в окно.

/**
 * Текст не длиннее `max` знаков. Более длинный не обрезается молча: заканчивается пометкой `mark`, иначе читатель принял бы
 * неполный текст за полный. Итог (вместе с пометкой) не длиннее `max`; пара суррогатов (эмодзи) на границе не разрывается.
 */
export function fitText(text: string, max: number, mark = "…"): string {
  if (text.length <= max) return text;
  let end = Math.max(0, max - mark.length);
  const last = text.charCodeAt(end - 1);
  if (end > 0 && last >= 0xd800 && last <= 0xdbff) end--;
  return text.slice(0, end) + mark;
}
