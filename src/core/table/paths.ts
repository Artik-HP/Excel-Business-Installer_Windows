import fs from "node:fs";
import path from "node:path";
import { readExtensions } from "./formats.js";

const allowed = new Set<string>([...readExtensions, "htm"]);

/**
 * Проверка пути файла, перетащенного пользователем в окно. Допускается только полный
 * локальный путь вида C:\... к обычному файлу поддерживаемого типа. Сетевые UNC-пути
 * (\\сервер\ресурс) и пути устройств (\\.\, \\?\) запрещены: обращение к чужому серверу
 * раскрывало бы данные аутентификации NTLM. Возвращает канонический путь (realpath).
 * Набор расширений задаёт вызывающий: таблицы для Excel, таблицы и текст для вложений чата.
 */
export async function validateDroppedPath(
  input: string,
  extensions: ReadonlySet<string> = allowed,
): Promise<string> {
  if (input.includes("\0")) throw new Error("Недопустимый путь");
  const normalized = path.win32.normalize(input);
  if (normalized.startsWith("\\\\"))
    throw new Error("Сетевые пути (UNC) и пути устройств не поддерживаются");
  if (!/^[A-Za-z]:\\/.test(normalized))
    throw new Error("Нужен полный локальный путь к файлу");
  const extension = path.win32.extname(normalized).slice(1).toLowerCase();
  if (!extensions.has(extension))
    throw new Error("Этот тип файла не поддерживается");
  const stat = await fs.promises.stat(normalized).catch(() => null);
  if (!stat?.isFile()) throw new Error("Файл не найден");
  return fs.promises.realpath(normalized);
}
