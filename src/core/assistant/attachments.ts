import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { createReadStream } from "node:fs";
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
  // Длина cell(value) без создания копии потенциально очень большой ячейки.
  const cellLength = (value: string): number => {
    let length = 0;
    let spaces = 0;
    let separator = false;
    for (let i = 0; i < value.length; i++) {
      const char = value[i];
      const control = char === "\t" || char === "\r" || char === "\n";
      if (control && separator) continue;
      separator = control;
      if (control || /\s/.test(char)) {
        if (length) spaces++;
      } else {
        length += spaces + 1;
        spaces = 0;
      }
    }
    return length;
  };
  const lineLength = (values: string[]): number =>
    values.reduce((n, value) => n + cellLength(value), 0) +
    Math.max(0, values.length - 1);
  const headers = sheets.map(
    (sheet) =>
      "# Sheet: ".length +
      cellLength(sheet.name) +
      "; rows: ".length +
      String(sheet.rows.length).length +
      1 +
      lineLength(sheet.headers),
  );
  const needs = sheets.map((sheet, i) => {
    let length = headers[i];
    for (const row of sheet.rows) {
      const size = lineLength(row);
      // TSV из одних разделителей sheetText пропускает целиком.
      if (size > Math.max(0, row.length - 1)) length += 1 + size;
    }
    return length;
  });
  // Water filling: насыщенные листы освобождают долю для остальных.
  // Округлённый остаток раздаётся в исходном порядке, по одному знаку.
  const fill = (caps: number[], budget: number): number[] => {
    const sorted = [...caps].sort((a, b) => a - b);
    let level = 0;
    let remaining = budget;
    for (let i = 0; i < sorted.length; i++) {
      const count = sorted.length - i;
      const step = sorted[i] - level;
      if (step > Math.floor(remaining / count)) {
        level += Math.floor(remaining / count);
        remaining %= count;
        break;
      }
      remaining -= step * count;
      level = sorted[i];
    }
    return caps.map((cap) => {
      const extra = cap > level && remaining > 0 ? 1 : 0;
      remaining -= extra;
      return Math.min(cap, level) + extra;
    });
  };
  const budget = Number.isNaN(total) ? 0 : Math.max(0, Math.floor(total));
  const allocated = fill(headers, budget);
  const remaining = budget - allocated.reduce((n, value) => n + value, 0);
  const extra = fill(
    needs.map((need, i) => need - headers[i]),
    remaining,
  );
  return allocated.map((value, i) => value + extra[i]);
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
  // Файл нужен только как текст для модели: ячейка с ошибкой формулы (#N/A) и объединённые ячейки не повод
  // отказывать во всём файле (правка и перенос по-прежнему отказывают: им важна структура).
  const { sheets } = await readTableFile(file, {
    errorCells: "keep",
    mergedCells: "ignore",
  });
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
  hash: string;
  principal?: string;
  revision?: number;
};
const REGISTRY_LIMIT = 100;
const registries = new WeakMap<object, Map<string, AttachmentSource>>();
async function fingerprint(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

export async function attachFiles(
  owner: object,
  files: string[],
  principal?: string,
): Promise<ChatAttachment[]> {
  // Отпечаток снимается до чтения: если файл изменят во время чтения, позднее он не совпадёт,
  // и правка не будет применена к содержимому, которого модель не видела.
  const stats = await Promise.all(files.map((file) => fsp.stat(file)));
  if (stats.some((stat) => !stat.isFile() || stat.size > ATTACHMENT_BYTES))
    return readAttachments(files); // Общая проверка возвращает привычное сообщение об ошибке.
  const hashes = await Promise.all(files.map(fingerprint));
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
      hash: hashes[i],
      principal,
    });
    result.push({ ...attachment, id });
    await attachmentSource(owner, id, principal);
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
    stat.mtimeMs !== source.mtimeMs ||
    (await fingerprint(source.path).catch(() => "")) !== source.hash
  )
    throw new Error(
      "Файл изменился или удалён после прикрепления: прикрепите его снова",
    );
  return source;
}

/** Только ранее прикреплённый файл текущего пользователя; произвольных путей здесь нет. */
export async function attachmentSourceNamed(
  owner: object,
  name: string,
  principal?: string,
): Promise<{ id: string; source: AttachmentSource }> {
  const entries = [...(registries.get(owner)?.entries() ?? [])].reverse();
  const matches = entries.filter(
    ([, source]) =>
      source.principal === principal &&
      cut(path.basename(source.path), 200) === name,
  );
  if (!matches.length)
    throw new Error(
      "Файл больше не доступен: прикрепите его к сообщению снова",
    );
  if (
    new Set(
      matches.map(([, source]) => path.resolve(source.path).toLowerCase()),
    ).size > 1
  )
    throw new Error(
      `Имя вложения «${name}» неоднозначно: переименуйте файлы и прикрепите снова`,
    );
  const id = matches[0][0];
  return { id, source: await attachmentSource(owner, id, principal) };
}

/** Новая версия подготовленного файла: диск не меняется, путь остаётся только в worker. */
export async function registerAttachmentVersion(
  owner: object,
  sourceId: string,
  attachment: Omit<ChatAttachment, "id">,
  principal?: string,
): Promise<ChatAttachment> {
  const source = await attachmentSource(owner, sourceId, principal);
  const registry = registries.get(owner)!;
  const id = randomUUID();
  registry.set(id, { ...source, revision: attachment.revision });
  while (registry.size > REGISTRY_LIMIT)
    registry.delete(registry.keys().next().value!);
  return { ...attachment, id };
}
