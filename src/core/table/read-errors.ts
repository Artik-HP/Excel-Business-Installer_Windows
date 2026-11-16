import path from "node:path";
import { humanizeFileError } from "../errors.js";

/**
 * Читатели форматов опираются на сторонние библиотеки, и повреждённый файл заставляет их говорить на своём
 * языке: «Cannot read properties of undefined», «readTagExp returned undefined», «The encoded data was not
 * valid». Наши собственные ошибки написаны по-русски, поэтому всё, что без кириллицы, — это чужая ошибка:
 * пользователю она подаётся как понятное сообщение о повреждённом файле, а техническая причина остаётся в конце.
 */
const ours = /[А-Яа-яЁёІіЇїЄєҐґ]/;
export function friendlyReadError(error: unknown, file?: string): Error {
  const message = error instanceof Error ? error.message : String(error);
  // Занят, нет доступа, не найден: файл при этом не повреждён, и сообщение о повреждении только сбивает с толку.
  // Проверяется раньше «нашего» русского текста: в сообщении Node может быть кириллический путь.
  const system = humanizeFileError(message);
  if (system) return new Error(system, { cause: error });
  if (ours.test(message)) return error instanceof Error ? error : new Error(message);
  const detail = message.length > 140 ? message.slice(0, 140) + "…" : message;
  const name = file ? "«" + path.basename(file) + "»" : "файл";
  return new Error(
    `Не удалось прочитать ${name}: файл повреждён или не соответствует своему формату. Техническая причина: ${detail}`,
  );
}
