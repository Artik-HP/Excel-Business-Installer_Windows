import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  ATTACHMENT_CHARS,
  CHAT_ATTACHMENTS,
  attachmentTableExtensions,
  type ChatAttachment,
} from "../../shared/assistant-chat.js";
import type { ExcelSheet } from "../../shared/contracts.js";
import { decodeAll, resolveEncoding } from "../table/encoding.js";
import { readTableFile } from "../table/formats.js";

// Вложения чата: файл читается локально, модели уходит только сокращённый текст.
// Путь выбрал пользователь в системном диалоге или перетаскиванием (проверено в main).

/** Больше этого размера файл не читается: модели всё равно уходят первые знаки. */
export const ATTACHMENT_BYTES = 10 * 1024 * 1024;
const SHEET_GAP = "\n\n";

/** Обрезка без разрыва суррогатной пары (эмодзи, редкие иероглифы). */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = /[\uD800-\uDBFF]/.test(text[max - 1]) ? max - 1 : max;
  return text.slice(0, end);
}
const cell = (value: string) => value.replace(/[\t\r\n]+/g, " ").trim();

/**
 * Сколько знаков текста достаётся каждому листу книги. Сумма не превышает total,
 * порядок совпадает с порядком листов.
 */
export function sheetBudgets(sheets: ExcelSheet[], total: number): number[] {
  // TODO(human): выбрать правило распределения бюджета между листами.
  return sheets.map(() => Math.floor(total / sheets.length));
}

/** Лист как TSV: строка с именем, заголовки и строки данных, пока помещаются. */
export function sheetText(
  sheet: ExcelSheet,
  budget: number,
): { text: string; complete: boolean } {
  const lines = [
    `# Sheet: ${cell(sheet.name)}; rows: ${sheet.rows.length}`,
    sheet.headers.map(cell).join("\t"),
  ];
  let used = lines[0].length + 1 + lines[1].length;
  let shown = 0;
  for (const row of sheet.rows) {
    const line = row.map(cell).join("\t");
    if (line.trim()) {
      if (used + 1 + line.length > budget) break;
      lines.push(line);
      used += 1 + line.length;
    }
    shown++;
  }
  return {
    text: cut(lines.join("\n"), budget),
    complete: used <= budget && shown === sheet.rows.length,
  };
}

async function readTable(file: string, name: string): Promise<ChatAttachment> {
  const { sheets } = await readTableFile(file);
  const filled = sheets.filter(
    (s) => s.rows.length > 0 || s.headers.some((h) => h.trim()),
  );
  if (!filled.length) throw new Error(`В файле «${name}» нет данных`);
  const budgets = sheetBudgets(
    filled,
    ATTACHMENT_CHARS - (filled.length - 1) * SHEET_GAP.length,
  );
  const parts = filled.map((s, i) =>
    sheetText(s, Math.max(0, budgets[i] ?? 0)),
  );
  const text = cut(
    parts
      .map((p) => p.text)
      .filter(Boolean)
      .join(SHEET_GAP),
    ATTACHMENT_CHARS,
  );
  if (!text) throw new Error(`В файле «${name}» нет данных`);
  return {
    name,
    kind: "table",
    text,
    rows: filled.reduce((n, s) => n + s.rows.length, 0),
    truncated: parts.some((p) => !p.complete),
  };
}

async function readText(file: string, name: string): Promise<ChatAttachment> {
  const data = await fsp.readFile(file);
  const { encoding } = resolveEncoding(undefined, data.subarray(0, 262144));
  const text = decodeAll(data, encoding).replace(/\r\n?/g, "\n").trim();
  // Нулевые и управляющие байты: это двоичный файл с текстовым расширением.
  if (/[\x00-\x08\x0E-\x1F]/.test(text.slice(0, 8192)))
    throw new Error(`Файл «${name}» не похож на текстовый`);
  if (!text) throw new Error(`Файл «${name}» пуст`);
  return {
    name,
    kind: "text",
    text: cut(text, ATTACHMENT_CHARS),
    truncated: text.length > ATTACHMENT_CHARS,
  };
}

export async function readAttachment(file: string): Promise<ChatAttachment> {
  const name = path.basename(file).slice(0, 200);
  const stat = await fsp.stat(file);
  if (!stat.isFile()) throw new Error(`«${name}» не является файлом`);
  if (stat.size > ATTACHMENT_BYTES)
    throw new Error(
      `Файл «${name}» больше 10 МБ: прикрепите файл поменьше или откройте его в разделе «Excel»`,
    );
  const extension = path.extname(file).slice(1).toLowerCase();
  return attachmentTableExtensions.includes(extension)
    ? readTable(file, name)
    : readText(file, name);
}

/** Файлы читаются по очереди: в памяти одновременно только одна книга. */
export async function readAttachments(
  files: string[],
): Promise<ChatAttachment[]> {
  if (files.length > CHAT_ATTACHMENTS)
    throw new Error(
      `К одному сообщению можно прикрепить не больше ${CHAT_ATTACHMENTS} файлов`,
    );
  const result: ChatAttachment[] = [];
  for (const file of files) result.push(await readAttachment(file));
  return result;
}

// Пути прикреплённых файлов знает только worker: окно и модель получают номер (id).
// Реестр живёт до перезапуска программы; после него файл прикрепляют снова.
export type AttachmentSource = {
  path: string;
  size: number;
  mtimeMs: number;
  principal?: string;
};
const REGISTRY_LIMIT = 100;
const registries = new WeakMap<object, Map<string, AttachmentSource>>();

export async function attachFiles(
  owner: object,
  files: string[],
  principal?: string,
): Promise<ChatAttachment[]> {
  // Отпечаток снимается до чтения: если файл изменят во время чтения, позднее он не совпадёт,
  // и правка не будет применена к содержимому, которого модель не видела.
  const stats = await Promise.all(files.map((file) => fsp.stat(file)));
  const read = await readAttachments(files);
  const registry = registries.get(owner) ?? new Map();
  registries.set(owner, registry);
  const result: ChatAttachment[] = [];
  for (const [i, attachment] of read.entries()) {
    const stat = stats[i];
    const id = randomUUID();
    registry.set(id, {
      path: files[i],
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      principal,
    });
    result.push({ ...attachment, id });
  }
  while (registry.size > REGISTRY_LIMIT)
    registry.delete(registry.keys().next().value!);
  return result;
}

/** Исходный файл вложения, если он принадлежит этому пользователю и не менялся. */
export async function attachmentSource(
  owner: object,
  id: string,
  principal?: string,
): Promise<AttachmentSource> {
  const source = registries.get(owner)?.get(id);
  if (!source || source.principal !== principal)
    throw new Error(
      "Файл больше не доступен: прикрепите его к сообщению снова",
    );
  const stat = await fsp.stat(source.path).catch(() => null);
  if (
    !stat?.isFile() ||
    stat.size !== source.size ||
    stat.mtimeMs !== source.mtimeMs
  )
    throw new Error(
      "Файл изменился или удалён после прикрепления: прикрепите его снова",
    );
  return source;
}
