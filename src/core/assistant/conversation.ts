import {
  fitChatHistory,
  type ChatAttachment,
  type ChatHistory,
  type ChatMessage,
  type ChatResult,
  type EditPreview,
  type FileEdit,
  type FileEditProposal,
} from "../../shared/assistant-chat.js";
import type { Plan } from "../../shared/assistant.js";
import type { ChatModelResult } from "../integrations/chat-model.js";

export type ConversationDeps = {
  load(): Promise<ChatHistory>;
  save(messages: ChatMessage[]): Promise<unknown>;
  ask(
    messages: ChatMessage[],
    mode: "auto" | "chat",
    language: string,
  ): Promise<ChatModelResult>;
  plan(query: string, modelAnswer: string): Promise<Plan>;
  /** Предпросмотр изменения файла: только чтение, исходный файл не меняется. */
  editPreview(id: string, edit: FileEdit): Promise<EditPreview>;
  /** Проверка сессии и профиля после каждого ожидания. */
  check(): void;
};

const editNotes = {
  ru: [
    "Предпросмотр изменения файла",
    "Файл не сохранён.",
    "Изменение не применено",
    "Строк",
  ],
  uk: [
    "Попередній перегляд зміни файлу",
    "Файл не збережено.",
    "Зміну не застосовано",
    "Рядків",
  ],
  en: [
    "File change preview",
    "The file is not saved.",
    "The change was not applied",
    "Rows",
  ],
};

/**
 * Оркестратор умеет только получать ответ, строить план и предпросмотр изменения файла.
 * Исполнителя изменений здесь нет: сохранение файла — отдельная кнопка пользователя.
 */
export class Conversation {
  private pending = false;
  async send(
    message: string,
    mode: "auto" | "chat",
    deps: ConversationDeps,
    attachments: ChatAttachment[] = [],
  ): Promise<ChatResult> {
    if (this.pending) throw new Error("Дождитесь ответа помощника");
    this.pending = true;
    try {
      const history = await deps.load();
      deps.check();
      // Вложения остаются в истории: следующие вопросы о файле видят тот же текст.
      const messages = fitChatHistory([
        ...history.messages,
        attachments.length
          ? { role: "user", content: message, attachments }
          : { role: "user", content: message },
      ]);
      const result = await deps.ask(messages, mode, history.language);
      deps.check();
      if (!result.ok) throw new Error(result.message);
      if (mode === "chat" && result.answer.kind === "plan")
        throw new Error("В режиме разговора план не создаётся");
      let plan: Plan | null = null;
      let edit: FileEditProposal | null = null;
      let content = result.answer.reply;
      if (result.answer.kind === "edit") {
        const change = result.answer.edit;
        const words =
          editNotes[history.language as keyof typeof editNotes] ?? editNotes.ru;
        // Последнее вложение с этим именем: модель называет файл, а не его номер.
        const target = messages
          .flatMap((m) => (m.role === "user" ? (m.attachments ?? []) : []))
          .reverse()
          .find((a) => a.name === change.file);
        edit = {
          id: target?.id ?? "",
          name: change.file,
          edit: change,
          preview: null,
        };
        if (!target?.id) {
          edit.error =
            "Файл больше не доступен: прикрепите его к сообщению снова";
        } else {
          try {
            edit.preview = await deps.editPreview(target.id, change);
          } catch (e) {
            edit.error = e instanceof Error ? e.message : String(e);
          }
          deps.check();
        }
        content += edit.preview
          ? `\n\n${words[0]} «${edit.name}». ${words[1]}\n${words[3]}: ${edit.preview.before} → ${edit.preview.after}` +
            edit.preview.steps
              .map((s) => `\n${s.label}: ${s.changed + s.removed + s.added}`)
              .join("")
              .slice(0, 1500)
          : `\n\n${words[2]}: ${edit.error}`;
      }
      if (result.answer.kind === "plan") {
        plan = await deps.plan(
          message.slice(0, 500),
          JSON.stringify(result.answer.intent),
        );
        deps.check();
        // Только проверенные локальные факты; строки таблицы и содержимое файлов в историю модели не попадают.
        const rowLabel =
          history.language === "en"
            ? "Rows"
            : history.language === "uk"
              ? "Рядків"
              : "Строк";
        const summary = [
          plan.title,
          ...plan.params.map((p) => `${p.label}: ${p.value}`),
          ...(plan.preview ? [`${rowLabel}: ${plan.preview.total}`] : []),
          ...plan.warnings,
        ]
          .join(". ")
          .slice(0, 1800);
        const note =
          history.language === "en"
            ? "Local plan preview. No changes executed."
            : history.language === "uk"
              ? "Локальний план. Зміни не виконано."
              : "Локальный план. Изменения не выполнены.";
        content += `\n\n${note}\n${summary}`;
      }
      const saved = fitChatHistory([
        ...messages,
        { role: "assistant", content },
      ]);
      await deps.save(saved);
      deps.check();
      return { messages: saved, language: history.language, plan, edit, ...(result.usage ? { usage: result.usage } : {}) };
    } finally {
      this.pending = false;
    }
  }
}
