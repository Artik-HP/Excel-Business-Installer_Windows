import type { Handlers } from "./types.js";
import {
  chatMessagesSchema,
  fitChatHistory,
  type ChatHistory,
} from "../../shared/assistant-chat.js";
import { attachFiles } from "../assistant/attachments.js";
import {
  previewEdit,
  saveEdit,
  continueEdit,
  clearFileEdits,
} from "../assistant/file-edit.js";

const historyKey = (principal: string | undefined) =>
  `assistant.chat.${principal ?? "anonymous"}`;

// Обработчики помощника: план только читает данные; файл и черновики — отдельные действия.
export const assistantHandlers: Handlers = {
  assistantHistory: (svc, _input, ctx): ChatHistory => {
    const raw = svc.db.one<{ value: string }>(
      "SELECT value FROM settings WHERE key=?",
      historyKey(ctx.callerPrincipal),
    )?.value;
    let messages: ChatHistory["messages"] = [];
    if (raw) {
      try {
        messages = chatMessagesSchema.parse(JSON.parse(raw));
      } catch {
        throw new Error(
          "Не удалось прочитать историю диалога. Начните новый диалог, чтобы очистить её.",
        );
      }
    }
    return {
      messages: fitChatHistory(messages),
      language:
        svc.db.one<{ value: string }>(
          "SELECT value FROM settings WHERE key='language'",
        )?.value ?? "ru",
    };
  },
  assistantHistoryClear: (svc, _input, ctx) => {
    clearFileEdits(svc, ctx.callerPrincipal);
    svc.db.run(
      "DELETE FROM settings WHERE key=?",
      historyKey(ctx.callerPrincipal),
    );
    return null;
  },
  assistantRemember: (svc, input, ctx) => {
    svc.db.run(
      "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      historyKey(ctx.callerPrincipal),
      JSON.stringify(fitChatHistory(input.messages)),
    );
    return null;
  },
  // Пути уже выбраны в диалоге или проверены в main; без них (прямой вызов) ничего не читается.
  assistantAttach: (svc, _input, ctx) =>
    ctx.files?.length ? attachFiles(svc, ctx.files, ctx.callerPrincipal) : null,
  assistantAttachPath: (svc, _input, ctx) =>
    ctx.files?.length ? attachFiles(svc, ctx.files, ctx.callerPrincipal) : null,
  // Изменение применяется к исходному файлу вложения; сохраняется только новая копия.
  assistantEditPreview: (svc, input, ctx) =>
    previewEdit(svc, input.id, input.edit, ctx.callerPrincipal),
  assistantEditReview: (svc, input, ctx) =>
    previewEdit(svc, input.id, input.edit, ctx.callerPrincipal),
  assistantEditContinue: (svc, input, ctx) =>
    continueEdit(svc, input.id, input.edit, ctx.callerPrincipal),
  assistantEditSave: (svc, input, ctx) =>
    ctx.file
      ? saveEdit(
          svc,
          input.id,
          input.edit,
          ctx.callerPrincipal,
          ctx.file,
          svc.excel,
        )
      : null,
  assistantPlan: (svc, input) => svc.assistant.plan(input),
  assistantExport: async (svc, input, ctx) => {
    if (!ctx.file) return null;
    const table = svc.assistant.exportTable(input.intent);
    await svc.excel.write(ctx.file, table.headers, table.rows);
    return ctx.file;
  },
  assistantApply: (svc, input) => svc.assistant.apply(input.intent),
};
