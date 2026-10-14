import type { AutomationEvent } from "../shared/workflow.js";

/**
 * Связь worker с остальным приложением. В тестах и без окна действует локальная реализация:
 * без очереди, без событий и без печати в PDF.
 */
export type Host = {
  /** Выполняет функцию в общей очереди worker — после уже принятых действий пользователя. */
  exec<T>(fn: () => Promise<T> | T): Promise<T>;
  /** Сообщает окну, что данные автоматизации изменились, или показывает уведомление. */
  event(event: AutomationEvent): void;
  /** Печать готовой HTML-страницы в PDF-файл (выполняет main); без окна недоступна. */
  pdf?(html: string, file: string): Promise<void>;
};
export const localHost: Host = {
  exec: async (fn) => fn(),
  event: () => {},
};
