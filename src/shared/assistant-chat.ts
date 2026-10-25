import { z } from "zod";
import type { Plan } from "./assistant.js";
import { cleanOpSchema } from "./clean.js";

export const CHAT_MESSAGES = 40;
export const CHAT_CONTEXT_CHARS = 24_000;
/** Вложения: до трёх файлов в сообщении, текст каждого уже сокращён в core. */
export const CHAT_ATTACHMENTS = 3;
export const ATTACHMENT_CHARS = 4000;
/** Расширения вложений: таблицы читаются построчно, остальное — как текст. */
export const attachmentTableExtensions = [
  "xlsx",
  "xlsm",
  "xls",
  "xlsb",
  "ods",
  "csv",
  "tsv",
];
export const attachmentTextExtensions = [
  "txt",
  "md",
  "log",
  "json",
  "xml",
  "html",
  "htm",
  "sql",
];
export const chatAttachmentSchema = z
  .object({
    name: z.string().min(1).max(200),
    kind: z.enum(["table", "text"]),
    text: z.string().min(1).max(ATTACHMENT_CHARS),
    /** Строк данных во всех листах (для таблиц). */
    rows: z.number().int().nonnegative().optional(),
    truncated: z.boolean(),
    /** Номер файла в памяти worker: по нему изменение применяется к исходному файлу. */
    id: z.uuid().optional(),
  })
  .strict();
export type ChatAttachment = z.output<typeof chatAttachmentSchema>;
const attachmentsSchema = z.array(chatAttachmentSchema).max(CHAT_ATTACHMENTS);

/**
 * Изменение прикреплённого файла, предложенное моделью. Программа применяет его к исходному
 * файлу целиком, показывает предпросмотр и сохраняет результат новым файлом по кнопке.
 * Таблица меняется шагами обработки (как «Excel → Очистка»), текст — точными заменами
 * или новым текстом целиком, если модель видела файл полностью.
 */
export const fileEditSchema = z
  .object({
    file: z.string().min(1).max(200),
    sheet: z.string().min(1).max(100).optional(),
    ops: z.array(cleanOpSchema).min(1).max(20).optional(),
    replacements: z
      .array(
        z
          .object({
            find: z.string().min(1).max(500),
            replace: z.string().max(2000),
          })
          .strict(),
      )
      .min(1)
      .max(50)
      .optional(),
    content: z.string().min(1).max(ATTACHMENT_CHARS).optional(),
  })
  .strict()
  .refine(
    (e) =>
      [e.ops, e.replacements, e.content].filter((x) => x !== undefined)
        .length === 1,
    { message: "Укажите один вид изменения: ops, replacements или content" },
  );
export type FileEdit = z.output<typeof fileEditSchema>;
/** Локальный предпросмотр изменения: первые строки результата и итоги шагов. */
export type EditPreview = {
  kind: "table" | "text";
  sheet?: string;
  headers: string[];
  rows: string[][];
  /** Строк данных (таблица) или строк текста до и после изменения. */
  before: number;
  after: number;
  steps: { label: string; changed: number; removed: number; added: number }[];
  /** Начало нового текста (для текстовых файлов). */
  text?: string;
  replaced?: number;
};
export type FileEditProposal = {
  id: string;
  name: string;
  edit: FileEdit;
  preview: EditPreview | null;
  error?: string;
};
export const chatMessageSchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    content: z.string().min(1).max(10_000),
    attachments: attachmentsSchema.optional(),
  })
  .strict();
export type ChatMessage = z.output<typeof chatMessageSchema>;
export const chatMessagesSchema = z.array(chatMessageSchema).max(CHAT_MESSAGES);
export const assistantChatActions = {
  assistantStatus: z.object({}).strict(),
  assistantChat: z
    .object({
      message: z.string().trim().min(1).max(2000),
      mode: z.enum(["auto", "chat"]),
      attachments: attachmentsSchema.optional(),
    })
    .strict(),
  assistantHistory: z.object({}).strict(),
  assistantHistoryClear: z.object({}).strict(),
  /** Файл выбирает пользователь в системном диалоге; читает его worker. */
  assistantAttach: z.object({}).strict(),
  /** Перетащенные файлы: main проверяет каждый путь перед чтением. */
  assistantAttachPath: z
    .object({
      paths: z.array(z.string().min(3).max(2000)).min(1).max(CHAT_ATTACHMENTS),
    })
    .strict(),
  /** Только main: предпросмотр изменения, которое предложила модель. */
  assistantEditPreview: z
    .object({ id: z.uuid(), edit: fileEditSchema })
    .strict(),
  /** Сохранение изменённого файла: место выбирает пользователь в системном диалоге. */
  assistantEditSave: z
    .object({
      id: z.uuid(),
      name: z.string().min(1).max(200),
      edit: fileEditSchema,
    })
    .strict(),
  /** Только main: renderer не может подменить историю или системную инструкцию. */
  assistantRemember: z.object({ messages: chatMessagesSchema }).strict(),
};
export type ChatHistory = {
  messages: ChatMessage[];
  language: string;
};
export type ChatResult = ChatHistory & {
  plan: Plan | null;
  edit: FileEditProposal | null;
};
export type AssistantStatus = { ready: boolean; model: string };

/** Размер реплики для модели: текст и содержимое вложений. */
export const chatMessageSize = (m: ChatMessage) =>
  m.content.length +
  (m.attachments ?? []).reduce((n, a) => n + a.text.length, 0);

/** Контекст ограничен целыми парами реплик, без обрезания JSON или отдельной реплики. */
export function fitChatHistory(messages: ChatMessage[]): ChatMessage[] {
  const result = messages.slice(-CHAT_MESSAGES);
  while (
    result.length &&
    (result[0].role !== "user" ||
      result.reduce((n, m) => n + chatMessageSize(m), 0) > CHAT_CONTEXT_CHARS)
  ) {
    result.shift();
  }
  return result;
}
