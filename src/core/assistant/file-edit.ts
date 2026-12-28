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
  type ChatAttachment,
} from "../../shared/assistant-chat.js";
import type { ExcelSheet } from "../../shared/contracts.js";
import type { CleanReport } from "../../shared/clean.js";
import type { ExcelEngine } from "../excel.js";
import { applyAssistantTableOp } from "./table-ops.js";
import {
  nativeRows,
  sheetFromRows,
  rememberCellValues,
} from "../table/cell-values.js";
import {
  decodeAll,
  encodeText,
  resolveEncoding,
  type Encoding,
  canEncode,
} from "../table/encoding.js";
import { readTableFile, writeFormats } from "../table/formats.js";
import { removeStaleSiblingTemps } from "../table/stale-temps.js";
import {
  attachmentSource,
  attachmentSourceNamed,
  registerAttachmentVersion,
  sheetBudgets,
  sheetText,
  cut,
} from "./attachments.js";
import { LIMITS } from "../table/sheet.js";
import { preserveXlsx } from "./xlsx-preserve.js";
import { replaceFile } from "../atomic-file.js";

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
      preservation: "preserve" | "values";
      xlsx?: Buffer;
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
    revision: number;
  }
>();
type Revision = {
  state: Edited;
  guards: string[];
  principal?: string;
  number: number;
};
const revisions = new WeakMap<object, Map<string, Revision>>();
const cloneSheet = (sheet: ExcelSheet): ExcelSheet => {
  const native = nativeRows(sheet);
  const copy = {
    ...sheet,
    headers: sheet.headers.slice(),
    rows: sheet.rows.map((r) => r.slice()),
    rowNumbers: sheet.rowNumbers?.slice() ?? sheet.rows.map((_, i) => i + 2),
  };
  rememberCellValues(
    copy,
    new Map(copy.rowNumbers.map((n, i) => [n, native[i]])),
  );
  return copy;
};
async function inputState(owner: object, id: string, principal?: string) {
  const source = await attachmentSource(owner, id, principal);
  const revision = revisions.get(owner)?.get(id);
  if (source.revision && (!revision || revision.principal !== principal))
    throw new Error(
      "Подготовленная версия недоступна: прикрепите сохранённый файл снова",
    );
  const guards = [...new Set([id, ...(revision?.guards ?? [])])];
  await Promise.all(
    guards.map((key) => attachmentSource(owner, key, principal)),
  );
  return { source, revision, guards };
}
export function clearFileEdits(owner: object, principal?: string) {
  if (prepared.get(owner)?.principal === principal) prepared.delete(owner);
  const registry = revisions.get(owner);
  for (const [id, revision] of registry ?? [])
    if (revision.principal === principal) registry!.delete(id);
}

const extensionOf = (file: string) => path.extname(file).slice(1).toLowerCase();
const filled = (s: ExcelSheet) =>
  s.rows.length > 0 || s.headers.some((h) => h.trim());
const lines = (text: string) => (text ? text.split("\n").length : 0);

async function applyEdit(
  file: string,
  edit: FileEdit,
  sources: ExcelSheet[] = [],
  base?: Edited,
): Promise<Edited> {
  if (attachmentTableExtensions.includes(extensionOf(file))) {
    if (!edit.ops && !edit.changes)
      throw new Error(
        "Таблица меняется шагами обработки: точные замены текста к ней не применяются",
      );
    const sheets =
      base?.kind === "table"
        ? base.sheets.map(cloneSheet)
        : (await readTableFile(file)).sheets;
    const beforeSheets = sheets.map(cloneSheet);
    const preservation =
      edit.workbookMode ??
      (base?.kind === "table"
        ? base.preservation
        : extensionOf(file) === "xlsx"
          ? "preserve"
          : "values");
    if (preservation === "preserve" && extensionOf(file) !== "xlsx")
      throw new Error(
        "Сохранение формул и оформления доступно только для XLSX",
      );
    if (preservation === "preserve" && base?.kind === "table" && !base.xlsx)
      throw new Error(
        "Эта версия содержит только значения: для сохранения оформления прикрепите исходный XLSX снова",
      );
    const preserveOps = new Set([
      "trim",
      "case",
      "stripChars",
      "toNumber",
      "toDate",
      "toText",
      "padLeft",
      "fill",
      "replace",
      "compute",
      "updateRows",
      "lookup",
    ]);
    if (
      preservation === "preserve" &&
      (edit.changes?.some((c) => c.action !== "modify") ||
        (
          edit.ops ??
          edit.changes?.flatMap((c) => ("ops" in c ? (c.ops ?? []) : [])) ??
          []
        ).some((op) => !preserveOps.has(op.op)))
    )
      throw new Error(
        "Эта операция меняет структуру книги: выберите режим «Только значения» или сохраните структуру XLSX",
      );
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
    const xlsx =
      preservation === "preserve"
        ? await preserveXlsx(
            base?.kind === "table" && base.xlsx
              ? base.xlsx
              : await fsp.readFile(file),
            beforeSheets,
            sheets,
          )
        : undefined;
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
      preservation,
      xlsx,
    };
  }
  if (edit.ops || edit.changes)
    throw new Error("Шаги обработки применяются только к таблицам");
  const data = base?.kind === "text" ? undefined : await fsp.readFile(file);
  const detected =
    base?.kind === "text"
      ? { encoding: base.encoding, bom: base.bom }
      : resolveEncoding(undefined, data!.subarray(0, 262144));
  const raw =
    base?.kind === "text" ? base.text : decodeAll(data!, detected.encoding);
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
    crlf: base?.kind === "text" ? base.crlf : raw.includes("\r\n"),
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
    const input = await inputState(owner, id, principal);
    const read =
      input.revision?.state.kind === "table"
        ? { sheets: input.revision.state.sheets.map(cloneSheet) }
        : await readTableFile(source.path);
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
    ids.push(...input.guards);
  }
  return { sheets, ids: [...new Set(ids)] };
}

export async function previewEdit(
  owner: object,
  id: string,
  edit: FileEdit,
  principal?: string,
): Promise<EditPreview> {
  const input = await inputState(owner, id, principal);
  const source = input.source;
  const imports = await editSources(owner, edit, principal);
  const edited = await applyEdit(
    source.path,
    edit,
    imports.sheets,
    input.revision?.state,
  );
  await Promise.all(
    [...input.guards, ...imports.ids].map((key) =>
      attachmentSource(owner, key, principal),
    ),
  );
  prepared.set(owner, {
    id,
    principal,
    signature: JSON.stringify(edit),
    edited,
    sourceIds: [...new Set([...input.guards, ...imports.ids])],
    revision: input.revision?.number ?? 0,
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
      revision: input.revision?.number ?? 0,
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
    preservation: edited.preservation,
    revision: input.revision?.number ?? 0,
    warnings: [
      ...edited.reports.flatMap((r) => r.warnings),
      ...(edited.preservation === "preserve"
        ? [
            "Формулы и оформление XLSX сохранены. Excel пересчитает формулы при открытии; предпросмотр содержит прежние вычисленные значения.",
          ]
        : []),
    ],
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

/** Явное продолжение от рассчитанной версии: ничего не записывается на диск. */
export async function continueEdit(
  owner: object,
  id: string,
  edit: FileEdit,
  principal?: string,
): Promise<ChatAttachment> {
  await inputState(owner, id, principal);
  let cached = prepared.get(owner);
  if (
    !cached ||
    cached.id !== id ||
    cached.principal !== principal ||
    cached.signature !== JSON.stringify(edit)
  ) {
    await previewEdit(owner, id, edit, principal);
    cached = prepared.get(owner)!;
  }
  await Promise.all(
    cached.sourceIds.map((key) => attachmentSource(owner, key, principal)),
  );
  const number = cached.revision + 1;
  if (number > 100)
    throw new Error(
      "Достигнут предел версий: сохраните файл и прикрепите его снова",
    );
  const state = cached.edited;
  let attachment: Omit<ChatAttachment, "id">;
  if (state.kind === "table") {
    const budgets = sheetBudgets(
      state.sheets,
      Math.max(0, ATTACHMENT_CHARS - Math.max(0, state.sheets.length - 1) * 2),
    );
    const parts = state.sheets.map((sheet, i) => sheetText(sheet, budgets[i]));
    attachment = {
      name: edit.file,
      kind: "table",
      text: cut(parts.map((p) => p.text).join("\n\n"), ATTACHMENT_CHARS),
      truncated: parts.some((p) => !p.complete),
      rows: state.sheets.reduce((n, s) => n + s.rows.length, 0),
      preservation: state.preservation,
      revision: number,
    };
  } else {
    const text = state.text.trim();
    attachment = {
      name: edit.file,
      kind: "text",
      text: cut(text, ATTACHMENT_CHARS),
      truncated: text.length > ATTACHMENT_CHARS,
      revision: number,
    };
  }
  const version = await registerAttachmentVersion(
    owner,
    id,
    attachment,
    principal,
  );
  const registry = revisions.get(owner) ?? new Map<string, Revision>();
  revisions.set(owner, registry);
  registry.set(version.id!, {
    state,
    guards: cached.sourceIds,
    principal,
    number,
  });
  while (registry.size > 8) registry.delete(registry.keys().next().value!);
  return version;
}

async function writeAtomic(file: string, data: Buffer) {
  await removeStaleSiblingTemps(file);
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fsp.writeFile(temp, data);
    await replaceFile(temp, file);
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
  const input = await inputState(owner, id, principal);
  const source = input.source;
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
    : await applyEdit(source.path, edit, imports.sheets, input.revision?.state);
  await Promise.all(
    [...input.guards, ...imports.ids].map((key) =>
      attachmentSource(owner, key, principal),
    ),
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
  if (edited.preservation === "preserve") {
    if (extension !== "xlsx")
      throw new Error(
        "Для сохранения формул и оформления выберите XLSX или режим «Только значения»",
      );
    await writeAtomic(target, edited.xlsx!);
    return { file: path.basename(target) };
  }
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
