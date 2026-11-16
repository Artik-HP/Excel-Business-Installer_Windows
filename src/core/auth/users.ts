import {
  randomBytes,
  randomInt,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import fs from "node:fs";
import { z } from "zod";
import type {
  CreateUserResult,
  LoginResult,
  SessionUser,
  UserRow,
} from "../../shared/auth.js";
import { roles, type Role } from "../../shared/permissions.js";

// Пользователи этого компьютера: имя, роль и PIN. Лежат в каталоге данных (users.json), а не в базе:
// смена базы (демо, восстановление из копии) не меняет и не воскрешает старые PIN-коды. PIN хранится
// только как хеш scrypt с солью. Это защита от случайных и чужих действий в окне программы, но не от
// человека с доступом к файлам компьютера: база не шифруется.
const userSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(100),
  role: z.enum(roles),
  active: z.boolean(),
  salt: z.string(),
  hash: z.string(),
  created: z.string(),
  lastLogin: z.string().nullable(),
});
const fileSchema = z.object({
  version: z.literal(1),
  users: z.array(userSchema).max(200),
  recovery: z.object({ salt: z.string(), hash: z.string() }).nullable(),
});
type StoredUser = z.output<typeof userSchema>;
type File = z.output<typeof fileSchema>;

const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** Пауза в секундах после N-й подряд неудачной попытки. */
const WAIT_AFTER = [0, 0, 0, 0, 0, 30, 60, 120, 300];
const message = {
  wrong: "Неверное имя или PIN",
  corrupt:
    "Файл пользователей повреждён: вход невозможен. Восстановите его из резервной копии папки данных.",
};

const derive = (secret: string, salt: string) =>
  scryptSync(secret, Buffer.from(salt, "base64"), 32, {
    N: 16384,
    r: 8,
    p: 1,
  });
const makeHash = (secret: string) => {
  const salt = randomBytes(16).toString("base64");
  return { salt, hash: derive(secret, salt).toString("base64") };
};
const matches = (secret: string, stored: { salt: string; hash: string }) => {
  const expected = Buffer.from(stored.hash, "base64");
  const actual = derive(secret, stored.salt);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
};
const normalizeName = (name: string) => name.trim().toLowerCase();
const normalizeCode = (code: string) =>
  code.toUpperCase().replace(/[^A-Z0-9]/g, "");
const newRecoveryCode = () => {
  let raw = "";
  for (let i = 0; i < 16; i++)
    raw += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
  return raw.replace(/(.{4})(?=.)/g, "$1-");
};
const session = (u: StoredUser): SessionUser => ({
  id: u.id,
  name: u.name,
  role: u.role,
});
const row = (u: StoredUser): UserRow => ({
  ...session(u),
  active: u.active,
  created: u.created,
  lastLogin: u.lastLogin,
});

export class UserStore {
  private attempts = new Map<string, { fails: number; until: number }>();
  constructor(
    private file: string,
    private now: () => Date = () => new Date(),
  ) {}

  private read(): { data: File; corrupt: boolean } {
    let raw: string;
    try {
      raw = fs.readFileSync(this.file, "utf8");
    } catch (error) {
      // Только отсутствие файла означает первый запуск. Ошибки доступа и ввода-вывода
      // должны закрывать вход так же, как повреждённый JSON.
      return {
        data: { version: 1, users: [], recovery: null },
        corrupt: (error as NodeJS.ErrnoException).code !== "ENOENT",
      };
    }
    try {
      return { data: fileSchema.parse(JSON.parse(raw)), corrupt: false };
    } catch {
      // Защита не выключается молча из-за повреждённого файла: вход закрыт, файл не затирается.
      return { data: { version: 1, users: [], recovery: null }, corrupt: true };
    }
  }
  private write(data: File) {
    const temp = `${this.file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(data, null, 2), {
        encoding: "utf8",
        mode: 0o600,
      });
      fs.renameSync(temp, this.file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  get protected(): boolean {
    const { data, corrupt } = this.read();
    return corrupt || data.users.length > 0;
  }
  list(): UserRow[] {
    return this.read().data.users.map(row);
  }
  find(id: string): UserRow | undefined {
    return this.list().find((u) => u.id === id);
  }

  // ---------- попытки входа ----------
  private wait(key: string): number {
    const state = this.attempts.get(key);
    if (!state) return 0;
    const left = Math.ceil((state.until - this.now().getTime()) / 1000);
    return left > 0 ? left : 0;
  }
  private fail(key: string) {
    const state = this.attempts.get(key) ?? { fails: 0, until: 0 };
    state.fails++;
    const pause =
      WAIT_AFTER[Math.min(state.fails, WAIT_AFTER.length - 1)] ?? 300;
    state.until = this.now().getTime() + pause * 1000;
    this.attempts.set(key, state);
  }
  private blocked(key: string): LoginResult | null {
    const wait = this.wait(key);
    return wait > 0
      ? {
          ok: false,
          message: `Слишком много неудачных попыток: подождите ${wait} с`,
          waitSeconds: wait,
        }
      : null;
  }

  login(name: string, pin: string): LoginResult {
    const { data, corrupt } = this.read();
    if (corrupt) return { ok: false, message: message.corrupt, waitSeconds: 0 };
    const key = normalizeName(name);
    const blocked = this.blocked(key);
    if (blocked) return blocked;
    const user = data.users.find((u) => normalizeName(u.name) === key);
    // Проверка выполняется и для несуществующего имени: время ответа не выдаёт, есть ли такой пользователь.
    const ok =
      user !== undefined
        ? matches(pin, user)
        : (matches(pin, { salt: "AAAAAAAAAAAAAAAAAAAAAA==", hash: "AA==" }), false);
    if (!user || !user.active || !ok) {
      this.fail(key);
      return { ok: false, message: message.wrong, waitSeconds: this.wait(key) };
    }
    this.attempts.delete(key);
    user.lastLogin = this.now().toISOString();
    this.write(data);
    return { ok: true, user: session(user) };
  }
  /** Проверка PIN уже вошедшего пользователя перед опасным действием (с теми же паузами). */
  verify(id: string, pin: string): boolean {
    const { data } = this.read();
    const user = data.users.find((u) => u.id === id);
    if (!user) return false;
    const key = normalizeName(user.name);
    if (this.wait(key) > 0) return false;
    if (matches(pin, user)) {
      this.attempts.delete(key);
      return true;
    }
    this.fail(key);
    return false;
  }

  // ---------- изменения ----------
  private activeOwners(data: File) {
    return data.users.filter((u) => u.role === "owner" && u.active);
  }
  create(input: { name: string; role: Role; pin: string }): CreateUserResult {
    const { data, corrupt } = this.read();
    if (corrupt) throw new Error(message.corrupt);
    const name = input.name.trim();
    if (data.users.some((u) => normalizeName(u.name) === normalizeName(name)))
      throw new Error("Пользователь с таким именем уже есть");
    const first = data.users.length === 0;
    const user: StoredUser = {
      id: randomUUID(),
      name,
      // Первый пользователь — владелец: иначе некому будет управлять остальными.
      role: first ? "owner" : input.role,
      active: true,
      ...makeHash(input.pin),
      created: this.now().toISOString(),
      lastLogin: null,
    };
    data.users.push(user);
    let recoveryCode: string | null = null;
    if (first) {
      recoveryCode = newRecoveryCode();
      data.recovery = makeHash(normalizeCode(recoveryCode));
    }
    this.write(data);
    return { user: row(user), recoveryCode };
  }
  private change(id: string, fn: (user: StoredUser, data: File) => void) {
    const { data, corrupt } = this.read();
    if (corrupt) throw new Error(message.corrupt);
    const user = data.users.find((u) => u.id === id);
    if (!user) throw new Error("Пользователь не найден");
    fn(user, data);
    this.write(data);
    return row(user);
  }
  setPin(id: string, pin: string) {
    return this.change(id, (u) => {
      Object.assign(u, makeHash(pin));
      this.attempts.delete(normalizeName(u.name));
    });
  }
  setRole(id: string, role: Role) {
    return this.change(id, (u, data) => {
      if (
        u.role === "owner" &&
        role !== "owner" &&
        u.active &&
        this.activeOwners(data).length === 1
      )
        throw new Error("Нельзя лишить прав единственного владельца");
      u.role = role;
    });
  }
  setActive(id: string, active: boolean) {
    return this.change(id, (u, data) => {
      if (
        !active &&
        u.role === "owner" &&
        u.active &&
        this.activeOwners(data).length === 1
      )
        throw new Error("Нельзя отключить единственного владельца");
      u.active = active;
    });
  }
  remove(id: string) {
    const { data, corrupt } = this.read();
    if (corrupt) throw new Error(message.corrupt);
    const user = data.users.find((u) => u.id === id);
    if (!user) throw new Error("Пользователь не найден");
    if (
      user.role === "owner" &&
      user.active &&
      this.activeOwners(data).length === 1
    )
      throw new Error(
        "Нельзя удалить единственного владельца: выключите защиту, если она больше не нужна",
      );
    data.users = data.users.filter((u) => u.id !== id);
    this.write(data);
  }

  /** Код восстановления сбрасывает PIN старейшего владельца; код одноразовый — выдаётся новый. */
  recover(code: string, pin: string): { user: SessionUser; recoveryCode: string } {
    const { data, corrupt } = this.read();
    if (corrupt) throw new Error(message.corrupt);
    const blocked = this.blocked("recover");
    if (blocked && !blocked.ok) throw new Error(blocked.message);
    if (!data.recovery || !matches(normalizeCode(code), data.recovery)) {
      this.fail("recover");
      throw new Error("Код восстановления не подходит");
    }
    const owner = data.users.find((u) => u.role === "owner");
    if (!owner) throw new Error("Владелец не найден");
    this.attempts.delete("recover");
    this.attempts.delete(normalizeName(owner.name));
    Object.assign(owner, makeHash(pin));
    owner.active = true;
    owner.lastLogin = this.now().toISOString();
    const recoveryCode = newRecoveryCode();
    data.recovery = makeHash(normalizeCode(recoveryCode));
    this.write(data);
    return { user: session(owner), recoveryCode };
  }
  /** Выключает защиту: пользователи и код восстановления удаляются. */
  disable() {
    fs.rmSync(this.file, { force: true });
    this.attempts.clear();
  }
}
