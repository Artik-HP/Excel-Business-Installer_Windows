// Единый алгоритм поиска по тексту для базы и окна. Модуль без зависимостей: его подключают и ядро (SQL-запросы
// через функцию `storeflow_fold`), и экран (фильтры в уже загруженных списках), поэтому «чай черный» находит
// «Чай чёрный» везде одинаково.

/**
 * Свёртка: NFKC, нижний регистр и «ё» → «е». Украинские «ґ», «є», «і», «ї» и буква «й» остаются
 * самостоятельными: смешиваются только «е» и «ё». Одну и ту же функцию применяют к значению и к запросу.
 */
export const searchFold = (value: string): string =>
  value.normalize("NFKC").toLowerCase().replaceAll("ё", "е");

/** Запрос в виде, пригодном для сравнения: свёрнутый, без пробелов по краям, серии пробелов сжаты. */
export const foldQuery = (search: string): string =>
  searchFold(search).trim().replace(/\s+/g, " ");

/**
 * LIKE-шаблон «содержит» для столбца, свёрнутого через `storeflow_fold`. Служебные символы %, _ и \ ищутся как
 * обычные (запрос подаётся с ESCAPE '\').
 */
export const likePattern = (search: string): string =>
  "%" + foldQuery(search).replace(/[\\%_]/g, "\\$&") + "%";

/** Содержит ли текст запрос по тем же правилам, что и поиск в базе (для фильтров в уже загруженных списках). */
export const matchesSearch = (text: string, search: string): boolean =>
  searchFold(text).includes(foldQuery(search));
