import { z } from "zod";
import { id } from "./primitives.js";
import { roles, type Role } from "./permissions.js";

// Пользователи и вход по PIN. Защита выключена, пока нет ни одного пользователя. Эти действия
// выполняет только main: PIN-коды и их хеши в окно и в worker не попадают.
const pin = z.string().regex(/^\d{4,12}$/, "PIN — от 4 до 12 цифр");
const userName = z.string().trim().min(2).max(40);
export const authEvents = [
  "login",
  "loginFailed",
  "logout",
  "protectionOn",
  "protectionOff",
  "userCreate",
  "userRole",
  "userPin",
  "userActive",
  "userRemove",
  "recover",
] as const;

export const authActions = {
  /** Состояние защиты и текущий пользователь (доступно без входа). */
  session: z.object({}),
  login: z.object({ name: userName, pin: z.string().min(1).max(40) }),
  logout: z.object({}),
  userList: z.object({}),
  /** Первый пользователь всегда владелец и включает защиту; программа показывает код восстановления. */
  userCreate: z.object({ name: userName, role: z.enum(roles), pin }),
  userSetPin: z.object({ id, pin }),
  userSetRole: z.object({ id, role: z.enum(roles) }),
  userSetActive: z.object({ id, active: z.boolean() }),
  userRemove: z.object({ id }),
  /** Сброс PIN владельца по коду восстановления (доступно без входа). */
  userRecover: z.object({
    code: z.string().trim().min(8).max(40),
    pin,
  }),
  /** Выключение защиты: PIN вошедшего владельца подтверждает, что это он. */
  protectionOff: z.object({ pin: z.string().min(1).max(40) }),
  /** Запись в журнал событий входа; вызывает только main. */
  authAudit: z.object({
    event: z.enum(authEvents),
    name: z.string().max(100),
    detail: z.string().max(300).default(""),
  }),
};

export type SessionUser = { id: string; name: string; role: Role };
export type SessionInfo = { protected: boolean; user: SessionUser | null };
export type UserRow = SessionUser & {
  active: boolean;
  created: string;
  lastLogin: string | null;
};
export type LoginResult =
  | { ok: true; user: SessionUser }
  | { ok: false; message: string; waitSeconds: number };
export type CreateUserResult = {
  user: UserRow;
  /** Показывается один раз при включении защиты; в программе хранится только его хеш. */
  recoveryCode: string | null;
};
