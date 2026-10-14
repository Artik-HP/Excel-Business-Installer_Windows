import type { Handlers } from "./types.js";

// Журнал событий входа. Сам вход и права проверяет main; здесь только запись в историю операций.
export const authHandlers: Handlers = {
  authAudit: (svc, input) => {
    svc.ledger.audit(`auth.${input.event}`, input.name, {
      detail: input.detail,
    });
    return null;
  },
};
