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
import { applyAssistantTableOp } from "./table-ops.js";
import { nativeRows, sheetFromRows } from "../table/cell-values.js";
import {
  decodeAll,
  encodeText,
  resolveEncoding,
  type Encoding,
  canEncode,
} from "../table/encoding.js";
import { readTableFile, writeFormats } from "../table/formats.js";
import { removeStaleSiblingTemps } from "../table/stale-temps.js";
import { attachmentSource, attachmentSourceNamed, cut } from "./attachments.js";
import { LIMITS } from "../table/sheet.js";

// Изменение прикреплённого файла: модель описывает шаги, программа применяет их к исходному
// файлу целиком (а не к сокращённому тексту, который видела модель). Исходный файл не меняется:
// результат сохраняется новым файлом в месте, выбранном пользователем.

const PREVIEW_ROWS = 20;
const PREVIEW_TEXT = 2000;
const MAX_EDIT_TEXT = 10 * 1024 * 1024;
const previewRows = (sheet: ExcelSheet) => {
  let budget = 12000;
  return sheet.rows.slice(0, PREVIEW_ROWS).flatMap((row) => {
    if (budget <= 0) return [];
    return [
      row.map((value) => {
        const text = cut(value, Math.min(300, Math.max(0, budget)));
        budget -= text.length;
        return text;
      }),
    ];
  });
};

type Edited =
  | {
      kind: "table";
      sheets: ExcelSheet[];
      index: number;
      before: number;
      after: number;
      reports: CleanReport[];
      previews: NonNullable<EditPreview["sheets"]>;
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

// Сохранение использует именно рассчитанный предпросмотр, включая выбранные версии источников.
// Один результат на worker ограничивает удерживаемую память; новый диалог заменяет предыдущий.
const prepared = new WeakMap<
  object,
  {
    id: string;
    principal?: string;
    signature: string;
    edited: Edited;
    sourceIds: string[];
  }
>();

const extensionOf = (file: string) => path.extname(file).slice(1).toLowerCase();
const filled = (s: ExcelSheet) =>
  s.rows.length > 0 || s.headers.some((h) => h.trim());
const lines = (text: string) => (text ? text.split("\n").length : 0);

async function applyEdit(
  file: string,
  edit: FileEdit,
  sources: ExcelSheet[] = [],
): Promise<Edited> {
  if (attachmentTableExtensions.includes(extensionOf(file))) {
    if (!edit.ops && !edit.changes)
      throw new Error(
        "Таблица меняется шагами обработки: точные замены текста к ней не применяются",
      );
    const { sheets } = await readTableFile(file);
    const workbookBefore = sheets.reduce((n, s) => n + s.rows.length, 0);
    if (
      sources.some((s) =>
        sheets.some(
          (target) => target.name.toLowerCase() === s.name.toLowerCase(),
        ),
      )
    )
      throw new Error("Псевдоним источника совпадает с именем листа книги");
    const find = (name: string) => {
      const index = sheets.findIndex((s) => s.name === name);
      if (index < 0) throw new Error(`Лист «${name}» не найден в файле`);
      return index;
    };
    const unique = (name: string) => {
      if (
        [...sheets, ...sources].some(
          (s) => s.name.toLowerCase() === name.toLowerCase(),
        )
      )
        throw new Error(`Лист «${name}» уже существует`);
    };
    const initial = edit.sheet ? find(edit.sheet) : sheets.findIndex(filled);
    const changes = edit.changes ?? [
      {
        action: "modify" as const,
        sheet: sheets[initial]?.name ?? "",
        ops: edit.ops!,
      },
    ];
    const previews: NonNullable<EditPreview["sheets"]> = [];
    const reports: CleanReport[] = [];
    let before = 0;
    let index = 0;
    for (const change of changes) {
      let current: ExcelSheet;
      let count = 0;
      if (change.action === "create") {
        unique(change.name);
        if (
          new Set(change.headers).size !== change.headers.length ||
          change.rows.some((r) => r.length !== change.headers.length)
        )
          throw new Error(
            "Проверьте уникальность заголовков и ширину строк нового листа",
          );
        current = {
          name: change.name,
          headers: change.headers.slice(),
          rows: change.rows.map((r) => r.slice()),
        };
        index = sheets.length;
        sheets.push(current);
      } else {
        index = find(change.sheet);
        current = sheets[index];
        count = current.rows.length;
        if (change.action === "delete") {
          if (sheets.length === 1)
            throw new Error("Нельзя удалить последний лист книги");
          sheets.splice(index, 1);
          previews.push({
            name: current.name,
            before: count,
            after: 0,
            headers: [],
            rows: [],
            action: change.action,
          });
          before += count;
          continue;
        }
        if (change.action === "copy" || change.action === "rename") {
          unique(change.name);
          current = { ...current, name: change.name };
          if (change.action === "copy") {
            index = sheets.length;
            sheets.push(current);
            count = 0;
          } else sheets[index] = current;
        }
      }
      if (sheets.length > 100) throw new Error("Лимит: 100 листов");
      if ("ops" in change && change.ops) {
        for (const op of change.ops) {
          const result = applyAssistantTableOp(current, op, [
            ...sheets,
            ...sources,
          ]);
          current = result.sheet;
          reports.push(...result.reports);
          sheets[index] = current;
        }
      }
      if (
        current.rows.length > LIMITS.maxRows ||
        current.headers.length > LIMITS.maxColumns
      )
        throw new Error("Результат превышает ограничения размера таблицы");
      sheets[index] = current;
      before += count;
      previews.push({
        name: current.name,
        before: count,
        after: current.rows.length,
        headers: current.headers,
        rows: previewRows(current),
        action: change.action,
      });
    }
    index = Math.max(
      0,
      sheets.findIndex((s) => s.name === previews.at(-1)?.name),
    );
    return {
      kind: "table",
      sheets,
      index,
      before: edit.changes ? workbookBefore : before,
      after: edit.changes
        ? sheets.reduce((n, s) => n + s.rows.length, 0)
        : sheets[index].rows.length,
      reports,
      previews,
    };
  }
  if (edit.ops || edit.changes)
    throw new Error("Шаги обработки применяются только к таблицам");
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
      const matches = parts.length - 1;
      if (r.expectedMatches !== undefined && matches !== r.expectedMatches)
        throw new Error(
          `Число совпадений отличается от ожидаемого: ${matches}/${r.expectedMatches}`,
        );
      if (typeof r.occurrence === "number") {
        if (r.occurrence > matches)
          throw new Error("Указанное вхождение текста не найдено");
        const left = parts
          .slice(0, r.occurrence)
          .join(r.find.replace(/\r\n?/g, "\n"));
        const right = parts
          .slice(r.occurrence)
          .join(r.find.replace(/\r\n?/g, "\n"));
        text = left + r.replace.replace(/\r\n?/g, "\n") + right;
        replaced++;
        if (text.length > MAX_EDIT_TEXT)
          throw new Error("Результат изменения текста превышает 10 МБ знаков");
        continue;
      }
      replaced += matches;
      // split/join: «$» и спецсимволы в замене не толкуются как шаблон. Переводы строк
      // приводятся к «\n», как и в тексте: CRLF вернётся при записи, а не удвоится.
      const replacement = r.replace.replace(/\r\n?/g, "\n");
      const resultLength =
        text.length +
        matches * (replacement.length - r.find.replace(/\r\n?/g, "\n").length);
      if (resultLength > MAX_EDIT_TEXT)
        throw new Error("Результат изменения текста превышает 10 МБ знаков");
      text = parts.join(replacement);
    }
  }
  if (edit.prepend !== undefined)
    text = edit.prepend.replace(/\r\n?/g, "\n") + text;
  if (edit.append !== undefined) text += edit.append.replace(/\r\n?/g, "\n");
  if (text.length > MAX_EDIT_TEXT)
    throw new Error("Результат изменения текста превышает 10 МБ знаков");
  if (!canEncode(text, detected.encoding))
    throw new Error(
      "Новый текст содержит символы вне исходной кодировки: сохраните исходник в UTF-8 и прикрепите снова",
    );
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

async function editSources(owner: object, edit: FileEdit, principal?: string) {
  const sheets: ExcelSheet[] = [];
  const ids: string[] = [];
  for (const ref of edit.sources ?? []) {
    const { id, source } = await attachmentSourceNamed(
      owner,
      ref.file,
      principal,
    );
    if (!attachmentTableExtensions.includes(extensionOf(source.path)))
      throw new Error("Источником соединения может быть только таблица");
    const read = await readTableFile(source.path);
    const sheet = ref.sheet
      ? read.sheets.find((s) => s.name === ref.sheet)
      : read.sheets.length === 1
        ? read.sheets[0]
        : undefined;
    if (!sheet)
      throw new Error("Укажите существующий лист источника соединения");
    if (sheets.some((s) => s.name.toLowerCase() === ref.alias.toLowerCase()))
      throw new Error("Псевдонимы источников должны быть уникальны");
    sheets.push({ ...sheet, name: ref.alias });
    ids.push(id);
  }
  return { sheets, ids };
}

export async function previewEdit(
  owner: object,
  id: string,
  edit: FileEdit,
  principal?: string,
): Promise<EditPreview> {
  const source = await attachmentSource(owner, id, principal);
  const imports = await editSources(owner, edit, principal);
  const edited = await applyEdit(source.path, edit, imports.sheets);
  await Promise.all(
    [id, ...imports.ids].map((key) => attachmentSource(owner, key, principal)),
  );
  prepared.set(owner, {
    id,
    principal,
    signature: JSON.stringify(edit),
    edited,
    sourceIds: imports.ids,
  });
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
    rows: previewRows(sheet),
    before: edited.before,
    after: edited.after,
    sheets: edited.previews,
    warnings: edited.reports.flatMap((r) => r.warnings),
    errors: edited.reports.reduce((n, r) => n + r.errors, 0),
    examples: edited.reports
      .flatMap((r) => r.examples)
      .slice(0, 15)
      .map((e) => ({
        row: e.row,
        column: e.column,
        before: cut(e.before, 300),
        after: cut(e.after, 300),
      })),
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
  const cached = prepared.get(owner);
  const matchesPreview =
    cached?.id === id &&
    cached.principal === principal &&
    cached.signature === JSON.stringify(edit);
  const imports = matchesPreview
    ? { sheets: [], ids: cached.sourceIds }
    : await editSources(owner, edit, principal);
  const edited = matchesPreview
    ? cached.edited
    : await applyEdit(source.path, edit, imports.sheets);
  await Promise.all(
    [id, ...imports.ids].map((key) => attachmentSource(owner, key, principal)),
  );
  const extension = extensionOf(target);
  for (const key of imports.ids) {
    const imported = await attachmentSource(owner, key, principal);
    if (
      (await canonicalPath(imported.path)).toLowerCase() ===
      resolved.toLowerCase()
    )
      throw new Error(
        "Исходный файл не перезаписывается: сохраните изменения в новый файл",
      );
  }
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
    if (
      edit.changes &&
      (edited.previews.length > 1 || edited.previews[0]?.action === "delete")
    )
      throw new Error(
        "Изменения нескольких листов сохраняются только в XLSX или ODS",
      );
    const sheet = edited.sheets[edited.index];
    await excel.write(target, sheet.headers, nativeRows(sheet));
  }
  return { file: path.basename(target) };
}
