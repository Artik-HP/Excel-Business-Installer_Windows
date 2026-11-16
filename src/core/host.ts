import type {
  ExternalMessage,
  IntegrationId,
  SendResult,
} from "../shared/integrations.js";
import type { AutomationEvent } from "../shared/workflow.js";

/**
 * Связь worker с остальным приложением. В тестах и без окна действует локальная реализация:
 * без очереди, без событий, без печати в PDF и без внешних сервисов.
 */
export type Host = {
  sync?(profile: string): Promise<unknown>;
  /** Выполняет функцию в общей очереди worker — после уже принятых действий пользователя. */
  exec<T>(fn: () => Promise<T> | T): Promise<T>;
  /** Сообщает окну, что данные автоматизации изменились, или показывает уведомление. */
  event(event: AutomationEvent): void;
  /** Печать готовой HTML-страницы в PDF-файл (выполняет main); без окна недоступна. */
  pdf?(html: string, file: string): Promise<void>;
  /** Отправка во внешний сервис (токены есть только у main); без окна недоступна. */
  send?(channel: IntegrationId, message: ExternalMessage): Promise<SendResult>;
  /** Копия уведомления во внешние сервисы с включённым «дублированием»; ответа не ждёт. */
  mirror?(message: ExternalMessage): void;
};
export const localHost: Host = {
  exec: async (fn) => fn(),
  event: () => {},
};
