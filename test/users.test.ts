import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { authActions } from "../src/shared/auth";
import { UserStore } from "../src/core/auth/users";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "storeflow-users-"));
  dirs.push(dir);
  const file = path.join(dir, "users.json");
  let now = Date.parse("2026-10-14T10:00:00Z");
  const store = new UserStore(file, () => new Date(now));
  return {
    dir,
    file,
    store,
    advance: (seconds: number) => (now += seconds * 1000),
    again: () => new UserStore(file, () => new Date(now)),
  };
}
const owner = (c: ReturnType<typeof setup>) =>
  c.store.create({ name: "Ирина", role: "owner", pin: "4321" });

describe("Creating users", () => {
  it("the first user is always the owner and gets a one-time recovery code", () => {
    const c = setup();
    expect(c.store.protected).toBe(false);
    const first = c.store.create({ name: "Ирина", role: "seller", pin: "4321" });
    expect(first.user).toMatchObject({ name: "Ирина", role: "owner", active: true });
    expect(first.recoveryCode).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
    expect(c.store.protected).toBe(true);
    const second = c.store.create({ name: "Олег", role: "seller", pin: "1111" });
    expect(second.user.role).toBe("seller");
    expect(second.recoveryCode).toBeNull();
    expect(c.store.list().map((u) => u.name)).toEqual(["Ирина", "Олег"]);
  });
  it("names are unique regardless of case and spacing", () => {
    const c = setup();
    owner(c);
    expect(() => c.store.create({ name: "  ирина ", role: "viewer", pin: "1234" })).toThrow(
      /уже есть/,
    );
  });
  it("stores only salted hashes: no PIN and no recovery code on disk", () => {
    const c = setup();
    const { recoveryCode } = owner(c);
    c.store.create({ name: "Олег", role: "seller", pin: "4321" });
    const raw = fs.readFileSync(c.file, "utf8");
    expect(raw).not.toContain("4321");
    expect(raw).not.toContain(recoveryCode!);
    expect(raw).not.toContain(recoveryCode!.replaceAll("-", ""));
    const saved = JSON.parse(raw) as { users: { salt: string; hash: string }[] };
    // тот же PIN у двух людей даёт разные хеши (соль)
    expect(saved.users[0].hash).not.toBe(saved.users[1].hash);
    expect(saved.users[0].salt).not.toBe(saved.users[1].salt);
    expect(Buffer.from(saved.users[0].hash, "base64")).toHaveLength(32);
  });
  it("survives a restart of the program", () => {
    const c = setup();
    owner(c);
    const reopened = c.again();
    expect(reopened.protected).toBe(true);
    expect(reopened.login("Ирина", "4321").ok).toBe(true);
  });
  it("PIN is four to twelve digits", () => {
    const create = (pin: string) =>
      authActions.userCreate.safeParse({ name: "Ирина", role: "owner", pin }).success;
    expect(create("1234")).toBe(true);
    expect(create("123456789012")).toBe(true);
    for (const bad of ["123", "1234567890123", "abcd", "12 34", "12.4", ""])
      expect(create(bad), bad).toBe(false);
  });
});

describe("Signing in", () => {
  it("accepts the right PIN, ignores the case of the name and remembers the time", () => {
    const c = setup();
    owner(c);
    c.advance(60);
    const result = c.store.login("ИРИНА", "4321");
    expect(result).toMatchObject({ ok: true, user: { name: "Ирина", role: "owner" } });
    expect(c.store.list()[0].lastLogin).toBe("2026-10-14T10:01:00.000Z");
  });
  it("gives the same answer for a wrong PIN and an unknown name", () => {
    const c = setup();
    owner(c);
    const wrong = c.store.login("Ирина", "0000");
    const unknown = c.store.login("Никто", "4321");
    expect(wrong).toMatchObject({ ok: false, message: "Неверное имя или PIN" });
    expect(unknown).toMatchObject({ ok: false, message: "Неверное имя или PIN" });
  });
  it("refuses a deactivated user", () => {
    const c = setup();
    owner(c);
    const seller = c.store.create({ name: "Олег", role: "seller", pin: "1111" }).user;
    c.store.setActive(seller.id, false);
    expect(c.store.login("Олег", "1111").ok).toBe(false);
    c.store.setActive(seller.id, true);
    expect(c.store.login("Олег", "1111").ok).toBe(true);
  });
  it("pauses after five wrong attempts, even for the right PIN, and grows the pause", () => {
    const c = setup();
    owner(c);
    for (let i = 0; i < 4; i++)
      expect(c.store.login("Ирина", "0000")).toMatchObject({ ok: false, waitSeconds: 0 });
    // пятая неудача включает паузу
    expect(c.store.login("Ирина", "0000")).toMatchObject({ ok: false, waitSeconds: 30 });
    const blocked = c.store.login("Ирина", "4321");
    expect(blocked).toMatchObject({ ok: false });
    expect(blocked.ok === false && blocked.message).toContain("подождите");
    c.advance(29);
    expect(c.store.login("Ирина", "4321").ok).toBe(false);
    c.advance(2);
    // пауза прошла: ещё одна ошибка — пауза дольше
    expect(c.store.login("Ирина", "0000")).toMatchObject({ ok: false, waitSeconds: 60 });
    c.advance(61);
    expect(c.store.login("Ирина", "0000")).toMatchObject({ ok: false, waitSeconds: 120 });
    c.advance(121);
    expect(c.store.login("Ирина", "0000")).toMatchObject({ ok: false, waitSeconds: 300 });
    c.advance(301);
    expect(c.store.login("Ирина", "0000")).toMatchObject({ ok: false, waitSeconds: 300 });
    c.advance(301);
    expect(c.store.login("Ирина", "4321").ok).toBe(true);
    // успех сбрасывает счётчик
    expect(c.store.login("Ирина", "0000")).toMatchObject({ ok: false, waitSeconds: 0 });
  });
  it("one user's mistakes do not lock another user", () => {
    const c = setup();
    owner(c);
    c.store.create({ name: "Олег", role: "seller", pin: "1111" });
    for (let i = 0; i < 6; i++) c.store.login("Ирина", "0000");
    expect(c.store.login("Олег", "1111").ok).toBe(true);
  });
  it("confirms the PIN of a signed-in user for dangerous actions with the same pauses", () => {
    const c = setup();
    const { user } = owner(c);
    expect(c.store.verify(user.id, "4321")).toBe(true);
    for (let i = 0; i < 5; i++) expect(c.store.verify(user.id, "0000")).toBe(false);
    expect(c.store.verify(user.id, "4321")).toBe(false);
    c.advance(31);
    expect(c.store.verify(user.id, "4321")).toBe(true);
    expect(c.store.verify("00000000-0000-4000-8000-000000000000", "4321")).toBe(false);
  });
});

describe("Changing users", () => {
  it("a new PIN replaces the old one and ends a pause", () => {
    const c = setup();
    const { user } = owner(c);
    for (let i = 0; i < 6; i++) c.store.login("Ирина", "0000");
    c.store.setPin(user.id, "9999");
    expect(c.store.login("Ирина", "4321").ok).toBe(false);
    expect(c.store.login("Ирина", "9999").ok).toBe(true);
  });
  it("there is always at least one active owner", () => {
    const c = setup();
    const { user } = owner(c);
    expect(() => c.store.setRole(user.id, "manager")).toThrow(/единственного владельца/);
    expect(() => c.store.setActive(user.id, false)).toThrow(/единственного владельца/);
    expect(() => c.store.remove(user.id)).toThrow(/единственного владельца/);
    const second = c.store.create({ name: "Пётр", role: "owner", pin: "2222" }).user;
    c.store.setRole(user.id, "manager"); // теперь есть второй владелец
    expect(() => c.store.setActive(second.id, false)).toThrow(/единственного владельца/);
    c.store.remove(user.id);
    expect(c.store.list().map((u) => u.name)).toEqual(["Пётр"]);
  });
  it("complains about an unknown user", () => {
    const c = setup();
    owner(c);
    const missing = "00000000-0000-4000-8000-000000000000";
    expect(() => c.store.setPin(missing, "1234")).toThrow(/не найден/);
    expect(() => c.store.setRole(missing, "viewer")).toThrow(/не найден/);
    expect(() => c.store.remove(missing)).toThrow(/не найден/);
  });
});

describe("Recovery", () => {
  it("resets the owner's PIN with the code, accepts it in any spelling, and issues a new code", () => {
    const c = setup();
    const first = owner(c);
    const spelled = first.recoveryCode!.toLowerCase().replaceAll("-", " ");
    const result = c.store.recover(spelled, "7777");
    expect(result.user).toMatchObject({ name: "Ирина", role: "owner" });
    expect(c.store.login("Ирина", "4321").ok).toBe(false);
    expect(c.store.login("Ирина", "7777").ok).toBe(true);
    // код одноразовый
    expect(result.recoveryCode).not.toBe(first.recoveryCode);
    expect(() => c.store.recover(first.recoveryCode!, "8888")).toThrow(/не подходит/);
    expect(c.store.recover(result.recoveryCode, "8888").user.name).toBe("Ирина");
  });
  it("re-enables a switched-off owner and ends the pause", () => {
    const c = setup();
    const first = owner(c);
    c.store.create({ name: "Пётр", role: "owner", pin: "2222" });
    c.store.setActive(first.user.id, false);
    for (let i = 0; i < 6; i++) c.store.login("Ирина", "0000");
    c.store.recover(first.recoveryCode!, "5555");
    expect(c.store.login("Ирина", "5555").ok).toBe(true);
  });
  it("is slowed down after wrong codes", () => {
    const c = setup();
    owner(c);
    for (let i = 0; i < 5; i++)
      expect(() => c.store.recover("AAAA-BBBB-CCCC-DDDD", "1234")).toThrow(/не подходит/);
    expect(() => c.store.recover("AAAA-BBBB-CCCC-DDDD", "1234")).toThrow(/подождите/);
    c.advance(31);
    expect(() => c.store.recover("AAAA-BBBB-CCCC-DDDD", "1234")).toThrow(/не подходит/);
  });
});

describe("Switching protection off and a damaged file", () => {
  it("removes every user and the code", () => {
    const c = setup();
    owner(c);
    c.store.disable();
    expect(c.store.protected).toBe(false);
    expect(c.store.list()).toEqual([]);
    expect(fs.existsSync(c.file)).toBe(false);
    // и включается заново, как в первый раз
    expect(c.store.create({ name: "Новый", role: "viewer", pin: "1234" }).user.role).toBe("owner");
  });
  it("does not open the program when the file is damaged and does not overwrite it", () => {
    const c = setup();
    owner(c);
    fs.writeFileSync(c.file, "{ повреждено");
    expect(c.store.protected).toBe(true);
    const result = c.store.login("Ирина", "4321");
    expect(result).toMatchObject({ ok: false });
    expect(result.ok === false && result.message).toContain("повреждён");
    expect(() => c.store.create({ name: "Хакер", role: "owner", pin: "1234" })).toThrow(/повреждён/);
    expect(() => c.store.recover("AAAA-BBBB-CCCC-DDDD", "1234")).toThrow(/повреждён/);
    expect(fs.readFileSync(c.file, "utf8")).toBe("{ повреждено");
  });
  it("treats an unknown version of the file as damaged", () => {
    const c = setup();
    fs.writeFileSync(c.file, JSON.stringify({ version: 2, users: [], recovery: null }));
    expect(c.store.protected).toBe(true);
  });
  it("writes atomically without temporary files", () => {
    const c = setup();
    owner(c);
    c.store.create({ name: "Олег", role: "seller", pin: "1111" });
    expect(fs.readdirSync(c.dir)).toEqual(["users.json"]);
  });
});
