import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { utils, write } from "xlsx";
import {
  ATTACHMENT_CHARS,
  attachmentTableExtensions,
  attachmentTextExtensions,
  type EditPreview,
  type FileEdit,
} from "../../shared/assistant-chat.js";
import type { ExcelSheet } from "../../shared/contracts.js";
import type { CleanReport } from "../../shared/clean.js";
import type { ExcelEngine } from "../excel.js";
import { applyClean } from "../table/clean.js";
import { nativeRows, sheetFromRows } from "../table/cell-values.js";
import {
  decodeAll,
  encodeText,
  resolveEncoding,
  type Encoding,
} from "../table/encoding.js";
import { readTableFile, writeFormats } from "../table/formats.js";
import { removeStaleSiblingTemps } from "../table/stale-temps.js";
import { attachmentSource, cut } from "./attachments.js";

// Изменение прикреплённого файла: модель описывает шаги, программа применяет их к исходному
// файлу целиком (а не к сокращённому тексту, который видела модель). Исходный файл не меняется:
// результат сохраняется новым файлом в месте, выбранном пользователем.

const PREVIEW_ROWS = 20;
const PREVIEW_TEXT = 2000;

type Edited =
  | {
      kind: "table";
      sheets: ExcelSheet[];
      index: number;
      before: number;
      reports: CleanReport[];
    }
  | {
      kind: "text";
      text: string;
      before: string;
      encoding: Encoding;
      bom: boolean;
      crlf: boolean;
      replaced: number;
    };

const extensionOf = (file: string) => path.extname(file).slice(1).toLowerCase();
const filled = (s: ExcelSheet) =>
  s.rows.length > 0 || s.headers.some((h) => h.trim());
const lines = (text: string) => (text ? text.split("\n").length : 0);

async function applyEdit(file: string, edit: FileEdit): Promise<Edited> {
  if (attachmentTableExtensions.includes(extensionOf(file))) {
    if (!edit.ops)
      throw new Error(
        "Таблица меняется шагами обработки: точные замены текста к ней не применяются",
      );
    const { sheets } = await readTableFile(file);
    const index = edit.sheet
      ? sheets.findIndex((s) => s.name === edit.sheet)
      : sheets.findIndex(filled);
    if (index < 0)
      throw new Error(`Лист «${edit.sheet ?? ""}» не найден в файле`);
    const sheet = sheets[index];
    const result = applyClean(
      {
        headers: sheet.headers,
        rows: sheet.rows,
        rowNumbers: sheet.rowNumbers,
      },
      edit.ops,
    );
    sheets[index] = {
      ...sheet,
      headers: result.table.headers,
      rows: result.table.rows,
      rowNumbers: result.table.rowNumbers,
    };
    return {
      kind: "table",
      sheets,
      index,
      before: sheet.rows.length,
      reports: result.reports,
    };
  }
  if (edit.ops) throw new Error("Шаги обработки применяются только к таблицам");
  const data = await fsp.readFile(file);
  const detected = resolveEncoding(undefined, data.subarray(0, 262144));
  const raw = decodeAll(data, detected.encoding);
  const before = raw.replace(/\r\n?/g, "\n");
  let text = before;
  let replaced = 0;
  if (edit.content !== undefined) {
    // Новый текст целиком допустим, только если модель видела весь файл.
    if (before.trim().length > ATTACHMENT_CHARS)
      throw new Error(
        "Модель видела только начало файла: для него допустимы только точные замены",
      );
    text = edit.content.replace(/\r\n?/g, "\n");
  } else {
    for (const r of edit.replacements ?? []) {
      const parts = text.split(r.find.replace(/\r\n?/g, "\n"));
      if (parts.length === 1)
        throw new Error(`Текст для замены не найден: «${cut(r.find, 60)}»`);
      replaced += parts.length - 1;
      // split/join: «$» и спецсимволы в замене не толкуются как шаблон. Переводы строк
      // приводятся к «\n», как и в тексте: CRLF вернётся при записи, а не удвоится.
      text = parts.join(r.replace.replace(/\r\n?/g, "\n"));
    }
  }
  return {
    kind: "text",
    text,
    before,
    encoding: detected.encoding,
    bom: detected.bom,
    crlf: raw.includes("\r\n"),
    replaced,
  };
}

export async function previewEdit(
  owner: object,
  id: string,
  edit: FileEdit,
  principal?: string,
): Promise<EditPreview> {
  const source = await attachmentSource(owner, id, principal);
  const edited = await applyEdit(source.path, edit);
  if (edited.kind === "text")
    return {
      kind: "text",
      headers: [],
      rows: [],
      before: lines(edited.before),
      after: lines(edited.text),
      steps: [],
      text: cut(edited.text, PREVIEW_TEXT),
      replaced: edited.replaced,
    };
  const sheet = edited.sheets[edited.index];
  return {
    kind: "table",
    sheet: sheet.name,
    headers: sheet.headers,
    rows: sheet.rows.slice(0, PREVIEW_ROWS),
    before: edited.before,
    after: sheet.rows.length,
    steps: edited.reports.map(({ label, changed, removed, added }) => ({
      label,
      changed,
      removed,
      added,
    })),
  };
}

async function writeAtomic(file: string, data: Buffer) {
  await removeStaleSiblingTemps(file);
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fsp.writeFile(temp, data);
    await fsp.rename(temp, file);
  } finally {
    await fsp.rm(temp, { force: true });
  }
}

/**
 * Настоящий путь файла, которого может ещё не быть: ссылки и junction раскрываются у файла
 * или, если его нет, у каталога. Иначе один и тот же файл имел бы два разных «пути».
 */
async function canonicalPath(file: string): Promise<string> {
  const absolute = path.resolve(file);
  const real = await fsp.realpath(absolute).catch(() => null);
  if (real) return real;
  const directory = await fsp
    .realpath(path.dirname(absolute))
    .catch(() => path.dirname(absolute));
  return path.join(directory, path.basename(absolute));
}

/** Сохраняет изменённую копию; возвращает только имя файла, без пути. */
export async function saveEdit(
  owner: object,
  id: string,
  edit: FileEdit,
  principal: string | undefined,
  target: string,
  excel: ExcelEngine,
): Promise<{ file: string }> {
  const source = await attachmentSource(owner, id, principal);
  const [resolved, original] = await Promise.all([
    canonicalPath(target),
    canonicalPath(source.path),
  ]);
  if (resolved.toLowerCase() === original.toLowerCase())
    throw new Error(
      "Исходный файл не перезаписывается: сохраните изменения в новый файл",
    );
  const edited = await applyEdit(source.path, edit);
  const extension = extensionOf(target);
  if (edited.kind === "text") {
    if (!attachmentTextExtensions.includes(extension))
      throw new Error("Сохраните текстовый файл с текстовым расширением");
    const text = edited.crlf ? edited.text.replace(/\n/g, "\r\n") : edited.text;
    await writeAtomic(target, encodeText(text, edited.encoding, edited.bom));
    return { file: path.basename(target) };
  }
  if (!(writeFormats as string[]).includes(extension))
    throw new Error(
      "Сохраните таблицу в формате XLSX, ODS, CSV или другом поддерживаемом",
    );
  await excel.assertWritable(target);
  if (extension === "xlsx" || extension === "ods") {
    // Книга сохраняется целиком: изменённый лист заменяет исходный, остальные не меняются.
    const book = utils.book_new();
    for (const sheet of edited.sheets)
      utils.book_append_sheet(
        book,
        sheetFromRows(sheet.headers, nativeRows(sheet)),
        sheet.name,
      );
    await writeAtomic(
      target,
      write(book, { type: "buffer", bookType: extension }) as Buffer,
    );
  } else {
    const sheet = edited.sheets[edited.index];
    await excel.write(target, sheet.headers, nativeRows(sheet));
  }
  return { file: path.basename(target) };
}
